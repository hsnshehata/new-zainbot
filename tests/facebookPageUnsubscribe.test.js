'use strict';

// Regression tests for the disconnect side of the Facebook page link.
// A page stays subscribed to our app's webhooks until someone calls
// DELETE /{page-id}/subscribed_apps. If a bot is unlinked or archived without that call, the
// page keeps sending message webhooks that no bot can answer, so every customer writing to it
// gets silence. These tests pin:
//   1. unlinkFacebookPage unsubscribes before it clears the page id and token.
//   2. deleteBot (archive) unsubscribes too.
//   3. A Facebook unsubscribe failure never blocks the disconnect, and it logs the page id so a
//      page left subscribed can be found again.
//   4. A page still used by another live bot is not unsubscribed.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';
process.env.CREDENTIAL_ENCRYPTION_KEY = process.env.CREDENTIAL_ENCRYPTION_KEY || 'hex:' + 'b'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Bot = require('../server/models/Bot');
const User = require('../server/models/User');
const logger = require('../server/logger');
const botsController = require('../server/controllers/botsController');
const {
  _setFacebookWebhookUnsubscriberForTests,
} = require('../server/services/facebookPageSubscription');
const { decryptChannelToken } = require('../server/services/channelTokenCrypto');

let mongod;
let owner;

const PAGE_ID = '1413979568472791';
const TOKEN = 'EAAGtesttokenvalue0123456789';

function mockRes() {
  const res = { statusCode: 200, body: undefined };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

function captureWarnings() {
  const captured = [];
  const original = logger.warn;
  logger.warn = (...args) => { captured.push(args); };
  return { captured, restore: () => { logger.warn = original; } };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  owner = await User.create({
    username: 'unsub_owner',
    email: 'unsub_owner@example.com',
    role: 'user',
    status: 'active',
    subscriptionTier: 'growth_1k',
  });
});

test.after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test.beforeEach(async () => {
  await Bot.deleteMany({});
  _setFacebookWebhookUnsubscriberForTests(null);
});

test.afterEach(() => {
  _setFacebookWebhookUnsubscriberForTests(null);
});

