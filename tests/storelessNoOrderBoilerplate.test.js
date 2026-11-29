'use strict';
// A tenant bot without a store has no product orders: the order default
// sentence must not be appended to its support replies. Bots with a store
// keep the existing behavior.
const test = require('node:test');
const assert = require('node:assert/strict');
const { enforceTruthfulOrderReply } = require('../server/botEngine');

const BOILER = /لم يُسجل أي طلب/;
const REPLY = 'جرب تفتح التطبيق وتدخل الكود من جديد. تم إرسال الكود على الإيميل.';

test('storeless tenant: unverifiable order-status sentence is dropped, no order boilerplate added', () => {
  const out = enforceTruthfulOrderReply(REPLY, null, null, { storeless: true });
  assert.doesNotMatch(out, BOILER);
  assert.match(out, /جرب تفتح التطبيق/);
  assert.doesNotMatch(out, /تم إرسال الكود/);
});

test('storeless tenant: if every sentence is dropped a neutral line is used', () => {
  const out = enforceTruthfulOrderReply('تم تأكيد طلبك بنجاح.', null, null, { storeless: true });
  assert.doesNotMatch(out, BOILER);
  assert.ok(out.length > 5);
});

test('storeless tenant: ordinary reply is untouched', () => {
  const r = 'لما بيظهر إن التلفزيون متصل، إيه اللي بيحصل لما بتحاول تربطه؟';
  assert.equal(enforceTruthfulOrderReply(r, null, null, { storeless: true }), r);
});

test('store bots keep the existing behavior (boilerplate still appended)', () => {
  const out = enforceTruthfulOrderReply(REPLY, null, null, {});
  assert.match(out, BOILER);
});
