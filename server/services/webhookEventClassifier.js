'use strict';

// Classify one Page webhook entry well enough to know what kind of event arrived, without keeping
// customer content. Message text, sender and recipient ids, comment ids, post ids and permalinks
// are all dropped: only counts and kinds survive, so an unmatched page can be told apart as
// "customers writing into silence" versus "post activity".

const MAX_ITEMS = 8;

function uniq(list) {
  const out = [];
  for (const item of list) if (item && !out.includes(item)) out.push(item);
  return out.slice(0, MAX_ITEMS);
}

function messageKind(event) {
  if (!event || typeof event !== 'object') return 'unknown';
  if (event.message) {
    if (event.message.is_echo) return 'message_echo';
    if (Array.isArray(event.message.attachments) && event.message.attachments.length) return 'message_attachment';
    return 'message';
  }
  if (event.postback) return 'postback';
  if (event.optin) return 'optin';
  if (event.reaction) return 'reaction';
  if (event.read) return 'read';
  if (event.delivery) return 'delivery';
  if (event.referral) return 'referral';
  if (event.pass_thread_control) return 'pass_thread_control';
  if (event.request_thread_control) return 'request_thread_control';
  return 'other';
}

function changeKind(change) {
  const field = typeof change?.field === 'string' ? change.field : 'unknown';
  const value = change?.value && typeof change.value === 'object' ? change.value : {};
  const out = { field };
  if (typeof value.item === 'string') out.item = value.item; // comment, post, reaction, ...
  if (typeof value.verb === 'string') out.verb = value.verb; // add, edited, remove
  if (typeof value.message === 'string' && value.message) out.hasMessage = true;
  return out;
}

// Returns a log-safe classification of a single entry from a Page webhook body.
function classifyWebhookEntry(entry) {
  const messaging = Array.isArray(entry?.messaging) ? entry.messaging : [];
  const changes = Array.isArray(entry?.changes) ? entry.changes : [];

  const messagingKinds = uniq(messaging.map(messageKind));
  const changeList = changes.slice(0, MAX_ITEMS).map(changeKind);
  const changeKinds = changeList.map((c) => (c.item ? `${c.field}:${c.item}` : c.field));

  return {
    fields: uniq([...(messaging.length ? ['messaging'] : []), ...changeList.map((c) => c.field)]),
    kinds: uniq([...messagingKinds, ...changeKinds]),
    messagingCount: messaging.length,
    changeCount: changes.length,
    changes: changeList,
  };
}

module.exports = { classifyWebhookEntry };