test('unlinkFacebookPage unsubscribes the page before clearing the page id and token', async () => {
  const bot = await Bot.create({
    name: 'linked bot',
    userId: owner._id,
    facebookPageId: PAGE_ID,
    facebookApiKey: TOKEN,
  });

  const calls = [];
  _setFacebookWebhookUnsubscriberForTests(async ({ pageId, accessToken }) => {
    const stored = await Bot.findById(bot._id).lean();
    // The token and page id must still be present when the unsubscribe call goes out.
    assert.equal(stored.facebookPageId, PAGE_ID);
    assert.equal(decryptChannelToken(stored.facebookApiKey), TOKEN);
    assert.notEqual(stored.facebookApiKey, TOKEN); // stays encrypted at rest
    calls.push({ pageId, accessToken });
    return true;
  });

  const res = mockRes();
  await botsController.unlinkFacebookPage(
    { params: { id: bot._id.toString() }, user: { role: 'user', userId: owner._id.toString() } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [{ pageId: PAGE_ID, accessToken: TOKEN }]);
  const stored = await Bot.findById(bot._id).lean();
  assert.equal(stored.facebookPageId, '');
  assert.equal(stored.facebookApiKey, '');
});

test('deleteBot unsubscribes the page before archiving the bot', async () => {
  const bot = await Bot.create({
    name: 'archived bot',
    userId: owner._id,
    facebookPageId: PAGE_ID,
    facebookApiKey: TOKEN,
  });

  const calls = [];
  _setFacebookWebhookUnsubscriberForTests(async ({ pageId }) => { calls.push(pageId); return true; });

  const res = mockRes();
  await botsController.deleteBot(
    { bot, params: { id: bot._id.toString() }, auth: { actorUserId: owner._id.toString() } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [PAGE_ID]);
  const stored = await Bot.findById(bot._id).lean();
  assert.equal(stored.isActive, false);
  assert.ok(stored.archivedAt instanceof Date);
});

test('a Facebook unsubscribe failure still completes the unlink and logs the page id', async () => {
  const bot = await Bot.create({
    name: 'fb error bot',
    userId: owner._id,
    facebookPageId: PAGE_ID,
    facebookApiKey: TOKEN,
  });

  _setFacebookWebhookUnsubscriberForTests(async () => {
    const err = new Error(`Graph says no (token ${TOKEN})`);
    err.response = { data: { error: { message: 'Invalid OAuth access token' } } };
    throw err;
  });

  const warnings = captureWarnings();
  try {
    const res = mockRes();
    await botsController.unlinkFacebookPage(
      { params: { id: bot._id.toString() }, user: { role: 'user', userId: owner._id.toString() } },
      res
    );

    assert.equal(res.statusCode, 200);
    const stored = await Bot.findById(bot._id).lean();
    assert.equal(stored.facebookPageId, '');
    assert.equal(stored.facebookApiKey, '');

    const failure = warnings.captured.find((args) => args[0] === 'facebook_webhook_unsubscribe_failed');
    assert.ok(failure, 'the failure must be logged');
    assert.equal(failure[1].pageId, PAGE_ID);
    assert.ok(!JSON.stringify(failure).includes(TOKEN), 'the token must never reach the log');
  } finally {
    warnings.restore();
  }
});

test('a page still used by another live bot is left subscribed', async () => {
  const shared = { facebookPageId: PAGE_ID, facebookApiKey: TOKEN };
  const bot = await Bot.create({ name: 'first bot', userId: owner._id, ...shared });
  await Bot.create({ name: 'second bot', userId: owner._id, ...shared });

  let called = false;
  _setFacebookWebhookUnsubscriberForTests(async () => { called = true; return true; });

  const res = mockRes();
  await botsController.unlinkFacebookPage(
    { params: { id: bot._id.toString() }, user: { role: 'user', userId: owner._id.toString() } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(called, false);
});

// Deleting a merchant account deletes their bots, which used to leave every page they had linked
// subscribed to our webhooks forever: the same silence, months later, with no record of the page.
const usersController = require('../server/controllers/usersController');

test('deleteUser unsubscribes each linked page before the bots are deleted', async () => {
  const other = await User.create({
    username: 'other_owner',
    email: 'other_owner@example.com',
    role: 'user',
    status: 'active',
    subscriptionTier: 'growth_1k',
  });
  const doomed = await User.create({
    username: 'doomed_owner',
    email: 'doomed_owner@example.com',
    role: 'user',
    status: 'active',
    subscriptionTier: 'growth_1k',
  });

  await Bot.create({ name: 'own page', userId: doomed._id, facebookPageId: 'PAGE_OWN', facebookApiKey: TOKEN });
  // Two bots of the same account on one page unsubscribe once, not twice.
  await Bot.create({ name: 'dup page a', userId: doomed._id, facebookPageId: 'PAGE_DUP', facebookApiKey: TOKEN });
  await Bot.create({ name: 'dup page b', userId: doomed._id, facebookPageId: 'PAGE_DUP', facebookApiKey: TOKEN });
  // A page another live account still uses must stay subscribed.
  await Bot.create({ name: 'shared doomed', userId: doomed._id, facebookPageId: 'PAGE_SHARED', facebookApiKey: TOKEN });
  await Bot.create({ name: 'shared survivor', userId: other._id, facebookPageId: 'PAGE_SHARED', facebookApiKey: TOKEN });

  const calls = [];
  _setFacebookWebhookUnsubscriberForTests(async ({ pageId, accessToken }) => {
    calls.push({ pageId, accessToken });
    return true;
  });

  const res = mockRes();
  await usersController.deleteUser({ params: { id: doomed._id.toString() } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.map((c) => c.pageId).sort(), ['PAGE_DUP', 'PAGE_OWN']);
  assert.ok(calls.every((c) => c.accessToken === TOKEN), 'the decrypted token goes to Graph');
  assert.equal(await Bot.countDocuments({ userId: doomed._id }), 0);
  assert.equal(await User.countDocuments({ _id: doomed._id }), 0);
  assert.equal(await Bot.countDocuments({ userId: other._id }), 1);
});

test('a Facebook unsubscribe failure still deletes the account and logs the page id', async () => {
  const doomed = await User.create({
    username: 'doomed_fb_error',
    email: 'doomed_fb_error@example.com',
    role: 'user',
    status: 'active',
    subscriptionTier: 'growth_1k',
  });
  await Bot.create({ name: 'fb error page', userId: doomed._id, facebookPageId: 'PAGE_ERR', facebookApiKey: TOKEN });

  _setFacebookWebhookUnsubscriberForTests(async () => {
    const err = new Error(`Graph says no (token ${TOKEN})`);
    err.response = { data: { error: { message: 'Invalid OAuth access token' } } };
    throw err;
  });

  const warnings = captureWarnings();
  try {
    const res = mockRes();
    await usersController.deleteUser({ params: { id: doomed._id.toString() } }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(await User.countDocuments({ _id: doomed._id }), 0);
    assert.equal(await Bot.countDocuments({ userId: doomed._id }), 0);

    const failure = warnings.captured.find((args) => args[0] === 'facebook_webhook_unsubscribe_failed');
    assert.ok(failure, 'the failure must be logged');
    assert.equal(failure[1].pageId, 'PAGE_ERR');
    assert.ok(!JSON.stringify(failure).includes(TOKEN), 'the token must never reach the log');
  } finally {
    warnings.restore();
  }
});
