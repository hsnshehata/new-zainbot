'use strict';
// P2-01: one guide card leads, and only its button is the page's primary
// action. The decision is pure display: it reads the snapshot and never
// changes progress, data, handlers or focus order.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const DASHBOARD_JS = fs.readFileSync(path.join(root, 'public/js/dashboard_new.js'), 'utf8');
const TRANSLATIONS_JS = fs.readFileSync(path.join(root, 'public/js/dashboard-translations.js'), 'utf8');

const STEPS = ['personalized', 'trained', 'tested', 'connected'];
const REQUIRED = ['personalized', 'trained', 'tested'];
const BUTTON_IDS = { personalized: 'onboardPersonalize', trained: 'onboardTrain', tested: 'onboardTest', connected: 'onboardConnect' };

function loadTranslations(){
  const sandbox = { window: {} };
  vm.runInNewContext(TRANSLATIONS_JS, sandbox, { filename: 'dashboard-translations.js' });
  return sandbox.window.DASHBOARD_TRANSLATIONS;
}

function makeEl(tag){
  const el = {
    tagName: tag, textContent: '', hidden: false, disabled: false, dataset: {}, _classes: new Set(), children: {},
    classList: {
      toggle(name, force){ if (force) el._classes.add(name); else el._classes.delete(name); },
      contains(name){ return el._classes.has(name); },
      add(name){ el._classes.add(name); },
      remove(name){ el._classes.delete(name); }
    },
    querySelector(selector){ return el.children[selector] || null; }
  };
  return el;
}

// Runs the real renderOnboarding from dashboard_new.js against a small fake
// guide, exactly as the dashboard builds it.
function makeHarness(translations){
  const byId = {};
  const stepEls = {};
  const guide = makeEl('details');
  guide.querySelector = (selector) => {
    const match = /^\[data-step="(.+)"\]$/.exec(selector);
    return match ? (stepEls[match[1]] || null) : null;
  };
  for (const key of STEPS){
    const step = makeEl('article');
    const status = makeEl('span');
    const badge = makeEl('span');
    const action = makeEl('button');
    action._classes.add('btn');
    action._classes.add('btn-secondary');
    action._classes.add('btn-sm');
    step.children['.onboarding-status'] = status;
    step.children['.onboarding-next'] = badge;
    step.children['.btn'] = action;
    stepEls[key] = step;
    byId[BUTTON_IDS[key]] = action;
  }
  for (const id of ['onboardingProgress', 'onboardingFeedback', 'onboardRetry']) byId[id] = makeEl(id === 'onboardingFeedback' ? 'p' : 'div');

  const start = DASHBOARD_JS.indexOf('function onboardingNextStep(');
  const end = DASHBOARD_JS.indexOf('// Live channel state for the checklist.');
  assert.ok(start > 0 && end > start, 'the guide renderers must be findable in dashboard_new.js');
  const slice = DASHBOARD_JS.slice(start, end);

  const g = globalThis;
  const saved = {
    document: g.document, guide: g.guide, translations: g.translations,
    currentLanguage: g.currentLanguage, onboardingSnapshot: g.onboardingSnapshot, currentBot: g.currentBot
  };
  g.document = { getElementById: (id) => byId[id] || null };
  g.guide = guide;
  g.translations = translations;
  g.currentLanguage = 'ar';
  g.onboardingSnapshot = null;
  g.currentBot = { _id: 'bot1' };
  vm.runInThisContext(slice, { filename: 'dashboard_new.onboarding.js' });

  return {
    byId,
    stepEls,
    render(snapshot, lang){
      g.currentLanguage = lang;
      g.onboardingSnapshot = snapshot;
      g.renderOnboarding();
    },
    done(){ Object.assign(g, saved); }
  };
}

function recommended(h){
  return STEPS.filter((key) => h.stepEls[key].dataset.recommended === 'true');
}

function primaryButtons(h){
  return STEPS.filter((key) => h.stepEls[key].querySelector('.btn').classList.contains('btn-primary'));
}

function badges(h){
  return STEPS.filter((key) => h.stepEls[key].querySelector('.onboarding-next').hidden === false);
}

function expectedCard(steps){
  for (const key of REQUIRED) if (!steps[key]) return key;
  return null;
}

const translations = loadTranslations();

test('the new strings exist in both languages', () => {
  assert.equal(translations.en.onboard_next_step, 'Next step');
  assert.equal(translations.ar.onboard_next_step, 'الخطوة التالية');
  assert.match(translations.en.onboard_all_done, /all set/i);
  assert.match(translations.ar.onboard_all_done, /مبروك/);
});

