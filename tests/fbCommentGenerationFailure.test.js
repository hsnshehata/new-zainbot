'use strict';
// A failed AI generation is not an answer. botEngine returns a fixed apology string
// when the provider call fails, and the comment path used to publish that string under
// the merchant's post. On 22 Dec 2026 that happened twice (19:43:18Z and 21:33:40Z):
// the public thread got "حدث خطأ", and because the failure returns before the assistant
// message is pushed, the tenant transcript showed nothing at all.
//
// Real facebookController, fbCommentGuard and generationFailure source against stubbed
// models, axios and botEngine: a failed generation must not reach the Graph, the comment
// must be kept for the merchant with a notice, a normal reply must still go out, and a
// redelivered webhook must not answer the same comment twice.
const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const root = path.join(__dirname, '..', 'server');

const { GENERATION_FAILURE_REPLY, MISSING_FIELDS_FAILURE_REPLY, isGenerationFailureReply } = require(path.join(root, 'services', 'generationFailure'));

const logs = [];
const logger = new Proxy({}, { get: () => (...a) => { logs.push(a); } });

const PAGE_ID = '109226521476323';
const POST_PERMALINK = 'https://www.facebook.com/750083930735262/posts/1083115677432084';

let axiosImpl = async () => ({ data: { id: 'ok' } });
const posts = [];
const modelCalls = [];
const axiosStub = {
  get: async (...a) => axiosImpl('get', ...a),
  post: async (...a) => { posts.push(a); return axiosImpl('post', ...a); },
};

let botDoc;
let conversationDoc;
const notifications = [];

const Bot = { findOne: async () => botDoc };
const Conversation = { findOne: async () => conversationDoc, create: async (doc) => doc };
const Notification = {
  findOne: (query) => {
    const found = notifications.find((n) => n.user === query.user && n.title === query.title) || null;
    return { select: () => ({ lean: async () => found }) };
  },
  create: async (doc) => { notifications.push(doc); return doc; },
};

// What the stubbed botEngine returns for this run: a normal reply, or a failure string.
let modelReply = 'رد تجريبي';

const realLoad = Module._load;
Module._load = function (request, parent) {
  const rel = parent && parent.filename && request.startsWith('.') ? path.resolve(path.dirname(parent.filename), request) : request;
  if (request === 'axios') return axiosStub;
  if (/[\\/]logger$/.test(rel)) return logger;
  if (/[\\/]services[\\/]channelTokenCrypto$/.test(rel)) return { decryptChannelToken: (v) => v };
  if (/[\\/]models[\\/]Bot$/.test(rel)) return Bot;
  if (/[\\/]models[\\/]Conversation$/.test(rel)) return Conversation;
  if (/[\\/]models[\\/]Notification$/.test(rel)) return Notification;
  if (/[\\/]botEngine$/.test(rel)) return { processMessage: async (...a) => { modelCalls.push(a); return modelReply; }, processFeedback: async () => undefined };
  if (/[\\/]services[\\/]channelGuard$/.test(rel)) return { isBotAllowed: () => true };
  if (/[\\/]utils[\\/]reactionReply$/.test(rel)) return { buildReactionReply: () => null, persistSentReply: async () => undefined };
  return realLoad.apply(this, arguments);
};

function loadController() {
  const file = path.join(root, 'controllers', 'facebookController.js');
  const src = fs.readFileSync(file, 'utf8') + '\nmodule.exports.__t = { handleMessage };\n';
  const m = new Module(file, null);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(src, file);
  return m.exports.__t;
}

const { handleMessage } = loadController();

function webhookBody({ commentId = '1242309374822326', message = 'بكام الدبلة بالاسم' } = {}) {
  return {
    object: 'page',
    entry: [{
      id: PAGE_ID,
      changes: [{
        field: 'feed',
        value: {
          item: 'comment',
          verb: 'add',
          comment_id: commentId,
          post_id: `${PAGE_ID}_1241550798231517`,
          from: { id: '40547761481536815', name: 'عميل' },
          message,
          permalink_url: POST_PERMALINK,
        },
      }],
    }],
  };
}

function fakeRes() {
  const res = { _status: null, _body: null };
  res.status = (c) => { res._status = c; return { send: (b) => { res._body = b; } }; };
  res.sendStatus = (c) => { res._status = c; };
  return res;
}

