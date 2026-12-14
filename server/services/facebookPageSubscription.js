'use strict';

// Unsubscribing a page from our app's webhooks.
//
// A page stays subscribed at Facebook until someone calls DELETE /{page-id}/subscribed_apps.
// If a bot is disconnected without that call, the page keeps sending us message webhooks that
// no bot record can answer, so every customer who writes to it gets silence and the log fills
// with fb_bot_not_found. The disconnect paths therefore unsubscribe before the page token is
// cleared. That call is best effort: a Facebook error must never block a merchant's disconnect.

const axios = require('axios');
const logger = require('../logger');
const Bot = require('../models/Bot');
const { decryptChannelToken } = require('./channelTokenCrypto');

function graphVersion() {
  const configured = process.env.META_GRAPH_API_VERSION?.trim();
  return /^v\d+\.\d+$/.test(configured || '') ? configured : 'v24.0';
}

// Graph error bodies can echo the token back, so never log a raw one.
function redact(text, ...secrets) {
  if (!text) return undefined;
  let out = String(text);
  for (const s of secrets) if (s && String(s).length > 8) out = out.split(String(s)).join('[token]');
  return out.replace(/EA[A-Za-z0-9]{20,}/g, '[token]').slice(0, 300);
}

async function defaultUnsubscriber({ pageId, accessToken }) {
  const response = await axios.delete(
    `https://graph.facebook.com/${graphVersion()}/${pageId}/subscribed_apps`,
    { params: { access_token: accessToken }, timeout: 10_000 }
  );
  if (!response.data?.success) {
    const error = new Error('Facebook webhook unsubscribe was not confirmed');
    error.code = 'FACEBOOK_UNSUBSCRIBE_FAILED';
    throw error;
  }
  return true;
}

let unsubscriber = defaultUnsubscriber;

function _setFacebookWebhookUnsubscriberForTests(fn) {
  unsubscriber = fn || defaultUnsubscriber;
}

// Never throws. On failure the page id is logged, so a page that stays subscribed can be found
// again later instead of vanishing the way an unlinked page id used to.
async function unsubscribeFacebookPage({ pageId, accessToken, botId, reason }) {
  if (!pageId || !accessToken) return { ok: false, skipped: true };
  try {
    await unsubscriber({ pageId, accessToken });
    logger.info('facebook_webhook_unsubscribe_succeeded', { pageId, botId, reason });
    return { ok: true };
  } catch (err) {
    logger.warn('facebook_webhook_unsubscribe_failed', {
      pageId,
      botId,
      reason,
      err: redact(err.message, accessToken),
      response: redact(JSON.stringify(err.response?.data || {}), accessToken),
    });
    return { ok: false, error: redact(err.message, accessToken) };
  }
}

// Unsubscribe a bot's page unless another live bot still uses that same page.
// Never throws: the disconnect path must complete even when Facebook or the token fails.
// Reads of facebookApiKey stay ciphertext, so it is decrypted here before it goes to Graph.
async function unsubscribePageIfUnused(bot, reason, { ignoreUserId } = {}) {
  if (!bot || !bot.facebookPageId || !bot.facebookApiKey) return;
  const pageId = String(bot.facebookPageId);
  try {
    const sharedPageQuery = {
      facebookPageId: pageId,
      _id: { $ne: bot._id },
      archivedAt: null,
    };
    // When a whole account is being deleted, that account's own bots are not "another live bot".
    if (ignoreUserId) sharedPageQuery.userId = { $ne: ignoreUserId };
    const otherBot = await Bot.exists(sharedPageQuery);
    if (otherBot) {
      logger.info('facebook_webhook_unsubscribe_skipped_shared_page', { pageId, botId: bot._id, reason });
      return;
    }
    await unsubscribeFacebookPage({
      pageId,
      accessToken: decryptChannelToken(bot.facebookApiKey),
      botId: bot._id,
      reason,
    });
  } catch (err) {
    logger.warn('facebook_webhook_unsubscribe_failed', {
      pageId,
      botId: bot._id,
      reason,
      err: redact(err.message, bot.facebookApiKey),
    });
  }
}

module.exports = {
  unsubscribeFacebookPage,
  unsubscribePageIfUnused,
  _setFacebookWebhookUnsubscriberForTests,
};
