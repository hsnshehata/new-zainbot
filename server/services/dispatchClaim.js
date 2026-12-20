'use strict';

// Claim-first dispatch, so one event reaches a merchant once.
//
// A claim that survives a failed send is worse than a duplicate: the merchant is
// never told and nothing retries. So the claim is written before the send and
// released when the send reaches nobody:
//   claimed -> in flight; a claim older than CLAIM_TTL_MS is treated as dead and
//              may be taken over by the next attempt
//   sent    -> at least one recipient received it; final
//   failed  -> nobody received it; the next attempt may take it over
//
// The store is injected so the rules can be tested without a database.

const CLAIM_TTL_MS = 5 * 60 * 1000;

function defaultStore() {
  // Required lazily so this module can be loaded without a database connection.
  return require('../models/NotificationDispatch');
}

function isDuplicateKey(err) {
  return Boolean(err) && (err.code === 11000 || err.code === 11001);
}

function claimIsRetryable(claim, now, ttlMs = CLAIM_TTL_MS) {
  if (!claim) return true;
  if (claim.status === 'sent') return false;
  if (claim.status === 'failed') return true;
  if (claim.status === 'claimed') {
    const claimedAt = claim.claimedAt ? new Date(claim.claimedAt).getTime() : 0;
    return now - claimedAt >= ttlMs;
  }
  return false;
}

/**
 * Try to take the claim for this event.
 * Returns { proceed: true, claim } when the caller should send, or
 * { proceed: false, reason } when another dispatch owns it.
 */
async function claimEvent({ user, eventKey, event, now = Date.now(), store = defaultStore(), ttlMs = CLAIM_TTL_MS }) {
  try {
    const claim = await store.create({
      user,
      eventKey,
      event: event || null,
      status: 'claimed',
      attempts: 1,
      claimedAt: new Date(now),
    });
    return { proceed: true, claim };
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
  }

  const existing = await store.findOne({ user, eventKey });
  if (!claimIsRetryable(existing, now, ttlMs)) {
    return { proceed: false, reason: existing && existing.status === 'sent' ? 'duplicate' : 'in_flight', claim: existing };
  }

  // Take the dead or failed claim over atomically: only one caller can win this.
  const staleBefore = new Date(now - ttlMs);
  const taken = await store.findOneAndUpdate(
    {
      _id: existing._id,
      $or: [{ status: 'failed' }, { status: 'claimed', claimedAt: { $lte: staleBefore } }],
    },
    { $set: { status: 'claimed', claimedAt: new Date(now), lastError: null }, $inc: { attempts: 1 } },
    { new: true }
  );
  if (!taken) return { proceed: false, reason: 'in_flight', claim: existing };
  return { proceed: true, claim: taken };
}

async function markSent(claim, { now = Date.now(), store = defaultStore() } = {}) {
  if (!claim || !claim._id) return;
  await store.updateOne({ _id: claim._id }, { $set: { status: 'sent', sentAt: new Date(now), lastError: null } });
}

async function markFailed(claim, error, { store = defaultStore() } = {}) {
  if (!claim || !claim._id) return;
  const message = error && error.message ? error.message : String(error || 'dispatch failed');
  await store.updateOne(
    { _id: claim._id },
    { $set: { status: 'failed', lastError: message.slice(0, 500) } }
  );
}

module.exports = {
  CLAIM_TTL_MS,
  claimEvent,
  claimIsRetryable,
  markSent,
  markFailed,
};