function reset() {
  posts.length = 0;
  logs.length = 0;
  notifications.length = 0;
  modelCalls.length = 0;
  axiosImpl = async () => ({ data: { id: 'ok' } });
  modelReply = 'رد تجريبي';
  botDoc = {
    _id: 'bot1',
    userId: 'user1',
    name: 'المفتكس الذكي',
    facebookPageId: PAGE_ID,
    facebookApiKey: 'EAAtoken',
    isActive: true,
    commentsRepliesEnabled: true,
    commentReplyMode: 'ai',
  };
  conversationDoc = { botId: 'bot1', userId: 'facebook_comment_40547761481536815', channel: 'facebook', messages: [], save: async () => undefined };
}

(async () => {
  // 1. the failure strings are recognised, real answers are not
  assert.equal(isGenerationFailureReply(GENERATION_FAILURE_REPLY), true);
  assert.equal(isGenerationFailureReply(`  ${GENERATION_FAILURE_REPLY}  `), true);
  assert.equal(isGenerationFailureReply(MISSING_FIELDS_FAILURE_REPLY), true);
  assert.equal(isGenerationFailureReply('رد تجريبي'), false);
  assert.equal(isGenerationFailureReply(''), false);
  assert.equal(isGenerationFailureReply(null), false);
  assert.equal(isGenerationFailureReply(undefined), false);

  // 2. a failed generation is not published: no Graph write, comment kept, merchant told
  reset();
  modelReply = GENERATION_FAILURE_REPLY;
  let res = fakeRes();
  await handleMessage({ body: webhookBody({ commentId: '9001' }) }, res);
  assert.equal(posts.length, 0, 'a failed generation must not be posted as a public reply');
  assert.equal(res._status, 200, 'the webhook still answers 200 so Facebook does not redeliver');
  assert.ok(logs.some((l) => l[0] === 'fb_comment_generation_failed_not_posted'));
  assert.equal(conversationDoc.messages.length, 1, 'only the customer message is kept');
  assert.equal(conversationDoc.messages[0].role, 'user');
  assert.equal(conversationDoc.messages[0].messageId, 'comment_9001');
  assert.equal(notifications.length, 1, 'the merchant must hear about the comment');
  assert.ok(String(notifications[0].title).includes('مش قادر يجهّز'), String(notifications[0].title));

  // 3. the same failure twice: the comment is not duplicated and the notice is not repeated
  await handleMessage({ body: webhookBody({ commentId: '9001' }) }, fakeRes());
  assert.equal(posts.length, 0);
  assert.equal(conversationDoc.messages.length, 1);
  assert.equal(notifications.length, 1);

  // 4. only the exact failure string is treated as a failure: a real answer that happens
  // to quote the apology is still published, so the signal cannot swallow an answer.
  reset();
  modelReply = `معلش على اللبس، ${GENERATION_FAILURE_REPLY}`;
  let quoted = fakeRes();
  await handleMessage({ body: webhookBody({ commentId: '9004' }) }, quoted);
  assert.equal(posts.length, 1, 'a quoted apology inside a real answer must still be posted');
  assert.equal(notifications.length, 0);

  // 5. a normal answer still goes out, exactly once
  reset();
  res = fakeRes();
  await handleMessage({ body: webhookBody({ commentId: '9002' }) }, res);
  assert.equal(posts.length, 1, 'a real answer must still be posted');
  assert.ok(String(posts[0][0]).endsWith('/9002/comments'), String(posts[0][0]));
  assert.equal(notifications.length, 0);
  assert.equal(modelCalls.length, 1);

  // 6. a group notice does not swallow the generation notice (separate titles, separate buckets)
  reset();
  const { recordUnreplyableComment } = require(path.join(root, 'services', 'fbCommentGuard'));
  const bot = { _id: 'bot1', userId: 'user1', name: 'بوت' };
  const conv = { messages: [], save: async () => undefined };
  await recordUnreplyableComment({ bot, conversation: conv, content: 'سؤال', messageId: 'comment_a', reason: 'group_comment' });
  await recordUnreplyableComment({ bot, conversation: conv, content: 'سؤال', messageId: 'comment_b', reason: 'generation_failed' });
  assert.equal(notifications.length, 2, 'a generation failure is its own notice');
  assert.notEqual(notifications[0].title, notifications[1].title);
  await recordUnreplyableComment({ bot, conversation: conv, content: 'سؤال', messageId: 'comment_c', reason: 'generation_failed' });
  assert.equal(notifications.length, 2, 'and it is still deduped within 24h');

  console.log('fbCommentGenerationFailure: all assertions passed');
})().catch((err) => { console.error(err); process.exit(1); });
