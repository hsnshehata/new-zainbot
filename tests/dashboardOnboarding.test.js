const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { progress } = require('../public/js/dashboard-onboarding');

const faq = { type: 'qa', isActive: true, content: { question: 'Shipping?', answer: 'Three days.' } };
const repliedWebChat = { channel: 'web', messages: [
  { role: 'user', content: 'Shipping?' }, { role: 'assistant', content: 'Three days.' }
] };

test('a newly provisioned bot, empty FAQ and merely opened link do not complete steps', () => {
  assert.deepEqual(progress({ name: 'Default agent' }, [], []), {
    personalized: false, trained: false, tested: false, connected: false
  });
  assert.deepEqual(progress({ customInstructions: '  Help our customers  ' }, [faq], []), {
    personalized: true, trained: true, tested: false, connected: false
  });
});

test('only a saved, active question and answer and a real two-sided web conversation count', () => {
  const bot = { welcomeMessage: 'Hello!' };
  assert.equal(progress(bot, [{ ...faq, content: { question: '   ', answer: 'A' } }], []).trained, false);
  assert.equal(progress(bot, [{ ...faq, isActive: false }], []).trained, false);
  assert.equal(progress(bot, [faq], [{ ...repliedWebChat, channel: 'telegram' }]).tested, false);
  assert.equal(progress(bot, [faq], [{ channel: 'web', messages: [{ role: 'user', content: 'Hi' }] }]).tested, false);
  assert.deepEqual(progress(bot, [faq], [repliedWebChat]), {
    personalized: true, trained: true, tested: true, connected: false
  });
});

test('onboarding check works with a limited projected summary response (no messages array)', () => {
  const bot = { welcomeMessage: 'Hello!' };
  const webSummary = {
    _id: '507f191e810c19729de86099',
    channel: 'web',
    messageCount: 2,
    lastMessage: { role: 'assistant', content: 'Three days.', timestamp: '2026-12-16T10:00:00.000Z' },
    hasTwoSidedReply: true,
  };
  assert.deepEqual(progress(bot, [faq], [webSummary]), {
    personalized: true, trained: true, tested: true, connected: false
  });
  assert.equal(progress(bot, [faq], [{ ...webSummary, hasTwoSidedReply: false }]).tested, false);
  assert.equal(progress(bot, [faq], [{ channel: 'web', messageCount: 2, lastMessage: webSummary.lastMessage }]).tested, false);
  assert.equal(progress(bot, [faq], [{ ...webSummary, channel: 'whatsapp' }]).tested, false);
  assert.equal(progress(bot, [faq], []).tested, false);
});

test('overview guide is wired to real routes and translated in both languages', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/dashboard.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/js/dashboard_new.js'), 'utf8');
  assert.ok(html.indexOf('id="onboardingGuide"') < html.indexOf('class="stats-grid"'));
  assert.match(js, /api\/rules\?botId=\$\{encodeURIComponent\(botId\)\}&type=qa&limit=100&page=\$\{page\}/);
  assert.match(js, /api\/messages\/conversations\?botId=\$\{encodeURIComponent\(botId\)\}/);
  assert.match(js, /api\/messages\/conversations\?botId=\$\{encodeURIComponent\(botId\)\}&channel=web&hasTwoSided=true&limit=1/);
  assert.match(js, /switchTab\('page-agents'(, \{ focusHeading: true \})?\)/);
  assert.match(js, /switchTab\('page-training'(, \{ focusHeading: true \})?\)/);
  assert.match(js, /const marker = \{ botId: String\(currentBot\._id\), opened: false/);
  assert.match(js, /chatPageLink\(marker\.botId/);
});

test('the channel step is wired to the connections page and recorded, and is translated in both languages', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/dashboard.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/js/dashboard_new.js'), 'utf8');
  const translations = fs.readFileSync(path.join(__dirname, '../public/js/dashboard-translations.js'), 'utf8');

  assert.match(html, /data-step="connected"/);
  assert.match(html, /id="onboardConnect"/);
  assert.match(js, /switchTab\('page-channels'(, \{ focusHeading: true \})?\)/);
  assert.match(js, /api\/whatsapp\/session\?botId=\$\{encodeURIComponent\(botId\)\}/);
  // Telemetry: the step names go to the funnel endpoint, and the call is
  // fire-and-forget so a dead analytics endpoint cannot touch the dashboard.
  assert.match(js, /api\/onboarding-events/);
  assert.match(js, /recordOnboardingSteps\(botId, steps\)/);
  assert.match(js, /\.catch\(\(\) => \{\}\)/);

  // Both languages: the count denominator and every key the step renders.
  const en = translations.slice(0, translations.indexOf("ar:"));
  const ar = translations.slice(translations.indexOf("ar:"));
  for (const block of [en, ar]) {
    assert.match(block, /onboard_progress: '.*\{count\}.*4|.*\{count\}.*\u0664/);
    assert.match(block, /onboard_connect_title:/);
    assert.match(block, /onboard_connect_desc:/);
    assert.match(block, /onboard_connect_action:/);
  }
  assert.match(en, /of 4 steps complete/);
  assert.match(ar, /\u0645\u0646 \u0664 \u062e\u0637\u0648\u0627\u062a/);
});

test('a web chat page and a Telegram link are not customer channels', () => {
  const bot = {
    welcomeMessage: 'Hello!',
    connections: { facebook: false, instagram: false, whatsapp: false, telegram: true }
  };
  assert.equal(progress(bot, [faq], [repliedWebChat]).connected, false);
});

test('a linked page, Instagram account or live WhatsApp session completes the channel step', () => {
  const base = { welcomeMessage: 'Hello!', connections: { facebook: false, instagram: false, whatsapp: false } };
  assert.equal(progress({ ...base, connections: { ...base.connections, facebook: true } }, [], []).connected, true);
  assert.equal(progress({ ...base, connections: { ...base.connections, instagram: true } }, [], []).connected, true);
  // Live session state overrides the stored flag in both directions: a stored
  // WhatsApp id with a dead session is not a channel, a live session is.
  assert.equal(progress(base, [], [], { whatsapp: true }).connected, true);
  assert.equal(
    progress({ ...base, connections: { ...base.connections, whatsapp: true } }, [], [], { whatsapp: false }).connected,
    false
  );
});

test('the guide is not complete until a channel is connected', () => {
  const bot = { welcomeMessage: 'Hello!' };
  const withoutChannel = progress(bot, [faq], [repliedWebChat]);
  assert.equal(Object.values(withoutChannel).filter(Boolean).length, 3);
  assert.equal(Object.values(withoutChannel).every(Boolean), false);
  const withChannel = progress({ ...bot, connections: { whatsapp: true } }, [faq], [repliedWebChat]);
  assert.deepEqual(withChannel, { personalized: true, trained: true, tested: true, connected: true });
});
