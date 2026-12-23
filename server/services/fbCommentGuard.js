// server/services/fbCommentGuard.js
// Comment replies only work on content the page owns. A comment that lives inside a
// Facebook group cannot be answered with the page token: Facebook answers 403 with
// Graph code 200 ("permission not available"). The webhook handler used to treat that
// as a crash, so it returned 500, Facebook redelivered the event, and the bot repeated
// the same failing write four to six times, regenerating an AI answer each time while
// the customer got silence.
//
// This module keeps that from happening twice:
//   1. a group comment is recognised before any write is attempted (when the webhook
//      carries a permalink) and is handed to the merchant as a notice instead;
//   2. a permission refusal that still reaches the reply path is treated as a normal
//      outcome, so the handler answers Facebook 200 and the retries stop.
//
// Either way the customer's message is kept in the conversation and the merchant gets
// at most one dashboard notification per 24 hours per bot, the same shape quotaBlock.js
// uses for the quota notice.
const Notification = require('../models/Notification');
const logger = require('../logger');

const NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

// A comment can carry no text at all (a photo or a sticker on its own). The notice
// tells the merchant the comments are kept, so the thread stores the same [وسائط]
// placeholder botEngine and quotaBlock use instead of dropping it.
const MEDIA_PLACEHOLDER = '[وسائط]';

function permalinksOf(value) {
  if (!value || typeof value !== 'object') return [];
  const out = [];
  for (const key of ['permalink_url', 'permalinkUrl', 'link']) {
    if (typeof value[key] === 'string' && value[key]) out.push(value[key]);
  }
  const post = value.post && typeof value.post === 'object' ? value.post : null;
  if (post) {
    for (const key of ['permalink_url', 'permalinkUrl', 'link']) {
      if (typeof post[key] === 'string' && post[key]) out.push(post[key]);
    }
  }
  return out;
}

// True only when the webhook itself says the comment sits in a group. When Facebook
// sends no permalink this returns false and the reply path's permission check below
// is what catches the same comment, at the cost of one refused write instead of six.
function isGroupComment(value) {
  return permalinksOf(value).some((url) => /\/groups\//i.test(url));
}

// 403 with Graph code 200 is Facebook saying this page may not comment there.
function isPermissionRefusal(err) {
  if (!err || typeof err !== 'object') return false;
  const response = err.response;
  if (!response || Number(response.status) !== 403) return false;
  const body = response.data;
  const code = body && typeof body === 'object' && body.error && typeof body.error === 'object' ? body.error.code : undefined;
  return Number(code) === 200;
}

const REASON_TEXT = {
  group_comment: 'في ناس بتعلّق على البوت في جروبات فيسبوك، والبوت مش قادر يرد هناك لأن الرد متاح على تعليقات بوستات صفحتك بس',
  permission_denied: 'فيسبوك رفض رد البوت على تعليقات، والبوت مش قادر يرد هناك لأن الرد متاح على تعليقات بوستات صفحتك بس',
  no_text: 'وصل تعليق من غير نص (صورة أو ملصق لوحده)، فمفيش رد اتبعت',
  generation_failed: 'حصلت مشكلة في تجهيز رد البوت على تعليقات، فمفيش رد اتبعت عليها',
};

function noticeTitle(botName, reason) {
  // A failed generation is a different problem from an unreplyable comment: the comment
  // itself is answerable, the bot just could not produce an answer. It gets its own
  // title so the 24h dedupe below does not swallow it behind a group/no-text notice.
  if (reason === 'generation_failed') {
    return `البوت ${botName || ''} مش قادر يجهّز ردود على تعليقات`.replace(/\s+/g, ' ').trim();
  }
  const kind = reason === 'group_comment'
    ? 'تعليقات جروبات'
    : reason === 'no_text'
      ? 'تعليقات من غير نص'
      : 'تعليقات';
  return `البوت ${botName || ''} مش قادر يرد على ${kind}`.replace(/\s+/g, ' ').trim();
}

function noticeMessage(botName, reason) {
  const intro = REASON_TEXT[reason] || REASON_TEXT.group_comment;
  return `${intro}. تعليقات العملاء محفوظة في المحادثات عشان تقدر ترد عليها بنفسك، والبوت هيكمل يرد عادي على تعليقات بوستات صفحتك.`.replace(/\s+/g, ' ');
}

async function recordUnreplyableComment({ bot, conversation, content, messageId, commentId, reason = 'group_comment', now = () => new Date() } = {}) {
  // 1) keep the customer's message (once per message id)
  try {
    if (conversation) {
      const savedContent = content && String(content).trim() ? content : MEDIA_PLACEHOLDER;
      const already = messageId && Array.isArray(conversation.messages) && conversation.messages.some((m) => m && m.messageId === messageId);
      if (!already) {
        conversation.messages.push({ role: 'user', content: savedContent, timestamp: now(), messageId: messageId || `msg_comment_${now().getTime()}` });
        await conversation.save();
      }
    }
  } catch (err) {
    logger.warn('fb_comment_save_failed', { botId: bot && String(bot._id), err: err && err.message });
  }

  // 2) one merchant notice per 24h per bot and per reason
  try {
    if (!bot || !bot.userId) return { notified: false };
    const title = noticeTitle(bot.name, reason);
    const since = new Date(now().getTime() - NOTICE_WINDOW_MS);
    const recent = await Notification.findOne({ user: bot.userId, title, createdAt: { $gte: since } }).select('_id createdAt').lean();
    if (recent) {
      // The merchant gets nothing in this case, so say why here: without this line a
      // suppressed notice is indistinguishable from a notice that was never attempted.
      logger.info('fb_comment_merchant_notice_suppressed', {
        botId: String(bot._id),
        reason,
        commentId,
        dedupedAgainst: recent.createdAt || null,
        windowHours: NOTICE_WINDOW_MS / (60 * 60 * 1000),
      });
      return { notified: false };
    }
    await Notification.create({ user: bot.userId, title, message: noticeMessage(bot.name, reason), isRead: false });
    logger.info('fb_comment_merchant_notified', { botId: String(bot._id), reason, commentId });
    return { notified: true };
  } catch (err) {
    logger.warn('fb_comment_notify_failed', { botId: bot && String(bot._id), err: err && err.message });
    return { notified: false };
  }
}

module.exports = { isGroupComment, isPermissionRefusal, recordUnreplyableComment, noticeTitle, noticeMessage };
