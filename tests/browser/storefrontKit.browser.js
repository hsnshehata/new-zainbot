'use strict';

// Storefront kit (layout5 Editorial / layout6 Commerce) — permanent regression
// coverage for the shared kit that shipped in PR #150.
//
// Real app, real storefront pages, synthetic Mongo only, external requests
// blocked. Covers: 0 / 1 / many products, quantity vs stock (tracked, zero,
// untracked), coupon reset when the cart changes, a delayed/stale coupon
// response losing to the newer one, form fields and focus surviving a
// re-render, and AR/EN strings.

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'synthetic-kit-browser-secret-32';
process.env.CRON_JOBS_ENABLED = 'false';
process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';

const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const puppeteer = require('puppeteer');

const LAYOUTS = ['layout5', 'layout6'];

async function boot() {
  const db = await MongoMemoryServer.create();
  process.env.MONGODB_URI = db.getUri('storefront-kit-tests');
  await mongoose.connect(process.env.MONGODB_URI);
  const app = require('../../server/server');
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { db, server, base: `http://127.0.0.1:${server.address().port}` };
}

async function seed() {
  const Store = require('../../server/models/Store');
  const Product = require('../../server/models/Product');
  const userId = new mongoose.Types.ObjectId();

  const make = async (link, products) => {
    const store = await Store.create({
      storeName: 'متجر اختبار ' + link,
      storeLink: link,
      templateId: 1,
      userId,
      adminConfig: { enableCart: true, landingLayout: 'layout5' },
    });
    const rows = [];
    for (const product of products) {
      rows.push(await Product.create(Object.assign({
        storeId: store._id,
        currency: 'EGP',
        description: 'منتج اختبار محلي',
      }, product)));
    }
    return { store, products: rows };
  };

  const empty = await make('kit-empty', []);
  const single = await make('kit-single', [{ productName: 'منتج واحد', price: 50, stock: 3 }]);
  const main = await make('kit-main', [
    { productName: 'مخزون خمسة', price: 100, stock: 5 },
    { productName: 'منتج نافد', price: 100, stock: 0 },
    { productName: 'كمية غير متتبعة', price: 100, stock: 0, stockTracked: false },
    { productName: 'منتج ثالث', price: 20, stock: 9 },
    { productName: 'منتج رابع', price: 20, stock: 9 },
    { productName: 'منتج خامس', price: 20, stock: 9 },
  ]);
  return { empty, single, main };
}

async function openPage(browser, base) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  await page.setBypassServiceWorker(true);
  await page.setCacheEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().startsWith(base) || req.url().startsWith('data:')) return req.continue();
    return req.abort();
  });
  return page;
}

