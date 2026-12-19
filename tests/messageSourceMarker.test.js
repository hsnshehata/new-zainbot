'use strict';

// A voice note is transcribed before it is stored, so once saved there is no way
// to tell it from a typed message. The marker records how it arrived.
//
// The bar it has to clear: a message document written before this existed must
// stay valid, and nothing that does not know about the field may be affected.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const modelSource = fs.readFileSync(path.join(root, 'server', 'models', 'Conversation.js'), 'utf8');
const engineSource = fs.readFileSync(path.join(root, 'server', 'botEngine.js'), 'utf8');

test('the field is additive, nullable and optional', () => {
  assert.match(modelSource, /source: \{ type: String, default: null \}/);
  const decl = modelSource.match(/source: \{[^}]*\}/)[0];
  assert.doesNotMatch(decl, /required/, 'an existing message has no value for it');
  assert.doesNotMatch(decl, /enum/, 'a future source must not fail a save');
  assert.doesNotMatch(decl, /index/, 'no new index on production data');
});

test('an existing message document without the field still validates', () => {
  const Conversation = require('../server/models/Conversation');
  const doc = new Conversation({
    botId: '6b0ba143dfd356dfcdc65074',
    userId: 'legacy-user',
    channel: 'facebook',
    messages: [{ role: 'user', content: 'رسالة قديمة', messageId: 'old-1' }],
  });
  const err = doc.validateSync();
  assert.equal(err, undefined, 'a pre-existing message must not fail validation');
  assert.equal(doc.messages[0].source, null, 'and reads as unknown, not as text');
});

test('the engine records how an inbound message arrived', () => {
  assert.match(engineSource, /source: isVoice \? 'voice' : \(isImage \? 'image' : 'text'\)/);
});

test('nothing reads the field yet', () => {
  const serverDir = path.join(root, 'server');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js')) continue;
      if (full.endsWith(path.join('models', 'Conversation.js'))) continue;
      if (full.endsWith(path.join('botEngine.js'))) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (/messages?\.source\b|msg\.source\b|m\.source\b/.test(text)) offenders.push(path.relative(root, full));
    }
  };
  walk(serverDir);
  assert.deepEqual(offenders, [], 'a reader would make this a behaviour change, not a marker');
});
