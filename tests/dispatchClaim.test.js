'use strict';

// A claim that survives a failed send is worse than a duplicate: the merchant is
// never told and nothing retries. These tests pin both halves - the same event
// dispatches once, and a dispatch that reached nobody is retried.

const test = require('node:test');
const assert = require('node:assert/strict');

const { claimEvent, claimIsRetryable, markSent, markFailed, CLAIM_TTL_MS } = require('../server/services/dispatchClaim');

function fakeStore() {
  const rows = new Map();
  let seq = 0;
  const key = (user, eventKey) => `${user}|${eventKey}`;
  return {
    rows,
    async create(doc) {
      const k = key(doc.user, doc.eventKey);
      if (rows.has(k)) {
        const err = new Error('E11000 duplicate key error');
        err.code = 11000;
        throw err;
      }
      seq += 1;
      const row = { _id: `id${seq}`, attempts: 1, lastError: null, sentAt: null, ...doc };
      rows.set(k, row);
      return { ...row };
    },
    async findOne({ user, eventKey }) {
      const row = rows.get(key(user, eventKey));
      return row ? { ...row } : null;
    },
    async findOneAndUpdate({ _id, $or }, update) {
      const row = [...rows.values()].find((r) => r._id === _id);
      if (!row) return null;
      const failedBranch = $or.some((c) => c.status === 'failed' && row.status === 'failed');
      const staleBranch = $or.some(
        (c) => c.status === 'claimed'
          && row.status === 'claimed'
          && new Date(row.claimedAt).getTime() <= new Date(c.claimedAt.$lte).getTime()
      );
      if (!failedBranch && !staleBranch) return null;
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

test('one event is claimed once and never dispatched twice', async () => {
  const store = fakeStore();
  const now = Date.now();
  const first = await claimEvent({ user: 'u1', eventKey: 'low_stock:u1:2026-12-20', event: 'low_stock', now, store });
  assert.equal(first.proceed, true);
  await markSent(first.claim, { now, store });

  const second = await claimEvent({ user: 'u1', eventKey: 'low_stock:u1:2026-12-20', event: 'low_stock', now, store });
  assert.equal(second.proceed, false);
  assert.equal(second.reason, 'duplicate');
});

test('a dispatch that reached nobody is released and retried', async () => {
  const store = fakeStore();
  const now = Date.now();
  const first = await claimEvent({ user: 'u2', eventKey: 'daily_digest:b1:2026-12-20', event: 'daily_digest', now, store });
  assert.equal(first.proceed, true);
  await markFailed(first.claim, new Error('no recipient accepted the dispatch'), { store });

  const retry = await claimEvent({ user: 'u2', eventKey: 'daily_digest:b1:2026-12-20', event: 'daily_digest', now: now + 1000, store });
  assert.equal(retry.proceed, true, 'a failed claim must be retryable');
  assert.equal(retry.claim.attempts, 2);
});

test('a claim left behind by a dead process is retryable after the window', async () => {
  const store = fakeStore();
  const now = Date.now();
  await claimEvent({ user: 'u3', eventKey: 'k', event: 'low_stock', now, store });

  const tooSoon = await claimEvent({ user: 'u3', eventKey: 'k', event: 'low_stock', now: now + 1000, store });
  assert.equal(tooSoon.proceed, false);
  assert.equal(tooSoon.reason, 'in_flight');

  const afterWindow = await claimEvent({ user: 'u3', eventKey: 'k', event: 'low_stock', now: now + CLAIM_TTL_MS + 1, store });
  assert.equal(afterWindow.proceed, true, 'a claim older than the window must be takeable');
});

test('a send that throws releases the claim, and the next run delivers', async () => {
  const store = fakeStore();
  const now = Date.now();
  const sent = [];
  let calls = 0;
  const send = (payload) => {
    calls += 1;
    if (calls === 1) throw new Error('telegram unavailable');
    sent.push(payload);
  };

  const run = async () => {
    const claimed = await claimEvent({ user: 'u4', eventKey: 'low_stock:u4:2026-12-20', event: 'low_stock', now, store });
    if (!claimed.proceed) return claimed.reason;
    try {
      send({ to: 'merchant' });
    } catch (err) {
      await markFailed(claimed.claim, err, { store });
      return 'released';
    }
    await markSent(claimed.claim, { now, store });
    return 'sent';
  };

  assert.equal(await run(), 'released', 'a failed send must release the claim');
  assert.equal(await run(), 'sent', 'the next run must be allowed to deliver');
  assert.equal(sent.length, 1, 'and the merchant is told exactly once');
});

test('claimIsRetryable covers the four states', () => {
  const now = Date.now();
  assert.equal(claimIsRetryable(null, now), true, 'no claim: go ahead');
  assert.equal(claimIsRetryable({ status: 'sent', claimedAt: now }, now), false, 'sent is final');
  assert.equal(claimIsRetryable({ status: 'failed', claimedAt: now }, now), true, 'failed is retryable');
  assert.equal(claimIsRetryable({ status: 'claimed', claimedAt: now }, now), false, 'fresh claim is in flight');
  assert.equal(claimIsRetryable({ status: 'claimed', claimedAt: now - CLAIM_TTL_MS - 1 }, now), true, 'stale claim is retryable');
});
