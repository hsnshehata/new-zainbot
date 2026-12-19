'use strict';

// Point 21 — no external SDK blocks the customer chat page.
//
// The audit's line was "fingerprintjs2 is still loaded synchronously in the
// head". Reading the code, nothing in the app ever reads Fingerprint2 or a
// visitor id: the tag was the only reference in the repository. So the fix is
// not to defer a library the page needs, it is to stop loading a library the
// page never uses. This suite pins that: no synchronous third-party script on
// the customer page, and no resurrected fingerprint dependency.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workspace = path.resolve(__dirname, '..');
const chatHtml = fs.readFileSync(path.join(workspace, 'public', 'chat.html'), 'utf8');
const chatJs = fs.readFileSync(path.join(workspace, 'public', 'js', 'chat.js'), 'utf8');

function scriptTags(html) {
  return [...html.matchAll(/<script\b([^>]*)>/g)].map((match) => match[1]);
}

function attr(attrs, name) {
  const found = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
  return found ? found[1] : null;
}

test('the customer chat page loads no fingerprint SDK', () => {
  assert.doesNotMatch(chatHtml, /fingerprint/i, 'the dead fingerprint tag must be gone');
  assert.doesNotMatch(chatJs, /Fingerprint2|fingerprintjs/i);
});

test('no external script blocks first paint on the customer chat page', () => {
  const external = scriptTags(chatHtml)
    .filter((attrs) => {
      const src = attr(attrs, 'src');
      return src && /^https?:\/\//i.test(src);
    });

  for (const attrs of external) {
    const src = attr(attrs, 'src');
    const deferred = /\b(defer|async)\b/i.test(attrs);
    assert.ok(deferred, `external script ${src} must be deferred or async, not blocking`);
  }
});

test('the chat page still loads what it needs, in order', () => {
  assert.match(chatHtml, /\/css\/chat\.css\?v=/);
  const utilsAt = chatHtml.indexOf('/js/utils.js?v=');
  const chatAt = chatHtml.indexOf('/js/chat.js?v=');
  assert.notEqual(utilsAt, -1, 'utils.js is still loaded');
  assert.notEqual(chatAt, -1, 'chat.js is still loaded');
  assert.ok(utilsAt < chatAt, 'utils.js must load before chat.js');
});

test('nothing in the served bundle reaches for a fingerprint', () => {
  const scripts = fs.readdirSync(path.join(workspace, 'public', 'js'))
    .filter((name) => name.endsWith('.js'));
  for (const name of scripts) {
    const source = fs.readFileSync(path.join(workspace, 'public', 'js', name), 'utf8');
    assert.doesNotMatch(
      source, /Fingerprint2|fingerprintjs2/i,
      `${name} must not depend on the removed fingerprint SDK`
    );
  }
});
