'use strict';
// The key decides what counts as "the same event". Too wide and a merchant misses a
// real alert; too narrow and a retried webhook tells them twice.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  lowStockAlertKey, dailyDigestKey, bookingEventKey, chatOrderKey, copilotDraftKey,
} = require('../server/services/dispatchKeys');

const product = (id, stock) => ({ product: { _id: id, stock } });

test('a low-stock alert keys on the products and their levels, not the day', () => {
  const a = lowStockAlertKey('u1', [product('p1', 3), product('p2', 1)]);
  const sameOrder = lowStockAlertKey('u1', [product('p2', 1), product('p1', 3)]);
  assert.equal(a, sameOrder, 'the same alert in a different order is the same event');

  const lower = lowStockAlertKey('u1', [product('p1', 2), product('p2', 1)]);
  assert.notEqual(a, lower, 'a new stock level is a new alert');

  const otherMerchant = lowStockAlertKey('u2', [product('p1', 3), product('p2', 1)]);
  assert.notEqual(a, otherMerchant, 'two merchants never share a claim');
  assert.ok(a.length < 200, 'the key stays well inside the index limit even for many products');
});

test('a daily digest is one per bot per day', () => {
  assert.equal(dailyDigestKey('b1', '2026-12-20'), 'daily_digest:b1:2026-12-20');
  assert.notEqual(dailyDigestKey('b1', '2026-12-20'), dailyDigestKey('b1', '2026-12-21'));
  assert.notEqual(dailyDigestKey('b1', '2026-12-20'), dailyDigestKey('b2', '2026-12-20'));
});

test('a booking notifies once per change, and every change is its own event', () => {
  const at = new Date('2026-12-20T09:00:00Z');
  const booking = { _id: 'bk1', history: [{ status: 'confirmed', changedAt: at }] };
  const first = bookingEventKey('booking_rescheduled', booking);
  const again = bookingEventKey('booking_rescheduled', { _id: 'bk1', history: [{ status: 'confirmed', changedAt: at }] });
  assert.equal(first, again, 'the same change seen twice is one event');

  const later = bookingEventKey('booking_rescheduled', {
    _id: 'bk1',
    history: [{ status: 'confirmed', changedAt: at }, { status: 'rescheduled', changedAt: new Date('2026-12-20T11:00:00Z') }],
  });
  assert.notEqual(first, later, 'a second reschedule must still reach the merchant');

  const cancelled = bookingEventKey('booking_cancelled', booking);
  assert.notEqual(first, cancelled, 'a cancellation is not the same event as a reschedule');
  assert.notEqual(first, bookingEventKey('booking_rescheduled', { _id: 'bk2', history: booking.history }));
});

test('an order keys on the order and the status it moved to', () => {
  assert.equal(chatOrderKey('o1', 'pending'), 'chat_order:o1:pending');
  assert.notEqual(chatOrderKey('o1', 'pending'), chatOrderKey('o1', 'confirmed'), 'a real status change still notifies');
  assert.equal(chatOrderKey('o1', 'pending'), chatOrderKey('o1', 'pending'), 'a webhook retry does not');
});

test('a copilot draft notifies once', () => {
  assert.equal(copilotDraftKey('d1'), 'copilot_draft:d1');
  assert.notEqual(copilotDraftKey('d1'), copilotDraftKey('d2'));
});
