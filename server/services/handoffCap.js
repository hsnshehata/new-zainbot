// server/services/handoffCap.js
// How many times a bot may hand the same customer over to support before the
// thread is parked for a human.
//
// The platform has no handoff flag: handing off is something the model writes in
// its reply. So a handoff is counted from the reply text, and only on evidence
// the merchant chose to publish: their own configured support contact (email,
// phone or support link). A bot with no configured contact falls back to a
// support email address or a support link appearing in the reply, and nothing
// else. No bare words like "support" or "الدعم": a false positive parks a live
// customer thread, which is worse than one handoff going uncounted.
//
// Two things this file deliberately does NOT do:
//
// 1. It does not count the bot answering the customer's own question about how
//    to reach support. That is the contact the customer asked for, not a new
//    escalation. Counting it parked a real Morph TV thread on Dec 29, 2026
//    (6b3365541325f4f5b88ac117): one handoff at 07:47Z, then "ازاي اتواصل مع
//    فريق الدعم" at 07:52Z, count 2, cap, bot silent, nobody on the other side.
//    A repeated contact answer is still surfaced to the merchant, once, so a
//    customer nobody is helping does not disappear quietly.
//
// 2. It does not claim a human took over. Reaching the cap parks the thread
//    (conversation.handoffCappedAt, which botEngine honours by refusing to
//    auto-reply) and sends the customer one closing message, but
//    isHumanHandling stays false until a person actually answers. That flag is
//    what the dashboard and the assistant read as "a human is here".

const logger = require('../logger');
const { dispatchMultiChannelNotification } = require('./notificationDispatcher');
const { handoffCapKey, contactAnswerNoticeKey } = require('./dispatchKeys');
const { detectContactRequest } = require('./conversationPolicy');

const DEFAULT_MAX_HANDOFFS = 2;
// Contact answers that are worth telling the merchant about. The cap no longer
// fires on them, so without this a customer asking for support five times
// leaves no trace anywhere.
const CONTACT_ANSWER_NOTICE_AT = 3;

