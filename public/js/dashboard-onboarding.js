(function (root, factory) {
  const guide = factory();
  if (typeof module === 'object' && module.exports) module.exports = guide;
  else root.ZainBotOnboarding = guide;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function isTwoSidedWebConversation(conv) {
    if (conv?.channel !== 'web') return false;
    if (Array.isArray(conv.messages)) {
      return (
        conv.messages.some(msg => (msg.role || msg.sender) === 'user' && String(msg.content || msg.text || '').trim()) &&
        conv.messages.some(msg => (msg.role === 'assistant' || msg.sender === 'bot') && String(msg.content || msg.text || '').trim())
      );
    }
    return conv.hasTwoSidedReply === true;
  }

  // A customer channel is a live link to where customers already write.
  // Telegram is the merchant's own alert link, and a web chat page is the
  // hosted widget, so neither counts here. `channels` carries the live state
  // the dashboard has (a QR session that never completed is not a channel);
  // without it the stored bot flags decide.
  function channelConnected(bot, channels) {
    const live = channels && typeof channels === 'object' ? channels : null;
    const stored = (bot && bot.connections) || {};
    const pick = key => (live && typeof live[key] === 'boolean' ? live[key] : stored[key] === true);
    return Boolean(pick('whatsapp') || pick('facebook') || pick('instagram'));
  }

  function progress(bot, rules, conversations, channels) {
    const personalized = Boolean(bot && [bot.description, bot.customInstructions, bot.welcomeMessage]
      .some(value => typeof value === 'string' && value.trim()));
    const trained = Array.isArray(rules) && rules.some(rule =>
      rule?.type !== 'general' && rule?.isActive !== false &&
      String(rule?.content?.question || '').trim() && String(rule?.content?.answer || '').trim());
    // Opening/copying the chat URL is not evidence of a working reply.
    const tested = Array.isArray(conversations) && conversations.some(isTwoSidedWebConversation);
    const connected = channelConnected(bot, channels);
    return { personalized, trained: Boolean(trained), tested, connected };
  }

  return { progress };
});
