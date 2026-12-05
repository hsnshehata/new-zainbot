'use strict';
process.env.NODE_ENV = 'test';
process.env.CREDENTIAL_ENCRYPTION_KEY = `base64:${Buffer.alloc(32, 7).toString('base64')}`;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-that-is-at-least-32-bytes-long';
const test = require('node:test');
const assert = require('node:assert/strict');
const { enforceTruthfulOrderReply } = require('../server/botEngine');
const DEFAULT_LINE = 'لم يُسجل أي طلب من هذه المحادثة حتى الآن';

test('support reply with an install sentence keeps its text and gets no order default', () => {
  const reply = 'تم تثبيت التطبيق على التلفزيون لكن الربط لم يكتمل. لما بيظهر إن التلفزيون متصل، إيه اللي بيحصل لما بتحاول تربطه؟';
  const out = enforceTruthfulOrderReply(reply, null, null, {});
  assert.ok(!out.includes(DEFAULT_LINE));
  assert.ok(out.includes('تم تثبيت التطبيق'));
});

test('a real order claim with no saved order is still removed', () => {
  const out = enforceTruthfulOrderReply('تم تأكيد طلبك وهيوصل بكرة.', null, null, {});
  assert.ok(!out.includes('تم تأكيد طلبك'));
  assert.ok(out.includes(DEFAULT_LINE));
});

test('order default is not attached after a question we just asked', () => {
  const out = enforceTruthfulOrderReply('سجلنا بياناتك. تحب أي لون؟', null, null, {});
  assert.ok(!out.includes(DEFAULT_LINE));
});
