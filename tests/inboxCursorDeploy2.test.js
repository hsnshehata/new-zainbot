'use strict';

// Deploy 2: inbox read path switches to the stored `lastMessageAt` field with
// keyset (cursor) pagination on the { botId: 1, lastMessageAt: -1 } index.
//
// What this file pins down:
// - The cursor token round-trips and rejects anything malformed with a 400.
// - Keyset paging returns every conversation exactly once, newest first.
// - The new sort is off by default, so merging deploy 2 changes no merchant's
//   inbox until INBOX_LAST_MESSAGE_AT_SORT=on is set after the backfill.
// - With the flag on, a conversation the backfill has not reached yet (no stored
//   lastMessageAt) sorts after every backfilled one. That ordering is the reason
//   the backfill write has to land before the flag is turned on.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Conversation = require('../server/models/Conversation');
const messagesController = require('../server/controllers/messagesController');

const { encodeInboxCursor, decodeInboxCursor, fetchMessages } = messagesController;

let mongod;
const botId = new mongoose.Types.ObjectId();

function message(messageId, timestamp) {
  return {
    messageId,
    content: `content ${messageId}`,
    role: 'user',
    timestamp: new Date(timestamp),
  };
}

async function resetCollection() {
  await Conversation.deleteMany({});
}

async function insertRaw(doc) {
  // Bypasses the model's pre-save hook so we can reproduce conversations the
  // backfill has not touched yet (no stored lastMessageAt).
  await Conversation.collection.insertOne({ channel: 'facebook', ...doc });
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-inbox-cursor-test'));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  await resetCollection();
});

test('cursor token round-trips and rejects malformed values', () => {
  const id = new mongoose.Types.ObjectId();
  const at = new Date('2026-12-17T10:00:00.000Z');
  const token = encodeInboxCursor({ lastMessageAt: at, id });
  const decoded = decodeInboxCursor(token);

  assert.equal(decoded.lastMessageAt.toISOString(), at.toISOString());
  assert.equal(String(decoded.id), String(id));

  for (const bad of ['', '   ', 'not-a-cursor', Buffer.from('{"t":"nope","i":"x"}').toString('base64url')]) {
    assert.throws(
      () => decodeInboxCursor(bad),
      (err) => err.statusCode === 400,
      `expected a 400 for ${JSON.stringify(bad)}`
    );
  }
});

test('keyset pagination returns every conversation once, newest first', async () => {
  const timestamps = [
    '2026-12-17T08:00:00.000Z',
    '2026-12-17T09:00:00.000Z',
    '2026-12-17T10:00:00.000Z',
    '2026-12-17T11:00:00.000Z',
    '2026-12-17T12:00:00.000Z',
  ];

  for (let i = 0; i < timestamps.length; i += 1) {
    await Conversation.create({
      botId,
      userId: `user-${i}`,
      channel: 'facebook',
      messages: [message(`m-${i}`, timestamps[i])],
    });
  }

  const first = await fetchMessages({
    botId: String(botId),
    channelType: 'facebook',
    limit: '2',
    sortByLastMessageAt: true,
  });

  assert.equal(first.conversations.length, 2);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor, 'first page must hand back a cursor');
  assert.deepEqual(
    first.conversations.map((row) => row.userId),
    ['user-4', 'user-3']
  );

  const second = await fetchMessages({
    botId: String(botId),
    channelType: 'facebook',
    limit: '2',
    cursor: first.nextCursor,
    sortByLastMessageAt: true,
  });

  assert.deepEqual(
    second.conversations.map((row) => row.userId),
    ['user-2', 'user-1']
  );
  assert.equal(second.hasMore, true);

  const third = await fetchMessages({
    botId: String(botId),
    channelType: 'facebook',
    limit: '2',
    cursor: second.nextCursor,
    sortByLastMessageAt: true,
  });

  assert.deepEqual(
    third.conversations.map((row) => row.userId),
    ['user-0']
  );
  assert.equal(third.hasMore, false);
  assert.equal(third.nextCursor, null);
});

test('a bad cursor is a 400, not a crash', async () => {
  await Conversation.create({
    botId,
    userId: 'user-1',
    channel: 'facebook',
    messages: [message('m-1', '2026-12-17T09:00:00.000Z')],
  });

  await assert.rejects(
    fetchMessages({
      botId: String(botId),
      channelType: 'facebook',
      cursor: 'garbage',
      sortByLastMessageAt: true,
    }),
    (err) => err.statusCode === 400
  );
});

test('cursor without the sort flag is refused', async () => {
  const token = encodeInboxCursor({
    lastMessageAt: new Date('2026-12-17T09:00:00.000Z'),
    id: new mongoose.Types.ObjectId(),
  });

  await assert.rejects(
    fetchMessages({ botId: String(botId), channelType: 'facebook', cursor: token }),
    (err) => err.statusCode === 400
  );
});

test('flag off keeps the old messages.timestamp order', async () => {
  // Two conversations whose orders disagree: `stale` has the newest message but
  // no stored lastMessageAt, `fresh` has an older message and a stored value.
  await insertRaw({
    botId,
    userId: 'stale',
    messages: [message('m-stale', '2026-12-17T12:00:00.000Z')],
  });
  await insertRaw({
    botId,
    userId: 'fresh',
    lastMessageAt: new Date('2026-12-17T09:00:00.000Z'),
    messages: [message('m-fresh', '2026-12-17T09:00:00.000Z')],
  });

  const result = await fetchMessages({
    botId: String(botId),
    channelType: 'facebook',
    limit: '10',
  });

  assert.deepEqual(
    result.conversations.map((row) => row.userId),
    ['stale', 'fresh']
  );
});

test('flag on sorts by stored lastMessageAt and puts un-backfilled rows last', async () => {
  await insertRaw({
    botId,
    userId: 'stale',
    messages: [message('m-stale', '2026-12-17T12:00:00.000Z')],
  });
  await insertRaw({
    botId,
    userId: 'fresh',
    lastMessageAt: new Date('2026-12-17T09:00:00.000Z'),
    messages: [message('m-fresh', '2026-12-17T09:00:00.000Z')],
  });

  const result = await fetchMessages({
    botId: String(botId),
    channelType: 'facebook',
    limit: '10',
    sortByLastMessageAt: true,
  });

  assert.deepEqual(
    result.conversations.map((row) => row.userId),
    ['fresh', 'stale']
  );
});

test('the route passes the flag and the cursor through', () => {
  const routeSource = fs.readFileSync(
    path.join(__dirname, '..', 'server', 'routes', 'messages.js'),
    'utf8'
  );

  assert.match(routeSource, /INBOX_LAST_MESSAGE_AT_SORT === 'on'/);
  assert.match(routeSource, /const \{ type, startDate, endDate, page, limit, cursor \} = req\.query;/);
  assert.match(routeSource, /nextCursor: result\.nextCursor \|\| null/);
});
