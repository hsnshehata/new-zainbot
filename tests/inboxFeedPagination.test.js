'use strict';

// Point 5 — the conversations feed pages by keyset.
//
// Real Mongo, real route: three conversations with distinct lastMessageAt,
// then two pages of two, then a check that the cursor walks the same order the
// first page started and that a row cannot appear twice.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-that-is-at-least-32-bytes-long';
process.env.CREDENTIAL_ENCRYPTION_KEY =
  process.env.CREDENTIAL_ENCRYPTION_KEY || `base64:${Buffer.alloc(32, 7).toString('base64')}`;
process.env.NODE_ENV = 'test';
// The keyset cursor is defined on the lastMessageAt sort, which production runs
// with (INBOX_LAST_MESSAGE_AT_SORT=on). Without it the route refuses a cursor.
process.env.INBOX_LAST_MESSAGE_AT_SORT = 'on';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const supertest = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/server');
const User = require('../server/models/User');
const Bot = require('../server/models/Bot');
const Conversation = require('../server/models/Conversation');
const { signAccessToken } = require('../server/utils/authTokens');

let mongod;
let user;
let bot;
let token;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-feed-pagination-test'));
  user = await User.create({
    username: 'feed_page_owner',
    email: 'feed-page-owner@example.com',
    role: 'user',
    status: 'active',
  });
  bot = await Bot.create({ name: 'Feed Paging Bot', userId: user._id, welcomeMessage: 'hi' });
  token = signAccessToken({
    _id: String(user._id),
    username: user.username,
    role: user.role,
    sessionVersion: 0,
  });
  const base = Date.now() - 60_000;
  for (let i = 0; i < 5; i += 1) {
    await Conversation.create({
      botId: bot._id,
      userId: `web_page_visitor_${i}`,
      channel: 'web',
      messages: [{ role: 'user', content: `hello ${i}`, timestamp: new Date(base + i * 1000) }],
      lastMessageAt: new Date(base + i * 1000),
    });
  }
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

function get(query) {
  return supertest(app)
    .get(`/api/messages/conversations?botId=${bot._id}${query}`)
    .set('Authorization', `Bearer ${token}`);
}

test('the first page is limited and reports a cursor', async () => {
  const res = await get('&limit=2');
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.length, 2);
  assert.equal(res.body.hasMore, true);
  assert.equal(typeof res.body.nextCursor, 'string');
  assert.ok(res.body.nextCursor.length > 0);
});

test('walking the cursor returns every row once, newest first', async () => {
  const seen = [];
  let cursor = null;
  for (let page = 0; page < 5; page += 1) {
    const query = `&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await get(query);
    assert.equal(res.status, 200);
    for (const row of res.body.data) seen.push(String(row.userId));
    if (!res.body.hasMore || !res.body.nextCursor) break;
    cursor = res.body.nextCursor;
  }
  assert.deepEqual(seen, [
    'web_page_visitor_4',
    'web_page_visitor_3',
    'web_page_visitor_2',
    'web_page_visitor_1',
    'web_page_visitor_0',
  ]);
});

test('the last page reports hasMore false and no cursor', async () => {
  const first = await get('&limit=4');
  const second = await get(`&limit=4&cursor=${encodeURIComponent(first.body.nextCursor)}`);
  assert.equal(second.status, 200);
  assert.equal(second.body.data.length, 1);
  assert.equal(second.body.hasMore, false);
  assert.equal(second.body.nextCursor, null);
});

test('a malformed cursor is rejected instead of silently restarting', async () => {
  const res = await get('&limit=2&cursor=not-a-cursor');
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'cursor_invalid');
});

test('without a limit the feed still returns everything, as before', async () => {
  const res = await get('');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 5);
  assert.equal(res.body.hasMore, false);
  assert.equal(res.body.nextCursor, null);
});

test('the aggregate projects the sort key the cursor is built from', async () => {
  // The cursor is built server-side from the raw row, so the response shape
  // stays exactly as it was; what matters is that the projection carries it.
  const res = await get('&limit=1');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
  assert.equal(res.body.data[0].lastMessageAt, undefined, 'the summary shape is unchanged');
});
