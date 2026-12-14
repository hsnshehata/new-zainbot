'use strict';

// The unmatched-page log line (fb_bot_not_found) has to say what kind of event arrived: a
// customer message into silence and a post change are very different problems. These tests pin
// the classification and the promise that no message text or user identifier survives it.

const test = require('node:test');
const assert = require('node:assert/strict');

const { classifyWebhookEntry } = require('../server/services/webhookEventClassifier');

const SENDER_ID = '7451234567890123';
const COMMENT_ID = '122102955789565510_1887470292443643';

test('a customer message is classified as a message', () => {
  const out = classifyWebhookEntry({
    id: '411581755600976',
    time: 1797000000000,
    messaging: [{
      sender: { id: SENDER_ID },
      recipient: { id: '411581755600976' },
      timestamp: 1797000000000,
      message: { mid: 'm_abc', text: 'لو سمحت السعر كام؟' },
    }],
  });

  assert.deepEqual(out.fields, ['messaging']);
  assert.deepEqual(out.kinds, ['message']);
  assert.equal(out.messagingCount, 1);
  assert.equal(out.changeCount, 0);
});

test('echoes and attachments are told apart from a plain message', () => {
  const echo = classifyWebhookEntry({ messaging: [{ message: { is_echo: true, text: 'hi' } }] });
  assert.deepEqual(echo.kinds, ['message_echo']);

  const attachment = classifyWebhookEntry({ messaging: [{ message: { attachments: [{ type: 'image' }] } }] });
  assert.deepEqual(attachment.kinds, ['message_attachment']);
});

test('postbacks, reactions, reads and deliveries get their own kind', () => {
  const out = classifyWebhookEntry({
    messaging: [
      { postback: { payload: 'GET_STARTED' } },
      { reaction: { action: 'react', reaction: 'like' } },
      { read: { watermark: 1 } },
      { delivery: { mids: ['m_1'] } },
    ],
  });
  assert.deepEqual(out.kinds, ['postback', 'reaction', 'read', 'delivery']);
  assert.equal(out.messagingCount, 4);
});

test('a feed comment change reports the field, the item and the verb', () => {
  const out = classifyWebhookEntry({
    id: '411581755600976',
    changes: [{
      field: 'feed',
      value: {
        item: 'comment',
        verb: 'add',
        message: 'لو سمحت السعر كام؟',
        comment_id: COMMENT_ID,
        post_id: '411581755600976_122102955789565510',
        from: { id: SENDER_ID, name: 'Someone' },
        permalink_url: 'https://www.facebook.com/reel/1170378012023576/',
      },
    }],
  });

  assert.deepEqual(out.fields, ['feed']);
  assert.deepEqual(out.kinds, ['feed:comment']);
  assert.equal(out.changeCount, 1);
  assert.equal(out.changes[0].field, 'feed');
  assert.equal(out.changes[0].item, 'comment');
  assert.equal(out.changes[0].verb, 'add');
  assert.equal(out.changes[0].hasMessage, true);
});

test('no message text, user id, comment id or permalink survives classification', () => {
  const out = classifyWebhookEntry({
    id: '411581755600976',
    messaging: [{
      sender: { id: SENDER_ID },
      recipient: { id: '411581755600976' },
      message: { mid: 'm_abc', text: 'رقمي 01000000000' },
    }],
    changes: [{
      field: 'feed',
      value: {
        item: 'comment',
        message: 'رقمي 01000000000',
        comment_id: COMMENT_ID,
        from: { id: SENDER_ID, name: 'Someone' },
        permalink_url: 'https://www.facebook.com/reel/1170378012023576/',
      },
    }],
  });

  const serialized = JSON.stringify(out);
  assert.ok(!serialized.includes(SENDER_ID), 'sender id must not survive');
  assert.ok(!serialized.includes(COMMENT_ID), 'comment id must not survive');
  assert.ok(!serialized.includes('01000000000'), 'message text must not survive');
  assert.ok(!serialized.includes('facebook.com'), 'permalink must not survive');
  assert.ok(!serialized.includes('Someone'), 'profile name must not survive');
});

test('an entry with nothing recognisable still classifies instead of throwing', () => {
  assert.deepEqual(classifyWebhookEntry({}), { fields: [], kinds: [], messagingCount: 0, changeCount: 0, changes: [] });
  assert.deepEqual(classifyWebhookEntry(null).kinds, []);
  assert.deepEqual(classifyWebhookEntry({ changes: [{ value: null }] }).kinds, ['unknown']);
});
