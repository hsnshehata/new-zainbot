'use strict';
// Issue #52: one run counter served both lists, so retrying the orders list
// superseded the bookings reply that was still in flight (and the other way
// round): the reply was dropped as "stale" and the list stayed empty even
// though the request had succeeded.
//
// These tests run the real dashboard functions (the real declarations, the real
// loadOrdersList / loadBookingsList / retryOrdersList / retryBookingsList /
// loadOrdersData) against deferred request fixtures, so the interleaving is the
// one the browser would see, not a text match.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const JS = fs.readFileSync(path.join(root, 'public/js/dashboard_new.js'), 'utf8').replace(/\r\n/g, '\n');

const START = '  let ordersList = [];';
const END = '  function updateOrdersAndBookingsKPIs() {';
const startAt = JS.indexOf(START);
const endAt = JS.indexOf(END, startAt);
assert.ok(startAt > 0 && endAt > startAt, 'the orders/bookings section must be findable');
// The real block: state declarations, the error row, both list loaders, both
// retry entry points, and the wrapper that loads the pair.
const SECTION = JS.slice(startAt, endAt);

const TRANSLATIONS = {
  en: {
    orders_load_error: 'Could not load orders.',
    bookings_load_error: 'Could not load bookings.',
    feedback_retry: 'Retry',
    orders_refresh_failed: 'Orders refresh failed',
    bookings_refresh_failed: 'Bookings refresh failed',
  },
  ar: {
    orders_load_error: 'تعذّر تحميل الطلبات.',
    bookings_load_error: 'تعذّر تحميل الحجوزات.',
    feedback_retry: 'إعادة المحاولة',
    orders_refresh_failed: 'فشل تحديث الطلبات',
    bookings_refresh_failed: 'فشل تحديث الحجوزات',
  },
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

function makeHarness({ botId = 'bot-1' } = {}) {
  const pending = { orders: [], bookings: [] };
  const calls = { orders: 0, bookings: 0 };
  const renders = { orders: 0, bookings: 0 };
  const notices = [];
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, { id, innerHTML: '' });
    return nodes.get(id);
  };

  const sandbox = {
    console: { error() {}, log() {}, warn() {} },
    translations: TRANSLATIONS,
    currentLanguage: 'en',
    currentBot: { _id: botId },
    window: {},
    document: { getElementById: (id) => node(id) },
    dashboardRequest: (url) => {
      const kind = url.includes('/api/chat-orders') ? 'orders' : 'bookings';
      calls[kind] += 1;
      return new Promise((resolve, reject) => {
        pending[kind].push({ url, resolve, reject });
      });
    },
    renderOrders: () => { renders.orders += 1; },
    renderBookings: () => { renders.bookings += 1; },
    updateOrdersAndBookingsKPIs: () => {},
    notifyDashboard: (level, key) => { notices.push(key); },
  };

  vm.createContext(sandbox);
  vm.runInContext(
    `${SECTION}
this.__loadOrdersData = loadOrdersData;
this.__state = () => ({
  orders: ordersList, bookings: bookingsList,
  ordersFailed: ordersListFailed, bookingsFailed: bookingsListFailed,
  ordersLoaded: ordersListLoaded, bookingsLoaded: bookingsListLoaded,
});`,
    sandbox,
    { filename: 'dashboard-orders-section.js' },
  );

  return {
    sandbox,
    calls,
    renders,
    notices,
    node,
    state: () => sandbox.__state(),
    loadOrdersData: () => sandbox.__loadOrdersData(),
    retryOrders: () => sandbox.window.retryOrdersList(),
    retryBookings: () => sandbox.window.retryBookingsList(),
    resolve(kind, index, value) {
      const call = pending[kind][index];
      assert.ok(call, `${kind} request ${index} must be pending`);
      call.resolve(value);
    },
    reject(kind, index, error) {
      const call = pending[kind][index];
      assert.ok(call, `${kind} request ${index} must be pending`);
      call.reject(error || new Error(`${kind} down`));
    },
    pendingCount: (kind) => pending[kind].length,
    setBot(next) { sandbox.currentBot = next; },
  };
}

const ordersOk = (rows) => ({ success: true, data: rows });
const bookingsOk = (rows) => ({ success: true, data: rows });

test('a failed orders list does not drop the bookings reply already in flight', async () => {
  const h = makeHarness();
  const load = h.loadOrdersData();
  await tick();
  assert.equal(h.calls.orders, 1);
  assert.equal(h.calls.bookings, 1);

  // orders fails first, the merchant hits retry on the orders row
  h.reject('orders', 0);
  await tick();
  assert.equal(h.state().ordersFailed, true, 'the orders list shows its error row');
  const retry = h.retryOrders();
  await tick();
  assert.equal(h.calls.orders, 2, 'retry asks for orders again');

  // the ORIGINAL bookings reply (started before the retry) arrives now
  const bookingsPaintsBefore = h.renders.bookings;
  h.resolve('bookings', 0, bookingsOk([{ _id: 'b1', customerName: 'Nour' }]));
  await tick();
  assert.deepEqual(h.state().bookings.map((b) => b._id), ['b1'], 'the in-flight bookings reply still renders');
  assert.equal(h.renders.bookings - bookingsPaintsBefore, 1, 'the bookings list is painted');
  assert.equal(h.state().bookingsFailed, false, 'and it is not marked failed');
  assert.equal(h.node('bookingsTableBody').innerHTML, '', 'no error row was written over the bookings table');

  // the retry's own reply lands afterwards
  h.resolve('orders', 1, ordersOk([{ _id: 'o1' }]));
  await Promise.all([load, retry]);
  assert.deepEqual(h.state().orders.map((o) => o._id), ['o1'], 'the retried orders list loads');
  assert.equal(h.state().ordersFailed, false);
});

