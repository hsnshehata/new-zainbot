// tests/reactionReply.test.js
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildReactionReply, persistSentReply } = require('../server/utils/reactionReply');

describe('reaction replies', () => {
  test('never leaks the raw reaction name, including "other"', () => {
    for (const name of ['other', 'love', 'like', 'haha', 'wow', 'whatever']) {
      const text = buildReactionReply({ reaction: name, action: 'react' });
      assert.ok(text, name);
      assert.ok(!/\(|\)|other|love|like|haha|wow|whatever/i.test(text), `${name}: ${text}`);
    }
    assert.equal(buildReactionReply({ reaction: 'other' }), 'شكرًا على تفاعلك!');
    assert.equal(buildReactionReply({ reaction: 'love' }), 'شكرًا على تفاعلك ❤️');
  });

  test('no reply for removed, unhappy or malformed reactions', () => {
    assert.equal(buildReactionReply({ reaction: 'love', action: 'unreact' }), null);
    assert.equal(buildReactionReply({ reaction: 'angry' }), null);
    assert.equal(buildReactionReply({ reaction: 'sad' }), null);
    assert.equal(buildReactionReply(null), null);
  });

  test('persistSentReply stores an assistant message and saves', async () => {
    let saved = 0;
    const conversation = { messages: [], save: async () => { saved += 1; } };
    assert.equal(await persistSentReply(conversation, 'شكرًا على تفاعلك!'), true);
    assert.equal(saved, 1);
    assert.equal(conversation.messages[0].role, 'assistant');
    assert.equal(conversation.messages[0].content, 'شكرًا على تفاعلك!');
    assert.match(conversation.messages[0].messageId, /^reaction_/);
    assert.equal(await persistSentReply(conversation, ''), false);
  });

  test('facebook and instagram controllers use the helper, not the raw name', () => {
    for (const f of ['facebookController.js', 'instagramController.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'controllers', f), 'utf8');
      assert.ok(src.includes('buildReactionReply('), f);
      assert.ok(src.includes('persistSentReply('), f);
      assert.ok(!/شكرًا على تفاعلك \(\$\{/.test(src), f);
    }
  });
});
