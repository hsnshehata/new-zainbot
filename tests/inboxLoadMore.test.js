'use strict';

// Point 5, client half: the feed asks for a page, and "load more" appends the
// next one without duplicating a row.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workspace = path.resolve(__dirname, '..');
const script = fs.readFileSync(path.join(workspace, 'public', 'js', 'dashboard_new.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const translations = fs.readFileSync(
  path.join(workspace, 'public', 'js', 'dashboard-translations.js'), 'utf8');

function block(startMarker, endMarker) {
  const start = script.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = script.indexOf(endMarker, start + 1);
  assert.notEqual(end, -1, `missing ${endMarker}`);
  return script.slice(start, end);
}

test('the first inbox request asks for one page and keeps its cursor', () => {
  const body = block('async function loadInboxData()', 'function renderChatList()');
  assert.match(body, /\/api\/messages\/conversations\?botId=\$\{currentBot\._id\}&limit=\$\{INBOX_PAGE_SIZE\}/);
  assert.match(body, /inboxCursor = res\.nextCursor \|\| null;/);
  assert.match(body, /inboxHasMore = Boolean\(res\.hasMore\) && Boolean\(inboxCursor\);/);
  assert.match(script, /const INBOX_PAGE_SIZE = 30;/);
});

test('load more sends the cursor and appends without duplicating a row', () => {
  const body = block('async function loadMoreConversations()', 'function renderChatMessages(');
  assert.match(body, /&limit=\$\{INBOX_PAGE_SIZE\}&cursor=\$\{encodeURIComponent\(inboxCursor\)\}/);
  assert.match(body, /const known = new Set\(conversations\.map\(\(c\) => String\(c\._id\)\)\);/);
  assert.match(body, /const fresh = res\.data\.filter\(\(c\) => !known\.has\(String\(c\._id\)\)\);/);
  assert.match(body, /conversations = conversations\.concat\(fresh\);/);
  assert.match(body, /inboxCursor = res\.nextCursor \|\| null;/);
});

test('load more is guarded against a second click and a stale bot', () => {
  const body = block('async function loadMoreConversations()', 'function renderChatMessages(');
  assert.match(body, /if \(inboxLoadingMore \|\| !inboxHasMore \|\| !inboxCursor \|\| !currentBot\) return;/);
  assert.match(body, /if \(run !== inboxRun \|\| String\(currentBot\?\._id\) !== botId\) return;/);
  assert.match(body, /inboxLoadingMore = false;/);
});

test('the control only renders when another page exists, and says so in both languages', () => {
  const body = block('function renderChatList()', 'async function loadMoreConversations()');
  assert.match(body, /if \(inboxHasMore\) \{/);
  assert.match(body, /more\.id = 'inboxLoadMoreBtn';/);
  assert.match(body, /more\.disabled = inboxLoadingMore;/);
  assert.match(translations, /inbox_load_more: 'Load more conversations'/);
  assert.match(translations, /inbox_load_more: 'تحميل محادثات أكتر'/);
});

test('switching bot or losing the bot clears the paging state', () => {
  const noBot = block('function resetInboxForNoBot()', 'async function loadInboxData()');
  assert.match(noBot, /inboxCursor = null;/);
  assert.match(noBot, /inboxHasMore = false;/);
  assert.match(noBot, /inboxLoadingMore = false;/);
  const empty = block('} else if (res && res.success) {', '} else {');
  assert.match(empty, /inboxCursor = null;/);
});