async function gotoStore(page, base, link) {
  await page.goto(`${base}/store/${link}/landing`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('[data-add], .stk-empty, [data-open-cart]', { timeout: 15000 });
}

async function main() {
  const { db, server, base } = await boot();
  const { empty, single, main: mainStore } = await seed();
  const Store = require('../../server/models/Store');
  const cartKey = `zain_cart_${mainStore.store._id}`;
  let browser;
  try {
    browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

    for (const layout of LAYOUTS) {
      await Store.updateOne({ _id: empty.store._id }, { $set: { 'adminConfig.landingLayout': layout } });
      await Store.updateOne({ _id: single.store._id }, { $set: { 'adminConfig.landingLayout': layout } });
      await Store.updateOne({ _id: mainStore.store._id }, { $set: { 'adminConfig.landingLayout': layout } });

      // ---------- 1) zero / one / many products ----------
      {
        const page = await openPage(browser, base);
        await gotoStore(page, base, 'kit-empty');
        const emptyState = await page.evaluate(() => ({
          adds: document.querySelectorAll('[data-add]').length,
          text: (document.body.innerText || '').trim(),
        }));
        assert.equal(emptyState.adds, 0, `${layout}: an empty store renders no add buttons`);
        assert.match(emptyState.text, /لا توجد منتجات|No products|No matching/i, `${layout}: empty state is shown`);
        await page.close();
      }
      {
        const page = await openPage(browser, base);
        await gotoStore(page, base, 'kit-single');
        assert.equal(await page.evaluate(() => new Set(Array.from(document.querySelectorAll('[data-add]')).map((b) => b.getAttribute('data-add'))).size), 1, `${layout}: one product renders one card`);
        await page.close();
      }
      {
        const page = await openPage(browser, base);
        await gotoStore(page, base, 'kit-main');
        assert.equal(await page.evaluate(() => new Set(Array.from(document.querySelectorAll('[data-add]')).map((b) => b.getAttribute('data-add'))).size), 6, `${layout}: six products render six cards`);
        await page.close();
      }

      // ---------- 2) quantity vs stock ----------
      {
        const page = await openPage(browser, base);
        const toasts = [];
        await page.exposeFunction('__captureToast', (text) => toasts.push(text));
        await page.evaluateOnNewDocument(() => {
          const observer = new MutationObserver((records) => {
            for (const record of records) {
              for (const node of record.addedNodes) {
                if (node.nodeType === 1 && node.classList && node.classList.contains('stk-toast')) {
                  window.__captureToast(node.textContent || '');
                }
              }
            }
          });
          document.addEventListener('DOMContentLoaded', () => observer.observe(document.body, { childList: true }));
        });
        await gotoStore(page, base, 'kit-main');

        // stock 5: add six times, the cart must stop at five.
        const stockFiveId = String(mainStore.products[0]._id);
        for (let i = 0; i < 6; i += 1) {
          await page.evaluate((id) => {
            const btn = document.querySelector(`[data-add="${id}"]`);
            if (btn) btn.click();
          }, stockFiveId);
        }
        const cartAfter = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), cartKey);
        const qty = Object.values(cartAfter).reduce((sum, n) => sum + Number(n || 0), 0);
        assert.equal(qty, 5, `${layout}: adding six of a five-stock product stops at five`);
        assert.ok(toasts.includes('أقصى كمية متاحة حالياً: 5'), `${layout}: the cap is announced in Arabic (${JSON.stringify(toasts)})`);

        // the same guard exists inside the cart: five in the cart, one more is refused.
        await page.click('[data-open-cart]');
        await page.waitForSelector('[data-cart-list] [data-act="inc"]');
        await page.click('[data-cart-list] [data-act="inc"]');
        await new Promise((r) => setTimeout(r, 300));
        const cartLevel = await page.evaluate(() => ({
          qty: (document.querySelector('[data-cart-list] .stk-qty span') || {}).textContent || '',
          total: (document.querySelector('[data-cart-total]') || {}).textContent || '',
        }));
        assert.equal(cartLevel.qty.trim(), '5', `${layout}: the in-cart increase cannot pass the stock cap`);
        assert.ok(toasts.filter((m) => m === 'أقصى كمية متاحة حالياً: 5').length >= 2,
          `${layout}: the in-cart cap is announced as well`);
        await page.evaluate(() => { const b = document.querySelector('.stk-cart-close, [data-cart-close]'); if (b) b.click(); });

        // out of stock: nothing is added.
        const zeroId = String(mainStore.products[1]._id);
        const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), cartKey);
        await page.evaluate((id) => {
          const btn = document.querySelector(`[data-add="${id}"]`);
          if (btn) btn.click();
        }, zeroId);
        const afterZero = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), cartKey);
        assert.deepEqual(afterZero, before, `${layout}: an out-of-stock product never enters the cart`);
        const zeroBtn = await page.evaluate((id) => {
          const b = document.querySelector(`[data-add="${id}"]`);
          return b ? { disabled: !!b.disabled || b.getAttribute('aria-disabled') === 'true', label: b.textContent } : null;
        }, zeroId);
        assert.ok(zeroBtn && zeroBtn.disabled, `${layout}: the out-of-stock button is disabled`);
        assert.equal(zeroBtn.label.trim(), 'نفد المخزون', `${layout}: the out-of-stock label is Arabic`);
        assert.ok(zeroBtn.disabled, `${layout}: out of stock never silently adds`);

        // untracked stock: never added, always asks for confirmation.
        const untrackedId = String(mainStore.products[2]._id);
        await page.evaluate((id) => {
          const btn = document.querySelector(`[data-add="${id}"]`);
          if (btn) btn.click();
        }, untrackedId);
        const afterUntracked = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), cartKey);
        assert.deepEqual(afterUntracked, before, `${layout}: an untracked-stock product never enters the cart`);
        const untrackedState = await page.evaluate((id) => {
          const b = document.querySelector(`[data-add="${id}"]`);
          return b ? { disabled: !!b.disabled || b.getAttribute('aria-disabled') === 'true' } : null;
        }, untrackedId);
        assert.ok(toasts.includes('الكمية غير مؤكدة في المتجر المتصل. يلزم تأكيدها قبل الشراء.'),
          `${layout}: untracked stock is refused with the exact Arabic confirmation message`);
        assert.equal(untrackedState.disabled, false, `${layout}: the untracked control stays clickable and is refused at add time`);
        await page.close();
      }

      // ---------- 3+4+5+6) coupon reset, stale response, fields/focus, AR/EN ----------
      {
        const page = await openPage(browser, base);
        let validateCalls = 0;
        await page.setRequestInterception(true);
        page.removeAllListeners('request');
        page.on('request', async (req) => {
          const url = req.url();
          if (!url.startsWith(base) && !url.startsWith('data:')) return req.abort();
          if (url.includes('/api/coupons/') && url.endsWith('/validate')) {
            validateCalls += 1;
            const body = JSON.parse(req.postData() || '{}');
            const code = String(body.code || '');
            const delay = code === 'SLOW' ? 1200 : 60;
            const discount = code === 'SLOW' ? 5 : 10;
            await new Promise((r) => setTimeout(r, delay));
            return req.respond({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ code, discount, total: 100 - discount }),
            });
          }
          return req.continue();
        });

        await gotoStore(page, base, 'kit-main');
        await page.evaluate((key) => {
          localStorage.setItem(key, JSON.stringify({}));
        }, cartKey);
        await page.reload({ waitUntil: 'networkidle0' });
        await page.waitForSelector('[data-add]');

        // put one five-stock item in the cart, then open the drawer
        await page.evaluate((id) => {
          const btn = document.querySelector(`[data-add="${id}"]`);
          if (btn) btn.click();
        }, String(mainStore.products[0]._id));
        await page.click('[data-open-cart]');
        await page.waitForSelector('[data-checkout] form');

        // 5) fields and focus survive a re-render
        await page.type('[data-checkout] form [name="name"]', 'حسن اختبار');
        await page.type('[data-checkout] form [name="phone"]', '201000000000');
        await page.focus('[data-checkout] form [name="name"]');
        const incSel = '[data-cart-list] [data-act="inc"]';
        await page.click(incSel);
        const afterRerender = await page.evaluate(() => ({
          name: document.querySelector('[data-checkout] form [name="name"]').value,
          phone: document.querySelector('[data-checkout] form [name="phone"]').value,
          focusAct: (document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-act')) || '',
        }));
        assert.equal(afterRerender.name, 'حسن اختبار', `${layout}: the name field survives a re-render`);
        assert.equal(afterRerender.phone, '201000000000', `${layout}: the phone field survives a re-render`);
        assert.equal(afterRerender.focusAct, 'inc', `${layout}: focus stays on the control that was used`);

        // 3) coupon applies, then a cart change clears it
        await page.type('[data-checkout] form [name="coupon"]', 'FAST');
        await page.click('[data-apply]');
        await page.waitForFunction(() => /تم تطبيق|Code applied/.test((document.querySelector('[data-coupon-msg]') || {}).textContent || ''), { timeout: 8000 });
        const appliedTotal = await page.$eval('[data-live-total]', (el) => el.textContent);
        assert.match(appliedTotal, /90/, `${layout}: the applied total reflects the discount`);
        await page.click('[data-cart-list] [data-act="inc"]');
        const afterCartChange = await page.evaluate(() => ({
          msg: (document.querySelector('[data-coupon-msg]') || {}).textContent || '',
          live: (document.querySelector('[data-live-total]') || {}).textContent || '',
          total: (document.querySelector('[data-cart-total]') || {}).textContent || '',
        }));
        assert.equal(afterCartChange.msg.trim(), 'تم إلغاء الكوبون بعد تغيير السلة، أعد تطبيقه',
          `${layout}: the Arabic cancellation message is exact`);
        assert.equal(afterCartChange.live.trim(), afterCartChange.total.trim(), `${layout}: the displayed total goes back to the plain cart total`);

        // 4) a delayed response never overwrites a newer one
        await page.evaluate(() => { document.querySelector('[data-checkout] form [name="coupon"]').value = ''; });
        await page.type('[data-checkout] form [name="coupon"]', 'SLOW');
        await page.click('[data-apply]');
        await page.evaluate(() => {
          const input = document.querySelector('[data-checkout] form [name="coupon"]');
          input.value = 'FAST';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await page.click('[data-apply]');
        await page.waitForFunction(() => /تم تطبيق|Code applied/.test((document.querySelector('[data-coupon-msg]') || {}).textContent || ''), { timeout: 8000 });
        await new Promise((r) => setTimeout(r, 1500));
        const afterStale = await page.evaluate(() => ({
          msg: (document.querySelector('[data-coupon-msg]') || {}).textContent || '',
          live: (document.querySelector('[data-live-total]') || {}).textContent || '',
        }));
        assert.match(afterStale.msg, /10\.00/, `${layout}: the newer coupon response wins`);
        assert.doesNotMatch(afterStale.msg, /5\.00/, `${layout}: the delayed response is ignored`);
        assert.ok(validateCalls >= 2, `${layout}: both coupon requests were made`);

        // 6) AR/EN
        await page.evaluate(() => { document.documentElement.lang = 'en'; });
        await page.evaluate(() => { const b = document.querySelector('[data-cart-close], .stk-cart-close'); if (b) b.click(); });
        await page.click('[data-open-cart]');
        await page.waitForSelector('[data-checkout] form');
        const english = await page.evaluate(() => ({
          list: (document.querySelector('[data-cart-list]') || {}).innerText || '',
          coupon: (document.querySelector('[data-checkout] form [name="coupon"]') || {}).placeholder || '',
          incLabel: (document.querySelector('[data-cart-list] [data-act="inc"]') || {}).getAttribute ? document.querySelector('[data-cart-list] [data-act="inc"]').getAttribute('aria-label') : '',
          rmLabel: (document.querySelector('[data-cart-list] [data-act="rm"]') || {}).getAttribute ? document.querySelector('[data-cart-list] [data-act="rm"]').getAttribute('aria-label') : '',
          labels: Array.from(document.querySelectorAll('[data-checkout] form label > span')).map((el) => el.textContent.trim()),
          payLabels: Array.from(document.querySelectorAll('[data-checkout] form .stk-pay label')).map((el) => el.textContent.trim()),
        }));
        assert.equal(english.coupon.trim(), 'Discount code (optional)', `${layout}: exact English coupon placeholder`);
        assert.equal(english.incLabel, 'Increase', `${layout}: exact English increase label`);
        assert.equal(english.rmLabel, 'Remove', `${layout}: exact English remove label`);
        assert.deepEqual(english.labels, ['Full name', 'Contact phone number', 'Email (optional)', 'Full address (city/area/street)'],
          `${layout}: the checkout field labels are exactly English`);
        assert.deepEqual(english.payLabels, ['Cash on delivery', 'Send the order on WhatsApp (confirm and pay by wallet or InstaPay)'],
          `${layout}: the payment labels are exactly English`);
        await page.close();
      }

      console.log(`STOREFRONT_KIT_PASS ${layout}`);
    }
  } finally {
    if (browser) await browser.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    if (db) await db.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