const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
const LINK_RE = /https?:\/\/[^\s<>"'()]+/gi;

function configuredContact(bot) {
  const source = bot || {};
  return {
    email: String(source.supportContactEmail || '').trim().toLowerCase(),
    phone: String(source.supportContactPhone || '').replace(/\D/g, ''),
    url: String(source.supportContactUrl || '').trim().toLowerCase().replace(/\/+$/, ''),
  };
}

// The reply is a handoff only when it carries the merchant's own published
// support contact. Returns the matched string (for the log) or null.
function detectHandoff(replyText, bot) {
  const body = String(replyText || '');
  if (!body) return null;
  const contact = configuredContact(bot);
  const hasConfigured = Boolean(contact.email || (contact.phone && contact.phone.length >= 7) || contact.url);

  if (contact.email) {
    const emails = body.match(EMAIL_RE) || [];
    if (emails.some((email) => email.toLowerCase() === contact.email)) {
      return { matched: contact.email, via: 'configured_email' };
    }
  }
  if (contact.phone && contact.phone.length >= 7) {
    const digits = body.replace(/\D/g, '');
    if (digits.includes(contact.phone)) {
      return { matched: contact.phone, via: 'configured_phone' };
    }
  }
  if (contact.url && body.toLowerCase().includes(contact.url)) {
    return { matched: contact.url, via: 'configured_link' };
  }

  if (hasConfigured) return null;

  const emails = body.match(EMAIL_RE) || [];
  const supportEmail = emails.find((email) => /^support@/i.test(email) || /[._-]support@/i.test(email));
  if (supportEmail) return { matched: supportEmail, via: 'support_email' };

  const links = body.match(LINK_RE) || [];
  const supportLink = links.find((link) => /\/\/[^\s]*support/i.test(link));
  if (supportLink) return { matched: supportLink, via: 'support_link' };

  return null;
}

function maxHandoffsPerConversation(bot) {
  const raw = Number(bot && bot.maxHandoffsPerConversation);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_MAX_HANDOFFS;
  return Math.floor(raw);
}

function capNoticeText(botName, count) {
  return `البوت وقف الرد في المحادثة دي بعد ${count} تحويلات للعميل على الدعم، ومفيش حد من الفريق رد فيها لسه — العميل مستني رد بشري.`
    .replace(/\s+/g, ' ')
    .trim();
}

function contactAnswersNoticeText(botName, count) {
  return `العميل سأل ${count} مرات في المحادثة دي عن طريقة التواصل مع الدعم، والبوت بيرد عليه بنفس بيانات الدعم من غير ما المشكلة تتحل — يستاهل متابعة من حد في الفريق.`
    .replace(/\s+/g, ' ')
    .trim();
}

// The customer's own message when the cap fires. Silence is what left the
// Morph TV customer mid-install: the bot stopped and nothing said so. The
// message says what is happening, repeats the contact the bot has been giving
// anyway, and promises nothing a human has not done.
function capCustomerNoticeText(bot) {
  const contact = configuredContact(bot);
  const where = contact.email || contact.phone || contact.url;
  const base = 'أنا مش هقدر أكمّل معاك في المشكلة دي من ناحيتي، فهحوّل المحادثة لفريق الدعم عندنا.';
  if (where) {
    return `${base} ابعتلهم على ${where} واذكر اسمك وكل اللي جربته، وأي رسالة بتكتبها هنا هتوصلهم برضه.`;
  }
  return `${base} أي رسالة بتكتبها هنا هتوصلهم برضه.`;
}

// A human resolved the thread: the bot may reply again and the counter starts
// from zero, so a later loop can still park the thread.
function resetHandoffCap(conversation) {
  if (!conversation) return conversation;
  conversation.handoffCount = 0;
  conversation.handoffCappedAt = null;
  conversation.contactAnswerCount = 0;
  conversation.contactAnswerNoticeAt = null;
  return conversation;
}

// The bot answered the customer's own question about how to reach support.
// No handoff is counted, but the merchant hears about it once the customer has
// had to ask three times: that is the thread the cap used to park, and parking
// it was the wrong answer.
async function recordContactAnswer({ bot, conversation, hit, now = new Date() } = {}) {
  const answers = (Number(conversation.contactAnswerCount) || 0) + 1;
  conversation.contactAnswerCount = answers;
  const notify = answers >= CONTACT_ANSWER_NOTICE_AT && !conversation.contactAnswerNoticeAt;
  if (notify) conversation.contactAnswerNoticeAt = now;
  try {
    await conversation.save();
  } catch (err) {
    logger.warn('contact_answer_save_failed', { conversationId: String(conversation._id), err: err && err.message });
  }

  logger.info('handoff_contact_answer', {
    botId: String(bot._id),
    conversationId: String(conversation._id),
    answers,
    matched: hit.matched,
    via: hit.via,
    notified: notify,
  });

  if (notify) {
    dispatchMultiChannelNotification({
      userId: bot.userId,
      botId: bot._id,
      event: 'human_handoff',
      eventKey: contactAnswerNoticeKey(conversation._id),
      data: {
        customerName: conversation.username || 'عميل',
        customerPhone: conversation.userId,
        conversationId: conversation._id,
        message: contactAnswersNoticeText(bot.name, answers),
      },
    }).catch((err) => logger.warn('contact_answer_notify_failed', { err: err && err.message }));
  }

  return { counted: false, capped: false, reason: 'contact_answer', contactAnswers: answers };
}

// Counts one handoff in this conversation and parks the thread at the cap.
// Never throws: a reply that already went out must not fail because of counting.
async function recordHandoff({ bot, conversation, replyText, customerMessage = '', now = new Date() } = {}) {
  try {
    if (!bot || !conversation) return { counted: false, capped: false };
    if (conversation.handoffCappedAt) {
      return { counted: false, capped: true, alreadyCapped: true };
    }
    const hit = detectHandoff(replyText, bot);
    if (!hit) return { counted: false, capped: false };

    // The customer asked where to reach support and the bot answered with the
    // contact. That is an answer, not an escalation: counting it is what parked
    // the Dec 29 Morph TV thread.
    if (detectContactRequest(customerMessage)) {
      return await recordContactAnswer({ bot, conversation, hit, now });
    }

    const cap = maxHandoffsPerConversation(bot);
    const count = (Number(conversation.handoffCount) || 0) + 1;
    const capped = count >= cap;

    conversation.handoffCount = count;
    if (capped) {
      // Parks the thread. isHumanHandling stays false: no human is here yet,
      // and saying otherwise is how a customer ends up waiting alone.
      conversation.handoffCappedAt = now;
    }
    try {
      await conversation.save();
    } catch (err) {
      logger.warn('handoff_count_save_failed', { conversationId: String(conversation._id), err: err && err.message });
    }

    logger.info('handoff_counted', {
      botId: String(bot._id),
      conversationId: String(conversation._id),
      count,
      cap,
      matched: hit.matched,
      via: hit.via,
      capped,
    });

    if (capped) {
      logger.info('handoff_cap_reached', {
        botId: String(bot._id),
        conversationId: String(conversation._id),
        count,
        cap,
      });
      dispatchMultiChannelNotification({
        userId: bot.userId,
        botId: bot._id,
        event: 'human_handoff',
        eventKey: handoffCapKey(conversation._id),
        data: {
          customerName: conversation.username || 'عميل',
          customerPhone: conversation.userId,
          conversationId: conversation._id,
          message: capNoticeText(bot.name, count),
        },
      }).catch((err) => logger.warn('handoff_cap_notify_failed', { err: err && err.message }));
    }

    return {
      counted: true,
      capped,
      count,
      cap,
      matched: hit.matched,
      via: hit.via,
      customerNotice: capped ? capCustomerNoticeText(bot) : null,
    };
  } catch (err) {
    logger.warn('handoff_cap_failed', { err: err && err.message });
    return { counted: false, capped: false, error: err && err.message };
  }
}

// Channels that do not already hold the conversation document (WhatsApp loads
// the bot only) count through this: the reply is checked first, so a thread that
// is not a handoff never costs a database read.
async function recordHandoffForUser({ bot, channel, userId, replyText, customerMessage = '', now = new Date() } = {}) {
  try {
    if (!bot || !channel || !userId) return { counted: false, capped: false };
    if (!detectHandoff(replyText, bot)) return { counted: false, capped: false };
    const Conversation = require('../models/Conversation');
    const conversation = await Conversation.findOne({ botId: bot._id, channel, userId });
    if (!conversation) return { counted: false, capped: false };
    return await recordHandoff({ bot, conversation, replyText, customerMessage, now });
  } catch (err) {
    logger.warn('handoff_cap_lookup_failed', { err: err && err.message });
    return { counted: false, capped: false };
  }
}

module.exports = {
  DEFAULT_MAX_HANDOFFS,
  CONTACT_ANSWER_NOTICE_AT,
  detectHandoff,
  maxHandoffsPerConversation,
  capNoticeText,
  capCustomerNoticeText,
  contactAnswersNoticeText,
  resetHandoffCap,
  recordHandoff,
  recordHandoffForUser,
};
