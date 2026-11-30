'use strict';

// Meta sends reactions as a name (love, like, haha, wow, sad, angry) or "other"
// for anything outside that set. The raw name must never be shown to customers.
const EMOJI_BY_REACTION = {
  love: '❤️',
  like: '👍',
  haha: '😄',
  wow: '😮'
};

// Reactions we do not thank the customer for.
const SILENT_REACTIONS = new Set(['sad', 'angry']);

/**
 * Returns the clean reply text for a reaction event, or null when no reply
 * should be sent (reaction removed, unhappy reaction, malformed event).
 */
function buildReactionReply(reactionEvent) {
  if (!reactionEvent || typeof reactionEvent !== 'object') return null;
  if (String(reactionEvent.action || '').toLowerCase() === 'unreact') return null;
  const name = String(reactionEvent.reaction || '').toLowerCase().trim();
  if (SILENT_REACTIONS.has(name)) return null;
  const emoji = EMOJI_BY_REACTION[name];
  return emoji ? `شكرًا على تفاعلك ${emoji}` : 'شكرًا على تفاعلك!';
}

/**
 * Stores a reply that was sent outside the normal bot engine so the dashboard
 * transcript matches what the customer saw.
 */
async function persistSentReply(conversation, text, idPrefix = 'reaction') {
  if (!conversation || !Array.isArray(conversation.messages) || !text) return false;
  conversation.messages.push({
    role: 'assistant',
    content: text,
    timestamp: new Date(),
    messageId: `${idPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  });
  await conversation.save();
  return true;
}

module.exports = { buildReactionReply, persistSentReply };
