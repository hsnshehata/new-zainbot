'use strict';
// Sentence splitting for the no-outcome safe routing must not cut an email
// or domain at its dot (thread 1d0a2e left "com قبل التحويل.").
const test = require('node:test');
const assert = require('node:assert/strict');
const { enforceTruthfulOrderReply } = require('../server/botEngine');

test('reply with an email address is returned untouched', () => {
  const r = 'ابعت على support@morph-tv.com قبل التحويل.';
  assert.equal(enforceTruthfulOrderReply(r, null, null, { storeless: true }), r);
});

test('domain and decimal numbers stay inside their sentence when another sentence is dropped', () => {
  const out = enforceTruthfulOrderReply('تم تأكيد طلبك.\nافتح morph-tv.com/plus.html وسعر 1.5 دولار.', null, null, { storeless: true });
  assert.match(out, /morph-tv\.com\/plus\.html وسعر 1\.5 دولار/);
  assert.doesNotMatch(out, /تم تأكيد/);
});

test('a dropped sentence containing a domain is dropped whole, no orphan fragment', () => {
  const out = enforceTruthfulOrderReply('أهلا بيك.\nتم إرسال الكود على support@morph-tv.com قبل التحويل.', null, null, { storeless: true });
  assert.doesNotMatch(out, /^com\b|\ncom\b/);
  assert.match(out, /أهلا بيك/);
});

test('normal sentence splitting still works', () => {
  const out = enforceTruthfulOrderReply('أهلا. تم تأكيد طلبك. شكرا.', null, null, { storeless: true });
  assert.match(out, /أهلا/); assert.match(out, /شكرا/); assert.doesNotMatch(out, /تم تأكيد/);
});
