'use strict';

// The deploy 2 inbox sort must be served by the index, not by an in-memory SORT.
//
// Why this test exists: deploy 1 added { botId: 1, lastMessageAt: -1 } and the PR
// claimed the inbox sort would ride it. It did not. The query filters on botId and
// channel and sorts on (lastMessageAt, _id) for keyset pagination, and Mongo can only
// use an index for a sort when the sort pattern is a prefix of the index. A trailing
// _id made the old index unusable, so every page load ran a blocking SORT over all of
// that bot's conversations. An index that exists but is not chosen looks identical to
// a working one until you read the plan, which is exactly what this file pins down.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Conversation = require('../server/models/Conversation');
const messagesController = require('../server/controllers/messagesController');

const { encodeInboxCursor, fetchMessages } = messagesController;

let mongod;
const botId = new mongoose.Types.ObjectId();

function planText(explain) {
  return JSON.stringify(explain.queryPlanner.winningPlan);
}

function assertNoBlockingSort(explain, label) {
  const plan = planText(explain);
  assert.equal(
    plan.includes('"stage":"SORT"'),
    false,
    `${label} must not fall back to a blocking SORT; plan was ${plan}`
  );
  // A merge of index scans is streaming and acceptable; the point is that nothing
  // has to buffer the whole result set to order it.
  return plan;
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-inbox-index-plan-test'));

  const docs = [];
  for (let i = 0; i < 60; i += 1) {
    docs.push({
      botId,
      userId: `user-${i}`,
      channel: i % 6 === 0 ? 'whatsapp' : 'facebook',
      lastMessageAt: new Date(Date.UTC(2026, 11, 1, 0, 0, i)),
      messages: [
        {
          messageId: `m-${i}`,
          content: `content ${i}`,
          role: 'user',
          timestamp: new Date(Date.UTC(2026, 11, 1, 0, 0, i)),
        },
      ],
    });
  }
  await Conversation.collection.insertMany(docs);
  // Build every index the schema declares before reading any plan.
  await Conversation.createIndexes();
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('the schema carries the index the inbox query actually needs', () => {
  const names = Object.keys(Conversation.schema.indexes().reduce((acc, [fields, opts]) => {
    acc[opts && opts.name ? opts.name : JSON.stringify(fields)] = true;
    return acc;
  }, {}));

  const declared = Conversation.schema.indexes().map(([fields]) => JSON.stringify(fields));
  assert.ok(
    declared.includes(JSON.stringify({ botId: 1, channel: 1, lastMessageAt: -1, _id: -1 })),
    `expected the inbox sort index in the schema, found: ${names.join(', ')}`
  );
});

test('the first inbox page is ordered by the index, with no blocking SORT', async () => {
  const explain = await Conversation.find({ botId, channel: 'facebook' })
    .sort({ lastMessageAt: -1, _id: -1 })
    .limit(21)
    .explain('executionStats');

  const plan = assertNoBlockingSort(explain, 'first page');
  assert.match(plan, /lastMessageAt_-1/, 'the plan must read the inbox sort index');
});

test('the keyset page is ordered by the index, with no blocking SORT', async () => {
  const first = await fetchMessages({
    botId: String(botId),
    channelType: 'facebook',
    limit: '10',
    sortByLastMessageAt: true,
  });
  assert.equal(first.conversations.length, 10);
  assert.ok(first.nextCursor, 'first page must return a cursor to continue with');

  const cursorKey = (() => {
    const decoded = Buffer.from(first.nextCursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded);
    return { lastMessageAt: new Date(parsed.t), id: new mongoose.Types.ObjectId(parsed.i) };
  })();

  const explain = await Conversation.find({
    $and: [
      { botId, channel: 'facebook' },
      {
        $or: [
          { lastMessageAt: { $lt: cursorKey.lastMessageAt } },
          { lastMessageAt: cursorKey.lastMessageAt, _id: { $lt: cursorKey.id } },
        ],
      },
    ],
  })
    .sort({ lastMessageAt: -1, _id: -1 })
    .limit(11)
    .explain('executionStats');

  assertNoBlockingSort(explain, 'keyset page');
});

test('paging with the cursor still returns every conversation once, newest first', async () => {
  // Every sixth conversation is whatsapp, so it must never surface in a facebook list.
  const whatsappUsers = new Set();
  for (let i = 0; i < 60; i += 1) if (i % 6 === 0) whatsappUsers.add(`user-${i}`);

  const seen = [];
  let cursor = null;
  let previousOldest = null;

  for (let page = 0; page < 10; page += 1) {
    const result = await fetchMessages({
      botId: String(botId),
      channelType: 'facebook',
      limit: '10',
      ...(cursor ? { cursor } : {}),
      sortByLastMessageAt: true,
    });

    for (const row of result.conversations) {
      assert.equal(whatsappUsers.has(row.userId), false, `${row.userId} is whatsapp and must not appear`);
      seen.push(row.userId);
    }

    const times = result.conversations.map((row) => new Date(row.lastMessageAt).getTime());
    for (let i = 1; i < times.length; i += 1) {
      assert.ok(times[i] <= times[i - 1], 'a page must be ordered newest first');
    }
    if (previousOldest !== null && times.length > 0) {
      assert.ok(times[0] <= previousOldest, 'a page must continue after the previous page');
    }
    if (times.length > 0) previousOldest = times[times.length - 1];

    if (!result.hasMore) break;
    cursor = result.nextCursor;
    assert.ok(cursor, 'a page with hasMore must carry a cursor');
  }

  assert.equal(seen.length, new Set(seen).size, 'no conversation may appear twice');
  assert.equal(seen.length, 50, 'all 50 facebook conversations must be reachable');
});

test('an encoded cursor survives a round trip through the controller', () => {
  const at = new Date('2026-12-18T10:00:00.000Z');
  const id = new mongoose.Types.ObjectId();
  const token = encodeInboxCursor({ lastMessageAt: at, id });
  const decoded = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  assert.equal(decoded.t, at.toISOString());
  assert.equal(decoded.i, String(id));
});
