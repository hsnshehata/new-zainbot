'use strict';
// The merchant notice for an unreplyable comment is capped at one per 24h per bot and
// per reason. When the cap suppresses a second notice the merchant gets nothing, so the
// guard has to say so in the log: a silent suppression is indistinguishable from a
// notice that was never attempted. This runs the real fbCommentGuard with stubbed
// Notification and logger and checks both branches.
const assert = require('assert');
const Module = require('module');
const path = require('path');
const root = path.join(__dirname, '..', 'server');

const logs = [];
const logger = new Proxy({}, { get: () => (...a) => { logs.push(a); } });

let findOneResult = null;
let created = 0;
const Notification = {
  findOne: () => ({ select: () => ({ lean: async () => findOneResult }) }),
  create: async (doc) => { created += 1; return doc; },
};

const realLoad = Module._load;
Module._load = function (request, parent) {
  const rel = parent && parent.filename && request.startsWith('.') ? path.resolve(path.dirname(parent.filename), request) : request;
  if (/[\\/]logger$/.test(rel)) return logger;
  if (/[\\/]models[\\/]Notification$/.test(rel)) return Notification;
  return realLoad.apply(this, arguments);
};

const { recordUnreplyableComment } = require(path.join(root, 'services', 'fbCommentGuard'));

const bot = { _id: '689e79c2ab8c0ea5e0130580', name: 'Test Bot', userId: 'u1' };
const conversation = { messages: [], save: async () => undefined };
const CUSTOMER_TEXT = 'نص رسالة العميل';

(async () => {
  const earlier = new Date('2026-12-12T19:39:41.577Z');

  // 1) a notice inside the 24h window: nothing is created, and the suppression is logged
  findOneResult = { _id: 'n1', createdAt: earlier };
  const r1 = await recordUnreplyableComment({
    bot, conversation, content: CUSTOMER_TEXT, messageId: 'm1', commentId: 'c-2',
    reason: 'group_comment', now: () => new Date('2026-12-12T20:45:18.074Z'),
  });
  assert.strictEqual(r1.notified, false, 'suppressed call must report notified=false');
  assert.strictEqual(created, 0, 'no notification may be created inside the window');
  const line = logs.find((l) => l[0] === 'fb_comment_merchant_notice_suppressed');
  assert.ok(line, 'fb_comment_merchant_notice_suppressed was not logged');
  const meta = line[1];
  assert.strictEqual(meta.botId, '689e79c2ab8c0ea5e0130580');
  assert.strictEqual(meta.reason, 'group_comment');
  assert.strictEqual(meta.commentId, 'c-2');
  assert.strictEqual(new Date(meta.dedupedAgainst).toISOString(), earlier.toISOString(), 'must name the earlier notice it was deduped against');
  assert.strictEqual(meta.windowHours, 24);
  assert.ok(!JSON.stringify(meta).includes(CUSTOMER_TEXT), 'no customer text in the log');

  // 2) no recent notice: the notice is created and the existing line still fires
  findOneResult = null;
  const r2 = await recordUnreplyableComment({
    bot, conversation, content: CUSTOMER_TEXT, messageId: 'm2', commentId: 'c-3',
    reason: 'group_comment', now: () => new Date('2026-12-13T21:00:00.000Z'),
  });
  assert.strictEqual(r2.notified, true);
  assert.strictEqual(created, 1);
  assert.ok(logs.some((l) => l[0] === 'fb_comment_merchant_notified'), 'fb_comment_merchant_notified must still be logged');
  assert.strictEqual(logs.filter((l) => l[0] === 'fb_comment_merchant_notice_suppressed').length, 1, 'no suppression line when nothing was suppressed');

  console.log('fbCommentGuardDedupeLog ok');
})().catch((e) => { console.error(e); process.exit(1); });
