'use strict';

const CHAT_PAGE_GONE = 'chat_page_gone';
const CHAT_PAGE_GONE_MESSAGE = 'هذه الصفحة لم تعد متاحة';

/**
 * Decide what a visitor's chat link resolves to.
 *
 * gone - the link never existed, its page was removed, its bot was deleted, or
 *        the owner archived the agent. All four read the same to a visitor:
 *        the page is no longer available.
 * ok   - the page is live. `agentPaused` says the agent cannot answer right
 *        now, which must keep the page and the history, never turn it into an
 *        error page.
 */
function classifyChatPage(chatPage) {
  if (!chatPage) return { state: 'gone', status: 404 };
  if (!chatPage.botId) return { state: 'gone', status: 410 };
  if (chatPage.botId.archivedAt) return { state: 'gone', status: 410 };
  return { state: 'ok', status: 200, agentPaused: chatPage.botId.isActive === false };
}

module.exports = { classifyChatPage, CHAT_PAGE_GONE, CHAT_PAGE_GONE_MESSAGE };
