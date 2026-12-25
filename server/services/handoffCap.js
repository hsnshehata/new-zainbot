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
// Reaching the cap sets conversation.isHumanHandling, which botEngine already
// honours by refusing to auto-reply, so the pause has no timer and ends only
// when a human resolves the thread (the dashboard toggle in routes/messages.js).

const logger = require('../logger');
const { dispatchMultiChannelNotification } = require('./notificationDispatcher');
const { handoffCapKey } = require('./dispatchKeys');

const DEFAULT_MAX_HANDOFFS = 2;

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
  return `البوت سلّم العميل للدعم ${count} مرات في المحادثة دي، فوقف الرد فيها لحد ما حد من الفريق يتابعها.`
    .replace(/\s+/g, ' ')
    .trim();
}

// Counts one handoff in this conversation and parks the thread at the cap.
// Never throws: a reply that already went out must not fail because of counting.
async function recordHandoff({ bot, conversation, replyText, now = new Date() } = {}) {
  try {
    if (!bot || !conversation) return { counted: false, capped: false };
    if (conversation.handoffCappedAt) {
      return { counted: false, capped: true, alreadyCapped: true };
    }
    const hit = detectHandoff(replyText, bot);
    if (!hit) return { counted: false, capped: false };

    const cap = maxHandoffsPerConversation(bot);
    const count = (Number(conversation.handoffCount) || 0) + 1;
    const capped = count >= cap;

    conversation.handoffCount = count;
    if (capped) {
      conversation.handoffCappedAt = now;
      conversation.isHumanHandling = true;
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

    return { counted: true, capped, count, cap, matched: hit.matched, via: hit.via };
  } catch (err) {
    logger.warn('handoff_cap_failed', { err: err && err.message });
    return { counted: false, capped: false, error: err && err.message };
  }
}

// Channels that do not already hold the conversation document (WhatsApp loads
// the bot only) count through this: the reply is checked first, so a thread that
// is not a handoff never costs a database read.
async function recordHandoffForUser({ bot, channel, userId, replyText, now = new Date() } = {}) {
  try {
    if (!bot || !channel || !userId) return { counted: false, capped: false };
    if (!detectHandoff(replyText, bot)) return { counted: false, capped: false };
    const Conversation = require('../models/Conversation');
    const conversation = await Conversation.findOne({ botId: bot._id, channel, userId });
    if (!conversation) return { counted: false, capped: false };
    return await recordHandoff({ bot, conversation, replyText, now });
  } catch (err) {
    logger.warn('handoff_cap_lookup_failed', { err: err && err.message });
    return { counted: false, capped: false };
  }
}

module.exports = {
  DEFAULT_MAX_HANDOFFS,
  detectHandoff,
  maxHandoffsPerConversation,
  capNoticeText,
  recordHandoff,
  recordHandoffForUser,
};
