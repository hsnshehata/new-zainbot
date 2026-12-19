'use strict';

// The public chat link: a gone page says so, a paused agent keeps its page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { classifyChatPage, CHAT_PAGE_GONE, CHAT_PAGE_GONE_MESSAGE } = require('../server/lib/chatPageState.js');

const page = (bot) => ({ _id: 'page1', linkId: 'abc', title: 't', botId: bot });

test('a link that never existed is gone', () => {
  assert.deepEqual(classifyChatPage(null), { state: 'gone', status: 404 });
});

test('a page whose bot was deleted is gone', () => {
  assert.deepEqual(classifyChatPage(page(null)), { state: 'gone', status: 410 });
});

test('a page whose bot was archived is gone', () => {
  const verdict = classifyChatPage(page({ _id: 'b1', isActive: true, archivedAt: new Date('2026-12-01') }));
  assert.equal(verdict.state, 'gone');
  assert.equal(verdict.status, 410);
});

test('a paused bot keeps its page and is reported as paused', () => {
  const verdict = classifyChatPage(page({ _id: 'b1', isActive: false, archivedAt: null }));
  assert.equal(verdict.state, 'ok');
  assert.equal(verdict.status, 200);
  assert.equal(verdict.agentPaused, true, 'a paused agent must never become an error page');
});

test('an active bot is a live page and is not paused', () => {
  const verdict = classifyChatPage(page({ _id: 'b1', isActive: true, archivedAt: null }));
  assert.equal(verdict.state, 'ok');
  assert.equal(verdict.agentPaused, false);
});

test('a bot with no isActive flag is treated as active', () => {
  assert.equal(classifyChatPage(page({ _id: 'b1' })).agentPaused, false);
});

test('the gone answer carries one stable code and one message', () => {
  assert.equal(CHAT_PAGE_GONE, 'chat_page_gone');
  assert.equal(CHAT_PAGE_GONE_MESSAGE, 'هذه الصفحة لم تعد متاحة');
});

// Wiring: the server must use the classifier and the client must honour it.
const root = path.join(__dirname, '..');
const controller = fs.readFileSync(path.join(root, 'server', 'controllers', 'chatPageController.js'), 'utf8');
const chatJs = fs.readFileSync(path.join(root, 'public', 'js', 'chat.js'), 'utf8');
const utilsJs = fs.readFileSync(path.join(root, 'public', 'js', 'utils.js'), 'utf8');

test('the controller asks the classifier instead of deciding inline', () => {
  assert.match(controller, /const verdict = classifyChatPage\(chatPage\)/);
  assert.match(controller, /agentPaused: verdict\.agentPaused/);
  assert.match(controller, /code: CHAT_PAGE_GONE/);
});

test('the client shows the gone message and hides the composer', () => {
  assert.match(chatJs, /err\.status === 404 \|\| err\.status === 410 \|\| err\.code === 'chat_page_gone'/);
  assert.match(chatJs, /function renderChatPageGone\(\)/);
  assert.match(chatJs, /هذه الصفحة لم تعد متاحة/);
  assert.match(chatJs, /input\.disabled = true/);
});

test('a paused agent shows a notice rather than an error', () => {
  assert.match(chatJs, /if \(settings\.agentPaused\) renderAgentUnavailable\(\)/);
  assert.match(chatJs, /الوكيل غير متاح حاليًا/);
  assert.doesNotMatch(chatJs, /agentPaused[\s\S]{0,200}تعذر تحميل الصفحة/, 'a paused agent must not be reported as a load failure');
});

test('the client can tell a gone page from a blip', () => {
  assert.match(utilsJs, /if \(errData\.code\) error\.code = errData\.code;/);
});
