// server/services/quotaBlock.js
// What happens when a bot's message quota is used up (see billingLimits.js).
// Customers get one short neutral line (never plan or API-key wording meant for
// the merchant), the customer's message is kept in the conversation so the
// merchant can see who wrote, and the merchant gets at most one dashboard
// notification per 24 hours per bot.
const Notification = require('../models/Notification');
const logger = require('../logger');

const QUOTA_CUSTOMER_REPLY = 'أهلاً بك 🌷 وصلتنا رسالتك وهنرد عليك في أقرب وقت بإذن الله.';
const NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

// Some messages carry no text at all (an attachment or sticker with no caption).
// botEngine's placeholderForMedia renders those as [وسائط], so the quota path
// stores the same shape and the thread renders consistently.
const MEDIA_PLACEHOLDER = '[وسائط]';

function noticeTitle(botName) {
  return `البوت ${botName || ''} وصل للحد المسموح به من الرسائل`.replace(/\s+/g, ' ').trim();
}

function noticeMessage(botName, reason) {
  const period = reason === 'daily_limit' ? 'اليومي' : 'الشهري';
  return `البوت ${botName || ''} وصل للحد ${period} للرسائل في باقتك الحالية، وفيه عملاء بيكتبوا ومحتاجين رد. العملاء بيوصلهم رد قصير بأنك هترد عليهم، ورسائلهم محفوظة في المحادثات. لو عايز البوت يكمل رد تلقائي، رقّي باقتك أو أضف مفتاح API خاص بيك من الإعدادات.`.replace(/\s+/g, ' ');
}

async function recordQuotaBlocked({ bot, conversation, content, messageId, reason, now = () => new Date() } = {}) {
  // 1) keep the customer's message (once per message id)
  try {
    if (conversation) {
      // A message with no text still belongs in the thread: the merchant is told the
      // customers' messages are kept, so store a placeholder instead of dropping it.
      const savedContent = content && String(content).trim() ? content : MEDIA_PLACEHOLDER;
      const already = messageId && Array.isArray(conversation.messages) && conversation.messages.some((m) => m && m.messageId === messageId);
      if (!already) {
        conversation.messages.push({ role: 'user', content: savedContent, timestamp: now(), messageId: messageId || `msg_quota_${now().getTime()}` });
        await conversation.save();
      }
    }
  } catch (err) {
    logger.warn('quota_block_save_message_failed', { botId: bot && String(bot._id), err: err && err.message });
  }

  // 2) one merchant notice per 24h per bot
  try {
    if (!bot || !bot.userId) return { notified: false };
    const title = noticeTitle(bot.name);
    const since = new Date(now().getTime() - NOTICE_WINDOW_MS);
    const recent = await Notification.findOne({ user: bot.userId, title, createdAt: { $gte: since } }).select('_id').lean();
    if (recent) return { notified: false };
    await Notification.create({ user: bot.userId, title, message: noticeMessage(bot.name, reason), isRead: false });
    logger.info('quota_block_merchant_notified', { botId: String(bot._id), reason });
    return { notified: true };
  } catch (err) {
    logger.warn('quota_block_notify_failed', { botId: bot && String(bot._id), err: err && err.message });
    return { notified: false };
  }
}

module.exports = { QUOTA_CUSTOMER_REPLY, recordQuotaBlocked, noticeTitle, noticeMessage };