test('a failed bookings list does not drop the orders reply already in flight', async () => {
  const h = makeHarness();
  const load = h.loadOrdersData();
  await tick();

  h.reject('bookings', 0);
  await tick();
  assert.equal(h.state().bookingsFailed, true, 'the bookings list shows its error row');
  const retry = h.retryBookings();
  await tick();
  assert.equal(h.calls.bookings, 2, 'retry asks for bookings again');

  const ordersPaintsBefore = h.renders.orders;
  h.resolve('orders', 0, ordersOk([{ _id: 'o1' }]));
  await tick();
  assert.deepEqual(h.state().orders.map((o) => o._id), ['o1'], 'the in-flight orders reply still renders');
  assert.equal(h.renders.orders - ordersPaintsBefore, 1, 'the orders list is painted');
  assert.equal(h.state().ordersFailed, false);
  assert.equal(h.node('ordersTableBody').innerHTML, '', 'no error row was written over the orders table');

  h.resolve('bookings', 1, bookingsOk([{ _id: 'b1' }]));
  await Promise.all([load, retry]);
  assert.deepEqual(h.state().bookings.map((b) => b._id), ['b1'], 'the retried bookings list loads');
  assert.equal(h.state().bookingsFailed, false);
});

test('two retries of the same list drop the older reply, not the newer one', async () => {
  const h = makeHarness();
  const load = h.loadOrdersData();
  await tick();
  h.reject('bookings', 0);
  await tick();

  const first = h.retryOrders();
  await tick();
  const second = h.retryOrders();
  await tick();
  assert.equal(h.calls.orders, 3, 'the wrapper plus two retries');

  // the newer reply lands first, the older one afterwards
  h.resolve('orders', 2, ordersOk([{ _id: 'new' }]));
  await tick();
  h.resolve('orders', 1, ordersOk([{ _id: 'old' }]));
  await tick();
  assert.deepEqual(h.state().orders.map((o) => o._id), ['new'], 'the newer reply owns the list');
  assert.equal(h.state().ordersFailed, false);

  // the wrapper's own orders reply, superseded by both retries, lands last
  h.resolve('orders', 0, ordersOk([{ _id: 'superseded' }]));
  h.resolve('bookings', 0, bookingsOk([]));
  await Promise.all([load, first, second]);
  assert.deepEqual(h.state().orders.map((o) => o._id), ['new'], 'a late reply from the first run is still dropped');
});

test('a stale bookings reply arriving after a newer one is dropped, not painted over it', async () => {
  const h = makeHarness();
  const load = h.loadOrdersData();
  await tick();
  h.reject('bookings', 0);
  await tick();
  assert.equal(h.state().bookingsFailed, true);

  // two retries of the bookings list alone: only the newer reply owns it
  const first = h.retryBookings();
  await tick();
  const second = h.retryBookings();
  await tick();
  assert.equal(h.calls.bookings, 3, 'the wrapper plus two retries');

  const paintsBefore = h.renders.bookings;
  h.resolve('bookings', 2, bookingsOk([{ _id: 'new' }]));
  await tick();
  assert.deepEqual(h.state().bookings.map((b) => b._id), ['new'], 'the newer reply paints');
  assert.equal(h.renders.bookings - paintsBefore, 1);

  // the older reply arrives afterwards: it must be thrown away, not painted over
  const paintsAfter = h.renders.bookings;
  h.resolve('bookings', 1, bookingsOk([{ _id: 'old' }]));
  await tick();
  assert.deepEqual(h.state().bookings.map((b) => b._id), ['new'], 'the late older reply never replaces the newer list');
  assert.equal(h.renders.bookings - paintsAfter, 0, 'and it does not repaint the bookings table');
  assert.equal(h.state().bookingsFailed, false, 'a dropped reply is not reported as a failure');

  h.resolve('orders', 0, ordersOk([]));
  await Promise.all([load, first, second]);
});

test('an ordinary load still paints both lists with no cross-talk', async () => {
  const h = makeHarness();
  const load = h.loadOrdersData();
  await tick();
  h.resolve('orders', 0, ordersOk([{ _id: 'o1' }, { _id: 'o2' }]));
  h.resolve('bookings', 0, bookingsOk([{ _id: 'b1' }]));
  const result = await load;
  // a copy: the wrapper's object comes from the vm realm, so compare fields
  assert.deepEqual({ ...result }, { orders: true, bookings: true });
  assert.deepEqual(h.state().orders.map((o) => o._id), ['o1', 'o2']);
  assert.deepEqual(h.state().bookings.map((b) => b._id), ['b1']);
  assert.equal(h.state().ordersFailed || h.state().bookingsFailed, false);
  assert.deepEqual(h.notices, [], 'no failure notice on a clean load');
});

test('a full reload supersedes an in-flight retry of either list', async () => {
  const h = makeHarness();
  const first = h.loadOrdersData();
  await tick();
  h.reject('orders', 0, new Error('first orders call fails'));
  await tick();
  const retry = h.retryOrders();
  await tick();

  // a full reload starts while the retry is still open: it owns both lists now
  const reload = h.loadOrdersData();
  await tick();
  h.resolve('bookings', 0, bookingsOk([]));
  h.resolve('orders', 1, ordersOk([{ _id: 'retried' }])); // superseded by the reload
  await tick();
  h.resolve('orders', 2, ordersOk([{ _id: 'reloaded' }]));
  h.resolve('bookings', 1, bookingsOk([{ _id: 'b2' }]));
  await Promise.all([first, retry, reload]);
  assert.deepEqual(h.state().orders.map((o) => o._id), ['reloaded'], 'the reload owns the list');
  assert.deepEqual(h.state().bookings.map((b) => b._id), ['b2']);
});
