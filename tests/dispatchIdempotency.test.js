'use strict';
// The real dispatcher, with every model and the Telegram transport stubbed.
// The claim store is stubbed too, so this runs without a database. What is
// real here is the wiring: the claim written before the send, released when
// the send throws, and the duplicate short-circuit.
const test = require('node:test');
const assert = require('node:assert/strict');

function stub(rel, exports) {
  const id = require.resolve(rel);
  const prior = require.cache[id];
  require.cache[id] = { id, filename: id, loaded: true, exports };
  return () => { if (prior) require.cache[id] = prior; else delete require.cache[id]; };
}

function fakeStore() {
  const rows = new Map();
  let seq = 0;
  const k = (u, e) => `${u}|${e}`;
  return {
    rows,
    async create(doc) {
      if (rows.has(k(doc.user, doc.eventKey))) {
        const err = new Error('E11000 duplicate key error');
        err.code = 11000;
        throw err;
      }
      seq += 1;
      const row = { _id: `id${seq}`, attempts: 1, lastError: null, sentAt: null, ...doc };
      rows.set(k(doc.user, doc.eventKey), row);
      return { ...row };
    },
    async findOne({ user, eventKey }) {
      const row = rows.get(k(user, eventKey));
      return row ? { ...row } : null;
    },
    async findOneAndUpdate({ _id, $or }, update) {
      const row = [...rows.values()].find((r) => r._id === _id);
      if (!row) return null;
      const ok = $or.some((c) => c.status === 'failed' && row.status === 'failed')
        || $or.some((c) => c.status === 'claimed' && row.status === 'claimed'
          && new Date(row.claimedAt).getTime() <= new Date(c.claimedAt.$lte).getTime());
      if (!ok) return null;
      Object.assign(row, update.$set);
      if (update.$inc) row.attempts = (row.attempts || 0) + update.$inc.attempts;
      return { ...row };
    },
    async updateOne({ _id }, update) {
      const row = [...rows.values()].find((r) => r._id === _id);
      if (row) Object.assign(row, update.$set);
      return { modifiedCount: row ? 1 : 0 };
    },
  };
}

const store = fakeStore();
let telegramCalls = 0;
let telegramThrows = 1;

const restores = [
  stub('../server/models/NotificationDispatch', store),
  stub('../server/models/NotificationRecipient', {
    find: async () => [{ channel: 'telegram', target: 'tg-1', isActive: true, events: ['low_stock'] }],
  }),
  stub('../server/models/Notification', { create: async () => ({}) }),
  stub('../server/models/User', {
    findById: () => ({ select: async () => ({ subscriptionTier: 'pro', subscriptionType: 'pro' }) }),
  }),
  stub('../server/models/Bot', { findById: () => ({ select: async () => null }) }),
  stub('../server/services/telegramService', {
    sendTelegramMessage: async () => {
      telegramCalls += 1;
      if (telegramCalls <= telegramThrows) throw new Error('telegram unavailable');
      return { ok: true };
    },
  }),
  stub('../server/services/channelGuard', { isBotAllowed: () => true, anyChannelsEnabled: () => true }),
  stub('../server/logger', { info() {}, warn() {}, error() {} }),
];

const { dispatchMultiChannelNotification } = require('../server/services/notificationDispatcher');

test.after(() => { for (const r of restores.reverse()) r(); });

test('a send that throws releases the claim, and the next run delivers exactly once', async () => {
  const args = {
    userId: 'owner-1',
    event: 'low_stock',
    data: { message: '3 products below threshold' },
    eventKey: 'low_stock:owner-1:2026-12-20',
  };

  const first = await dispatchMultiChannelNotification(args);
  assert.equal(first.delivered, 0);
  assert.equal(first.retryable, true, 'a dispatch that reached nobody must ask to be retried');
  assert.equal(store.rows.get('owner-1|low_stock:owner-1:2026-12-20').status, 'failed', 'the claim must not survive a failed send');

  const second = await dispatchMultiChannelNotification(args);
  assert.equal(second.delivered, 1, 'the retry must actually deliver');
  assert.equal(store.rows.get('owner-1|low_stock:owner-1:2026-12-20').status, 'sent');

  const third = await dispatchMultiChannelNotification(args);
  assert.equal(third.skipped, 'duplicate', 'a sent event must never dispatch again');
  assert.equal(third.delivered, 0);
  assert.equal(telegramCalls, 2, 'two attempts, one delivery');
});

test('without an eventKey the dispatcher behaves exactly as before', async () => {
  telegramThrows = 0;
  telegramCalls = 0;
  const result = await dispatchMultiChannelNotification({ userId: 'owner-2', event: 'low_stock', data: {} });
  assert.equal(result.delivered, 1);
  assert.equal(store.rows.size, 1, 'no claim is written when no key is supplied');
});
