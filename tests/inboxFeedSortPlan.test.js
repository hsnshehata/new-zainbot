'use strict';

// The inbox feed is the read a merchant actually sees, and it is the one that used to
// sort on a value computed inside the pipeline. This file pins three things about the
// change that moves it onto the stored lastMessageAt:
//
// 1. the plan for the feed query has no blocking SORT, with and without a channel filter;
// 2. the new pipeline returns exactly the same order as the old one, including where
//    conversations share a lastMessageAt and fall back to updatedAt then _id;
// 3. the fallback is intact: with the flag off, the old computed sort is what runs.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Conversation = require('../server/models/Conversation');
const messagesRoutes = require('../server/routes/messages');

const { buildConversationSummariesPipeline } = messagesRoutes;

let mongod;
const botId = new mongoose.Types.ObjectId();

function doc({ userId, channel = 'facebook', lastMessageAt, updatedAt, messageAt }) {
  return {
    botId,
    userId,
    channel,
    lastMessageAt: lastMessageAt ? new Date(lastMessageAt) : null,
    updatedAt: new Date(updatedAt || lastMessageAt || '2026-12-01T00:00:00.000Z'),
    messages: messageAt
      ? [{ messageId: `m-${userId}`, content: 'x', role: 'user', timestamp: new Date(messageAt) }]
      : [],
  };
}

function planText(explain) {
  // Aggregation explains put the chosen plan under stages[0].$cursor.queryPlanner on
  // this server version, and a bare query explain puts it at queryPlanner. Only the
  // winning plan matters here: rejectedPlans legitimately contain blocking SORTs.
  const winning =
    (explain.queryPlanner && explain.queryPlanner.winningPlan) ||
    (Array.isArray(explain.stages) &&
      explain.stages[0] &&
      explain.stages[0].$cursor &&
      explain.stages[0].$cursor.queryPlanner &&
      explain.stages[0].$cursor.queryPlanner.winningPlan);
  assert.ok(winning, 'explain did not expose a winning plan');
  return JSON.stringify(winning);
}

async function orderOf(pipeline) {
  const rows = await Conversation.aggregate(pipeline);
  return rows.map((row) => row.userId);
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-inbox-feed-sort-test'));

  await Conversation.collection.insertMany([
    // Distinct activity times.
    doc({ userId: 'a-newest', lastMessageAt: '2026-12-17T10:00:00.000Z', messageAt: '2026-12-17T10:00:00.000Z' }),
    doc({ userId: 'b-middle', lastMessageAt: '2026-12-16T10:00:00.000Z', messageAt: '2026-12-16T10:00:00.000Z' }),
    doc({ userId: 'c-oldest', lastMessageAt: '2026-12-15T10:00:00.000Z', messageAt: '2026-12-15T10:00:00.000Z' }),
    // Same activity time, different updatedAt: the tie-breakers decide the order.
    doc({
      userId: 'd-tie-older-update',
      lastMessageAt: '2026-12-14T10:00:00.000Z',
      messageAt: '2026-12-14T10:00:00.000Z',
      updatedAt: '2026-12-14T11:00:00.000Z',
    }),
    doc({
      userId: 'e-tie-newer-update',
      lastMessageAt: '2026-12-14T10:00:00.000Z',
      messageAt: '2026-12-14T10:00:00.000Z',
      updatedAt: '2026-12-14T12:00:00.000Z',
    }),
    // A conversation with no messages at all: both sorts must put it last.
    doc({ userId: 'f-empty', lastMessageAt: null, updatedAt: '2026-12-13T10:00:00.000Z' }),
    // A whatsapp conversation, to prove the channel filter holds.
    doc({
      userId: 'g-whatsapp',
      channel: 'whatsapp',
      lastMessageAt: '2026-12-18T10:00:00.000Z',
      messageAt: '2026-12-18T10:00:00.000Z',
    }),
  ]);

  await Conversation.createIndexes();
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

function matchFor(channel) {
  const conditions = [{ $or: [{ botId }, { botId: String(botId) }] }];
  if (channel) conditions.push({ channel });
  return conditions.length === 1 ? conditions[0] : { $and: conditions };
}

test('the feed plan uses the index, with no blocking SORT', async () => {
  for (const channel of ['facebook', null]) {
    const pipeline = buildConversationSummariesPipeline({
      matchFilter: matchFor(channel),
      requestedLimit: 20,
      sortByLastMessageAt: true,
    });
    const explain = await Conversation.aggregate(pipeline).explain('executionStats');
    const plan = planText(explain);

    assert.equal(
      plan.includes('"stage":"SORT"'),
      false,
      `feed sort must not buffer in memory (channel=${channel}); plan was ${plan}`
    );
    assert.match(
      plan,
      /lastMessageAt_-1_updatedAt_-1__id_-1/,
      `feed sort must read the feed index (channel=${channel}); plan was ${plan}`
    );
  }
});

test('the new pipeline returns exactly the old order, tie-breakers included', async () => {
  for (const channel of ['facebook', null]) {
    const oldOrder = await orderOf(
      buildConversationSummariesPipeline({
        matchFilter: matchFor(channel),
        requestedLimit: 20,
        sortByLastMessageAt: false,
      })
    );
    const newOrder = await orderOf(
      buildConversationSummariesPipeline({
        matchFilter: matchFor(channel),
        requestedLimit: 20,
        sortByLastMessageAt: true,
      })
    );

    assert.deepEqual(
      newOrder,
      oldOrder,
      `order must be identical for channel=${channel}`
    );
  }

  // And the order itself is the one a merchant expects: newest activity first, the
  // newer updatedAt winning a tie, the empty conversation last.
  const order = await orderOf(
    buildConversationSummariesPipeline({
      matchFilter: matchFor('facebook'),
      requestedLimit: 20,
      sortByLastMessageAt: true,
    })
  );
  assert.deepEqual(order, [
    'a-newest',
    'b-middle',
    'c-oldest',
    'e-tie-newer-update',
    'd-tie-older-update',
    'f-empty',
  ]);
});

test('with the flag off the old computed sort is what runs', async () => {
  const pipeline = buildConversationSummariesPipeline({
    matchFilter: matchFor('facebook'),
    requestedLimit: 20,
    sortByLastMessageAt: false,
  });

  const stages = pipeline.map((stage) => Object.keys(stage)[0]);
  assert.deepEqual(stages, ['$match', '$project', '$sort', '$limit', '$project']);
  assert.equal(pipeline[2].$sort._sortTimestamp, -1);
});

test('the onboarding short-circuit is untouched', async () => {
  const pipeline = buildConversationSummariesPipeline({
    matchFilter: matchFor(null),
    hasTwoSided: true,
    requestedLimit: 1,
    sortByLastMessageAt: true,
  });

  const stages = pipeline.map((stage) => Object.keys(stage)[0]);
  assert.deepEqual(stages, ['$match', '$limit', '$project']);
});
