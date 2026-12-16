'use strict';
// A WhatsApp message with no text (a photo, voice note, video, document, sticker or
// location pin) used to reach the conversation and the model as an empty string, so the
// thread showed a blank bubble. The sessions now store a short label instead. Pure
// function: no DB, no client, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { whatsappMessageText } = require('../server/utils/whatsappMessageText');

test('a text message keeps its own text, caption included', () => {
  assert.equal(whatsappMessageText({ type: 'chat', body: 'بكام الدبلة؟' }), 'بكام الدبلة؟');
  assert.equal(whatsappMessageText({ type: 'image', body: 'شوف دي' }), 'شوف دي');
});

test('a media message with no text gets a label for what arrived', () => {
  const cases = [
    ['image', '[صورة]'],
    ['audio', '[رسالة صوتية]'],
    ['ptt', '[رسالة صوتية]'],
    ['video', '[فيديو]'],
    ['document', '[ملف]'],
    ['sticker', '[ملصق]'],
    ['location', '[موقع]'],
  ];
  for (const [type, label] of cases) {
    assert.equal(whatsappMessageText({ type, body: '' }), label, type);
    assert.equal(whatsappMessageText({ type }), label, `${type} with no body field`);
  }
});

test('an unknown type with no text stays empty instead of inventing a label', () => {
  assert.equal(whatsappMessageText({ type: 'vcard', body: '' }), '');
  assert.equal(whatsappMessageText({ type: 'unknown' }), '');
  assert.equal(whatsappMessageText({}), '');
  assert.equal(whatsappMessageText(null), '');
  assert.equal(whatsappMessageText(undefined), '');
});
