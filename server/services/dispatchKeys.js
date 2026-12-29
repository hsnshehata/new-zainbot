'use strict';

// Idempotency keys for dispatch. Each one names the event, not the day: a merchant
// who drops to a new stock level an hour later, or reschedules the same booking
// twice, must still hear about it. Keys are built here so the rule lives in one
// place and can be tested without a database.

const crypto = require('crypto');

function hash(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex').slice(0, 32);
}

// The alert is the set of products at the levels that were scanned. Two concurrent
// runs that scanned the same products at the same levels produce the same key.
function lowStockAlertKey(userId, items) {
  const signature = (items || []).map(({ product }) => `${product._id}@${product.stock}`).sort().join(',');
  return `low_stock:${userId}:${hash(signature)}`;
}

function dailyDigestKey(botId, date) {
  return `daily_digest:${botId}:${date || new Date().toISOString().slice(0, 10)}`;
}

// One booking legitimately notifies several times: created, rescheduled, cancelled.
// The unit is the change, and the last history entry is that change.
function bookingEventKey(event, booking) {
  const history = Array.isArray(booking && booking.history) ? booking.history : [];
  const last = history[history.length - 1];
  const at = last && last.changedAt
    ? new Date(last.changedAt).getTime()
    : new Date((booking && booking.updatedAt) || (booking && booking.createdAt) || 0).getTime();
  return `booking_${event}:${booking && booking._id}:${at}`;
}

function chatOrderKey(orderId, status) {
  return `chat_order:${orderId}:${status || 'unknown'}`;
}

function copilotDraftKey(draftId) {
  return `copilot_draft:${draftId}`;
}

// The cap alert belongs to the conversation, not to a message: it fires once,
// the moment the thread is parked, however many replies it took to get there.
function handoffCapKey(conversationId) {
  return `handoff_cap:${conversationId}`;
}

// A customer who keeps asking how to reach support is not a handoff, so it
// never parks the thread. This notice is what makes that visible, once per
// conversation, keyed the same way as the cap alert.
function contactAnswerNoticeKey(conversationId) {
  return `contact_answers:${conversationId}`;
}

// A customer message can raise a complaint or a handoff, and the same conversation can
// raise both more than once. The inbound message id is the identity: the same delivery
// seen twice is one alert, a new message is a new one. When the channel gave us no id
// there is nothing to key on, so the caller leaves the dispatch unkeyed.
function inboundEventKey(event, messageId) {
  if (!messageId) return null;
  return `${event}:${messageId}`;
}

function assistantReminderKey(reminderId) {
  return `assistant_reminder:${reminderId}`;
}

module.exports = {
  handoffCapKey,
  contactAnswerNoticeKey,
  lowStockAlertKey,
  dailyDigestKey,
  bookingEventKey,
  chatOrderKey,
  copilotDraftKey,
  inboundEventKey,
  assistantReminderKey,
};
