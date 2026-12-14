'use strict';

// Telling a page-side message apart from our own.
//
// When a page replies to a customer, Facebook sends the page's own message back to us as a
// message echo. A bot reply also comes back that way, so a rule that mutes a conversation on
// every echo would mute it after every bot message and the bot would go quiet everywhere.
//
// Meta documents the discriminator: message.app_id is "the ID of the app from which the message
// was sent", and from Graph v12.0 it is the Facebook Page inbox app id (26390203743090) whenever
// the message was sent through the Page inbox, which is what a human replying from Business Suite
// uses. Our own Send API messages carry our own app id. Both are exact values, not timing or
// text matching.
//
// Unknown sources never mute: a bot that keeps replying is a smaller failure than one that goes
// silent on a thread nobody is actually handling.

const { HUMAN_HANDOFF_MUTE_MS } = require('./conversationPolicy');

const PAGE_INBOX_APP_ID = '26390203743090';

function classifyEcho(message, { ourAppId, ourMessageIds = [] } = {}) {
  if (!message || message.is_echo !== true) return { human: false, reason: 'not_echo' };

  const appId = message.app_id === undefined || message.app_id === null ? '' : String(message.app_id);

  if (appId && ourAppId && appId === String(ourAppId)) return { human: false, reason: 'our_app' };
  if (appId === PAGE_INBOX_APP_ID) return { human: true, reason: 'page_inbox' };

  if (!appId) {
    if (message.mid && ourMessageIds.includes(message.mid)) return { human: false, reason: 'our_mid' };
    return { human: false, reason: 'unknown_no_app_id' };
  }

  return { human: false, reason: 'unknown_app' };
}

// Mutes one conversation when a person on the page side replies to it.
// Per conversation, like the existing owner-keyword mute: every other thread keeps replying.
async function applyHumanHandoffMute({ bot, message, recipientId, Conversation, ourAppId, now = Date.now() }) {
  if (!bot || !bot.humanHandoffMuteEnabled) return { muted: false, reason: 'disabled' };

  const verdict = classifyEcho(message, { ourAppId });
  if (!verdict.human) return { muted: false, reason: verdict.reason };
  if (!recipientId) return { muted: false, reason: 'no_recipient' };

  const prefixedTargetUserId = `facebook_${recipientId}`;
  let conversation = await Conversation.findOne({
    botId: bot._id,
    channel: 'facebook',
    userId: prefixedTargetUserId,
  });
  if (!conversation) {
    conversation = new Conversation({
      botId: bot._id,
      channel: 'facebook',
      userId: prefixedTargetUserId,
      username: 'مستخدم فيسبوك',
      messages: [],
    });
  }

  conversation.mutedUntil = new Date(now + HUMAN_HANDOFF_MUTE_MS);
  conversation.mutedBy = 'human_echo';
  await conversation.save();

  return {
    muted: true,
    reason: verdict.reason,
    conversationId: String(conversation._id),
    until: conversation.mutedUntil.toISOString(),
  };
}

module.exports = { classifyEcho, applyHumanHandoffMute, PAGE_INBOX_APP_ID };
