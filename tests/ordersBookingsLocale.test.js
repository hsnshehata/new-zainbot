'use strict';
// #53: execute the actual locale switch, list loaders and list renderers.
// No real bot, HTTP, database or browser is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js/dashboard_new.js'), 'utf8').replace(/\r\n/g, '\n');
const dictionarySource = fs.readFileSync(path.join(root, 'public/js/dashboard-translations.js'), 'utf8');
const dictionary = Function('window', dictionarySource + ';return window.DASHBOARD_TRANSLATIONS;')({});
function section(start, end) {
  const a = js.indexOf(start);
  const b = js.indexOf(end, a + 1);
  assert.ok(a >= 0 && b > a, 'actual source sections must exist');
  return js.slice(a, b);
}
const language = section('  function applyLanguage(', '  // Render registry wiring');
const lists = section('  let ordersList = [];', '  // D05c: shared per-row');
function harness() {
  // Only unrelated dashboard functions are stubbed. The affected code and
  // translations run verbatim, including per-list request ownership.
  return Function('translations', `
    let currentLanguage = 'ar', currentBot = {_id:'fictional'}, currentUser = null;
    let channelStatusSnapshot = null, storeModule = null;
    const nodes = {};
    const node = () => ({innerHTML:'', textContent:'', value:'', setAttribute(){},
      appendChild(x){this.innerHTML += x.innerHTML;}});
    const document = {documentElement:node(), querySelectorAll(){return [];},
      getElementById(k){return nodes[k] ?? (nodes[k]=node());}, createElement:node};
    const window = {ZainbotLangPersistence:{writeStoredLanguage:l=>l},
      ZainBotDashboardI18n:{refreshLanguageRenderers(){}}};
    const console = {error(){}}, warnings = [];
    const notifyDashboard = (...x) => warnings.push(x);
    const escapeHtml=String,formatNumber=String,formatDate=String;
    const langToggleBtn=node(), pending=[];
    const dashboardRequest = () => new Promise((resolve,reject)=>pending.push({resolve,reject}));
    const noop=()=>{};
    const renderFaqs=noop,renderApiKeys=noop,renderWebhookLogs=noop,renderAdminKeys=noop,
      renderAccountMenu=noop,renderOverviewLocalizedStrings=noop,paintSelectedPlan=noop,
      refreshSubscriptionMeta=noop,renderChannelStatuses=noop,renderOnboarding=noop,
      renderAgentReviewSummary=noop,renderCatalogStatus=noop;
    ${language}
    ${lists}
    return {nodes, pending, warnings, loadOrdersData, applyLanguage,
      retryOrders:window.retryOrdersList,retryBookings:window.retryBookingsList,
      data:()=>({ordersList,bookingsList})};
  `)(dictionary);
}
const order = {_id:'fictional-order-1', status:'pending', customerName:'Fixture'};
const booking = {_id:'fictional-booking-1', status:'confirmed', customerName:'Fixture'};
const ok = data => ({success:true,data});
const resolve = (h,n,data) => h.pending[n].resolve(ok(data));
const reject = (h,n) => h.pending[n].reject(new Error('synthetic unavailable'));
const contains = (h,id,key,locale) => assert.ok(h.nodes[id].innerHTML.includes(dictionary[locale][key]), id+' '+key+' '+locale);
const badge = (h,id,n,key,l) => assert.equal(h.nodes[id].textContent,n+' '+dictionary[l][key]);
function badges(h,locale,orders,bookings) {
  badge(h,'ordersCountBadge',orders,'orders_count_unit',locale);
  badge(h,'bookingsCountBadge',bookings,'bookings_count_unit',locale);
}
test('unloaded badges and both loading rows localize without new requests', async () => {
  const h=harness(), p=h.loadOrdersData();
  contains(h,'ordersTableBody','orders_loading','ar');
  contains(h,'bookingsTableBody','bookings_loading','ar');
  h.applyLanguage('en');
  badges(h,'en',0,0);
  contains(h,'ordersTableBody','orders_loading','en');
  contains(h,'bookingsTableBody','bookings_loading','en');
  assert.equal(h.pending.length,2);
  resolve(h,0,[]); resolve(h,1,[]); await p;
});
for (const [from,to] of [['ar','en'],['en','ar']]) {
  test('delayed failure and retry follow active locale '+from+' → '+to, async () => {
    const h=harness();
    h.applyLanguage(from);
    const p=h.loadOrdersData();
    h.applyLanguage(to);
    reject(h,0); reject(h,1); await p;
    for (const [id,key] of [['ordersTableBody','orders_load_error'],['bookingsTableBody','bookings_load_error']]) {
      contains(h,id,key,to); contains(h,id,'feedback_retry',to);
    }
    h.applyLanguage(from);
    contains(h,'ordersTableBody','orders_load_error',from);
    contains(h,'bookingsTableBody','bookings_load_error',from);
    assert.equal(h.pending.length,2);
  });
  test('nonzero badges localize '+from+' → '+to+' → '+from+' without changing data or filters', async () => {
    const h=harness(); h.applyLanguage(from);
    const p=h.loadOrdersData();
    resolve(h,0,[order,{...order,_id:'fictional-order-2',status:'confirmed'}]); resolve(h,1,[booking]); await p;
    badges(h,from,2,1);
    h.nodes.ordersSearchInput.value='no match';
    const ids=['statOrdersTotal','statOrdersPending','statBookingsTotal','statBookingsConfirmed'];
    const values=()=>ids.map(k=>h.nodes[k].textContent);
    const before=values(); assert.deepEqual(before,[2,1,1,1]);
    h.applyLanguage(to); badges(h,to,2,1);
    assert.equal(h.nodes.ordersSearchInput.value,'no match');
    contains(h,'ordersTableBody','orders_no_match',to); contains(h,'bookingsTableBody','bookings_no_match',to);
    assert.deepEqual(values(),before);
    h.applyLanguage(from); badges(h,from,2,1);
    assert.deepEqual(values(),before);
    assert.equal(h.pending.length,2);
    assert.equal(h.data().ordersList.length,2); assert.equal(h.data().bookingsList.length,1);
  });
}
test('successful empty rows and zero badges follow both locales', async () => {
  const h=harness(),p=h.loadOrdersData();
  resolve(h,0,[]);resolve(h,1,[]);await p;
  for (const locale of ['en','ar']) {
    h.applyLanguage(locale);badges(h,locale,0,0);
    contains(h,'ordersTableBody','orders_empty',locale);
    contains(h,'bookingsTableBody','bookings_empty',locale);
  }
  assert.equal(h.pending.length,2);
});
test('simultaneous retries retain both successes; same-bot refresh failure keeps data',async()=>{
  const h=harness(),p=h.loadOrdersData();reject(h,0);reject(h,1);await p;
  const o=h.retryOrders(),b=h.retryBookings();
  resolve(h,2,[order]);resolve(h,3,[booking]);
  assert.deepEqual(await Promise.all([o,b]),[true,true]);
  assert.equal(h.data().ordersList.length,1);assert.equal(h.data().bookingsList.length,1);
  const refresh=h.loadOrdersData();reject(h,4);reject(h,5);await refresh;
  assert.equal(h.data().ordersList.length,1);assert.equal(h.data().bookingsList.length,1);
  assert.deepEqual(h.warnings.map(x=>x[1]),['orders_refresh_failed','bookings_refresh_failed']);
});