for (const lang of ['ar', 'en']){
  // All sixteen combinations of the four steps in the ready state.
  for (let mask = 0; mask < 16; mask += 1){
    const steps = {};
    STEPS.forEach((key, index) => { steps[key] = Boolean(mask & (1 << index)); });
    const card = expectedCard(steps);
    const label = STEPS.filter((key) => steps[key]).join('+') || 'none';
    test(`ready [${label}] recommends ${card || 'nothing'} (${lang})`, () => {
      const h = makeHarness(translations);
      try {
        h.render({ status: 'ready', botId: 'bot1', steps }, lang);
        if (card){
          assert.deepEqual(recommended(h), [card], 'exactly the leading card carries the badge');
          assert.deepEqual(primaryButtons(h), [card], 'the leading card is the only primary action');
          assert.deepEqual(badges(h), [card], 'the badge shows on the leading card only');
          assert.equal(h.stepEls[card].querySelector('.onboarding-next').textContent, translations[lang].onboard_next_step);
        } else {
          assert.deepEqual(recommended(h), [], 'a finished guide highlights no card');
          assert.deepEqual(primaryButtons(h), [], 'a finished guide forces no primary action');
          assert.deepEqual(badges(h), [], 'a finished guide shows no next-step badge');
          assert.equal(h.byId.onboardingFeedback.hidden, false, 'the guide congratulates the merchant');
          assert.equal(h.byId.onboardingFeedback.textContent, translations[lang].onboard_all_done);
        }
        for (const key of STEPS){
          const btn = h.stepEls[key].querySelector('.btn');
          assert.equal(btn.classList.contains('btn-secondary'), key !== card, 'every other card stays secondary');
        }
      } finally { h.done(); }
    });
  }
}

test('empty recommends creating an agent and never claims an empty catalog of steps', () => {
  for (const lang of ['ar', 'en']){
    const h = makeHarness(translations);
    try {
      h.render({ status: 'empty' }, lang);
      assert.deepEqual(recommended(h), ['personalized']);
      assert.deepEqual(primaryButtons(h), ['personalized']);
      assert.equal(h.byId.onboardPersonalize.textContent, translations[lang].onboard_create);
    } finally { h.done(); }
  }
});

test('loading shows no recommendation and no primary action', () => {
  for (const lang of ['ar', 'en']){
    const h = makeHarness(translations);
    try {
      h.render({ status: 'loading' }, lang);
      assert.deepEqual(recommended(h), []);
      assert.deepEqual(primaryButtons(h), []);
      assert.deepEqual(badges(h), []);
      assert.equal(h.byId.onboardingProgress.textContent, translations[lang].onboard_checking);
    } finally { h.done(); }
  }
});

test('an error offers the retry button only', () => {
  for (const lang of ['ar', 'en']){
    const h = makeHarness(translations);
    try {
      h.render({ status: 'error', botId: 'bot1' }, lang);
      assert.deepEqual(recommended(h), []);
      assert.deepEqual(primaryButtons(h), []);
      assert.equal(h.byId.onboardRetry.hidden, false, 'the existing retry stays visible');
      assert.equal(h.byId.onboardingFeedback.textContent, translations[lang].onboard_read_failed);
    } finally { h.done(); }
  }
});

test('state and language switches never leave styling behind', () => {
  const h = makeHarness(translations);
  try {
    h.render({ status: 'ready', botId: 'bot1', steps: { personalized: false, trained: false, tested: false, connected: false } }, 'ar');
    assert.deepEqual(recommended(h), ['personalized']);
    assert.equal(h.stepEls.personalized.querySelector('.onboarding-next').textContent, translations.ar.onboard_next_step);

    h.render({ status: 'ready', botId: 'bot1', steps: { personalized: true, trained: false, tested: false, connected: false } }, 'en');
    assert.deepEqual(recommended(h), ['trained'], 'the highlight moved with the snapshot');
    assert.equal(h.stepEls.personalized.dataset.recommended, 'false', 'the previous card is cleared');
    assert.equal(h.stepEls.personalized.querySelector('.onboarding-next').hidden, true);
    assert.equal(h.stepEls.personalized.querySelector('.onboarding-next').textContent, '');
    assert.equal(h.stepEls.trained.querySelector('.onboarding-next').textContent, 'Next step', 'the language switch re-renders the badge');

    h.render({ status: 'error', botId: 'bot1' }, 'en');
    assert.deepEqual(recommended(h), [], 'an error clears the highlight');
    assert.deepEqual(primaryButtons(h), [], 'an error leaves no primary action on a card');

    h.render({ status: 'ready', botId: 'bot1', steps: { personalized: true, trained: true, tested: true, connected: false } }, 'ar');
    assert.deepEqual(recommended(h), [], 'finishing the required steps clears the highlight');
    assert.equal(h.byId.onboardingFeedback.hidden, false);
  } finally { h.done(); }
});

test('the markup ships the badge slot and no fixed primary button', () => {
  const html = fs.readFileSync(path.join(root, 'public/dashboard.html'), 'utf8');
  for (const key of STEPS){
    const card = new RegExp(`data-step="${key}">[\\s\\S]{0,200}?class="onboarding-next"`);
    assert.match(html, card, `${key} carries the badge slot`);
  }
  assert.doesNotMatch(html, /class="btn btn-primary btn-sm" id="onboardTest"/, 'the chat button is no longer fixed primary');
  assert.match(html, /\.onboarding-step\[data-recommended="true"\]/);
});
