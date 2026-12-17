'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const workspace = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(workspace, 'public', 'dashboard.html'), 'utf8');
const script = fs
  .readFileSync(path.join(workspace, 'public', 'js', 'dashboard_new.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const translationsScript = fs
  .readFileSync(path.join(workspace, 'public', 'js', 'dashboard-translations.js'), 'utf8')
  .replace(/\r\n/g, '\n');

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing section ${startMarker}`);
  const end = source.indexOf(endMarker, start + 1);
  assert.notEqual(end, -1, `missing section end ${endMarker}`);
  return source.slice(start, end);
}

function loadSkeletonHelpers() {
  const block = sliceBetween(script, '/* <zainbot-dashboard-skeletons> */', '/* </zainbot-dashboard-skeletons> */');
  return vm.runInNewContext(`(() => {\n${block}\nreturn { renderConversationSkeletonRows, renderThreadSkeletonBubbles, renderStatSkeletonValue, renderLoadingSkeletonContainer };\n})()`);
}

function translationKeyValue(language, key) {
  const start = translationsScript.indexOf(`    ${language}: {`);
  const nextLanguage = language === 'en' ? '    ar: {' : '\n    }\n};';
  const end = translationsScript.indexOf(nextLanguage, start + 1);
  assert.notEqual(start, -1, `Missing ${language} translation section`);
  assert.notEqual(end, -1, `Could not delimit ${language} translation section`);
  const section = translationsScript.slice(start, end);
  const match = section.match(new RegExp(`^\\s{6}${key}:\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`, 'm'));
  return match ? (match[1] !== undefined ? match[1] : match[2]) : null;
}

test('three skeleton helpers exist and produce aria-hidden markup', () => {
  const helpers = loadSkeletonHelpers();
  assert.equal(typeof helpers.renderConversationSkeletonRows, 'function');
  assert.equal(typeof helpers.renderThreadSkeletonBubbles, 'function');
  assert.equal(typeof helpers.renderStatSkeletonValue, 'function');
  assert.equal(typeof helpers.renderLoadingSkeletonContainer, 'function');

  const listHtml = helpers.renderConversationSkeletonRows(3);
  assert.match(listHtml, /^<div class="skeleton-list" aria-hidden="true">/);
  assert.equal((listHtml.match(/class="skeleton-chat-row"/g) || []).length, 3, 'renders N conversation skeleton rows');

  const threadHtml = helpers.renderThreadSkeletonBubbles(4);
  assert.match(threadHtml, /^<div class="skeleton-thread" aria-hidden="true">/);
  assert.equal((threadHtml.match(/class="skeleton-bubble-row /g) || []).length, 4, 'renders N thread skeleton bubbles');
  assert.match(threadHtml, /skeleton-bubble--incoming/);
  assert.match(threadHtml, /skeleton-bubble--outgoing/);

  const statHtml = helpers.renderStatSkeletonValue();
  assert.match(statHtml, /class="skeleton-block skeleton-stat-value"/);
  assert.match(statHtml, /aria-hidden="true"/);
});

test('loading container carries role="status" and visually-hidden aria-live="polite" label', () => {
  const helpers = loadSkeletonHelpers();
  const rendered = helpers.renderLoadingSkeletonContainer(
    helpers.renderConversationSkeletonRows(2),
    'Loading <conversations>...'
  );
  assert.match(rendered, /^<div class="skeleton-status" role="status">/);
  assert.match(rendered, /<span class="sr-only" aria-live="polite">Loading &lt;conversations&gt;\.\.\.<\/span>/);
  assert.match(rendered, /<div class="skeleton-list" aria-hidden="true">/);
});

test('inbox list, thread, and overview stat loading paths use the skeleton helpers', () => {
  const inboxLoader = sliceBetween(script, 'async function loadInboxData', 'function renderChatList');
  assert.match(inboxLoader, /renderConversationSkeletonRows\(/, 'inbox list uses conversation row skeletons');
  assert.match(inboxLoader, /renderLoadingSkeletonContainer\(/, 'inbox list wraps skeleton in accessible status container');
  assert.match(inboxLoader, /dashboardT\('inbox_loading'\)/, 'inbox list announces inbox_loading translation key');
  assert.match(inboxLoader, /setAttribute\('aria-busy', 'true'\)/, 'inbox list marks container aria-busy during load');
  assert.doesNotMatch(inboxLoader, /phase:\s*'loading'/, 'inbox list does not render plain-text loading note');

  const selectChat = sliceBetween(script, 'async function selectChat', '// Handle take-over manual reply');
  assert.match(selectChat, /renderThreadSkeletonBubbles\(/, 'thread view uses bubble skeletons');
  assert.match(selectChat, /renderLoadingSkeletonContainer\(/, 'thread view wraps skeleton in accessible status container');
  assert.match(selectChat, /dashboardT\('inbox_loading'\)/, 'thread view announces inbox_loading translation key');
  assert.match(selectChat, /setAttribute\('aria-busy', 'true'\)/, 'thread view marks container aria-busy during load');

  const overviewHelpers = sliceBetween(script, 'const OVERVIEW_STAT_IDS =', 'let overviewRun = 0;');
  assert.match(overviewHelpers, /renderStatSkeletonValue\(\)/, 'overview stat cards use stat value block skeleton');
  assert.match(overviewHelpers, /role', 'status'|role="status"/, 'overview stats announce status to screen readers');
  assert.match(overviewHelpers, /aria-live', 'polite'|aria-live="polite"/, 'overview stats announce politely');

  const overviewLoader = sliceBetween(script, 'async function loadOverviewData', '// 2. OMNICHANNEL INBOX LOADER');
  assert.match(overviewLoader, /setOverviewStatsLoading\(true/, 'overview loader activates stat skeletons before fetch');
  assert.match(overviewLoader, /clearOverviewStatSnapshots\(\)/, 'overview loader clears loading state after fetch');
  assert.match(overviewLoader, /restoreOverviewStatSnapshots\(\)/, 'overview loader restores prior stat values on failure');
});

test('loading translation keys used by skeletons exist in both English and Arabic', () => {
  for (const key of ['inbox_loading', 'feedback_loading']) {
    const enVal = translationKeyValue('en', key);
    const arVal = translationKeyValue('ar', key);
    assert.ok(enVal && enVal.trim().length > 0, `English key ${key} must exist and be non-empty`);
    assert.ok(arVal && arVal.trim().length > 0, `Arabic key ${key} must exist and be non-empty`);
    assert.notEqual(enVal, arVal, `Arabic key ${key} must be localized`);
  }
});

test('dashboard CSS defines skeleton shimmer using custom properties, sr-only, and reduced-motion disable', () => {
  const styleBlock = sliceBetween(html, '<style>', '</style>');
  assert.match(styleBlock, /\.sr-only\s*\{[\s\S]*?clip:\s*rect\(0,\s*0,\s*0,\s*0\)/, '.sr-only visually-hidden class exists');
  assert.match(styleBlock, /\.skeleton-block\s*\{[\s\S]*?var\(--glass/, 'skeleton colors reuse existing CSS custom properties');
  assert.match(styleBlock, /@keyframes\s+skeletonShimmer/, 'shimmer keyframes defined');
  assert.match(styleBlock, /\.skeleton-chat-row\s*\{[\s\S]*?padding:\s*16px;[\s\S]*?height:\s*77px;/, 'skeleton chat row matches real row height');
  assert.match(styleBlock, /\.stat-info p\s*\{[\s\S]*?min-height:\s*45px;/, 'stat card value preserves height across skeleton swap');
  assert.match(
    styleBlock,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.skeleton-block\s*\{[\s\S]*?animation:\s*none;/,
    'shimmer animation is disabled under prefers-reduced-motion: reduce'
  );
});
