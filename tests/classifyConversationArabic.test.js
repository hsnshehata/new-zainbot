'use strict';
// The classifier matched "اشتري" but not "أشتري", so the phrase a customer actually writes
// fell through to the general category. These are the strings that failed, kept as a guard.

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyConversationMessage, normalizeArabicText } = require('../server/botEngine');

const BUY = 'مهتم بشدة 🔥';
const GENERAL = 'استفسار عام 💬';

test('buy intent is found however the customer writes the hamza', () => {
  for (const phrase of ['أنا عايز أشتري', 'عايز اشتري', 'how can I buy', 'interested to buy']) {
    assert.equal(classifyConversationMessage(phrase).category, BUY, phrase);
  }
});

test('the other hamza spellings of the same verb also match', () => {
  for (const phrase of ['أشتري إزاي', 'اشتري ازاي', 'عاوز أشتري', 'أريد الشراء', 'اريد الشراء']) {
    assert.equal(classifyConversationMessage(phrase).category, BUY, phrase);
  }
});

test('normalisation folds the hamza forms without touching the meaning', () => {
  assert.equal(normalizeArabicText('أشتري'), 'اشتري');
  assert.equal(normalizeArabicText('إلغاء'), 'الغاء');
  assert.equal(normalizeArabicText('أسعار'), 'اسعار');
  assert.equal(normalizeArabicText('شكوى'), 'شكوي');
  assert.equal(normalizeArabicText('خدمة'), 'خدمه');
  assert.equal(normalizeArabicText(null), '');
});

test('the categories that already worked still work', () => {
  assert.equal(classifyConversationMessage('عايز أحجز موعد').category, 'طلب حجز 📅');
  assert.equal(classifyConversationMessage('بكام السعر؟').category, 'طلب أسعار 💰');
  assert.equal(classifyConversationMessage('أسعار إيه').category, 'طلب أسعار 💰');
  assert.equal(classifyConversationMessage('عندي مشكلة').category, 'شكوى عاجلة ⚠️');
  assert.equal(classifyConversationMessage('عايز إلغاء').category, 'طلب إلغاء 🔄');
});

test('a plain greeting stays general, and so does an empty message', () => {
  assert.equal(classifyConversationMessage('السلام عليكم').category, GENERAL);
  assert.equal(classifyConversationMessage('').category, GENERAL);
  assert.equal(classifyConversationMessage(null).category, GENERAL);
});

test('booking still wins over buy intent when a message says both', () => {
  assert.equal(classifyConversationMessage('عايز أشتري وأحجز موعد').category, 'طلب حجز 📅');
});
