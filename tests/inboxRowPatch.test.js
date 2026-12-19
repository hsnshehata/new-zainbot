'use strict';

// Point 26 — a single-row change patches that row instead of re-rendering the
// list. The assertions are about what the code does to the DOM: rows carry an
// identity, the patch writes the preview as text, and the full render is only
// the fallback.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workspace = path.resolve(__dirname, '..');
const script = fs.readFileSync(path.join(workspace, 'public', 'js', 'dashboard_new.js'), 'utf8')
  .replace(/\r\n/g, '\n');

function block(startMarker, endMarker) {
  const start = script.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = script.indexOf(endMarker, start + 1);
  assert.notEqual(end, -1, `missing ${endMarker}`);
  return script.slice(start, end);
}

test('every rendered row carries its conversation id', () => {
  const body = block('function renderChatList()', 'async function loadMoreConversations()');
  assert.match(body, /item\.dataset\.convId = String\(chat\._id\);/);
});

test('the patch updates the row in place and never rebuilds the list', () => {
  const body = block('function patchChatRow(chat)', 'function renderChatList()');
  assert.match(body, /const row = chatRowElement\(chat\._id\);/);
  assert.match(body, /row\.classList\.toggle\('active',/);
  assert.match(body, /preview\.textContent = lastMessagePreview\(chat\);/);
  assert.match(body, /badges\.innerHTML = draftBadgeHtml\(chat\) \+ categoryBadgeHtml\(chat\);/);
  assert.doesNotMatch(body, /renderChatList|innerHTML = ''/, 'the patch must not rebuild the list');
  assert.match(body, /return false;/, 'a missing row must tell the caller to fall back');
});

test('selecting a conversation patches two rows instead of re-rendering', () => {
  const body = block('async function selectChat(chat)', 'const t = translations[currentLanguage]');
  assert.match(body, /if \(!patchChatRow\(chat\)\) \{/);
  assert.match(body, /renderChatList\(\);/, 'the full render survives as the fallback');
  assert.match(body, /const previous = conversations\.find/);
  assert.match(body, /if \(previous\) patchChatRow\(previous\);/);
});

test('the drafts poll patches unchanged rows and only re-renders when order changes', () => {
  const body = block('async function refreshCopilotDrafts', 'function stopCopilotPolling()');
  assert.match(body, /const hadDraft = new Map/);
  assert.match(body, /if \(hadDraft\.get\(key\) !== Boolean\(d\)\) orderChanged = true;/);
  assert.match(body, /if \(orderChanged\) \{\s*renderChatList\(\);\s*\} else \{\s*conversations\.forEach\(\(chat\) => \{ patchChatRow\(chat\); \}\);/);
});

test('the render and the patch build a row from the same helpers', () => {
  const render = block('function renderChatList()', 'async function loadMoreConversations()');
  const patch = block('function patchChatRow(chat)', 'function renderChatList()');
  for (const helper of ['lastMessagePreview', 'draftBadgeHtml', 'categoryBadgeHtml']) {
    assert.match(render, new RegExp(`${helper}\\(`), `render must use ${helper}`);
    assert.match(patch, new RegExp(`${helper}\\(`), `patch must use ${helper}`);
  }
});

test('the preview is written as text, so a customer message can never become markup', () => {
  const patch = block('function patchChatRow(chat)', 'function renderChatList()');
  assert.match(patch, /preview\.textContent = /);
  assert.doesNotMatch(patch, /preview\.innerHTML = /);
});

test('lastMessagePreview reads the same two shapes the old render did', () => {
  const start = script.indexOf('function lastMessagePreview(chat)');
  const end = script.indexOf('\n  }\n', start) + 4;
  const source = script.slice(start, end);
  const fn = new Function(`${source}; return lastMessagePreview;`)();
  assert.equal(fn({ messages: [{ content: 'newest' }, { content: 'last' }] }), 'last');
  assert.equal(fn({ messages: [], lastMessage: { content: 'summary' } }), 'summary');
  assert.equal(fn({ lastMessage: { text: 'text field' } }), 'text field');
  assert.equal(fn({ lastMessage: { message: 'message field' } }), 'message field');
  assert.equal(fn({}), '');
  assert.equal(fn({ messages: [], lastMessage: null }), '');
});
