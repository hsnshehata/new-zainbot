'use strict';
// Group comments: the page cannot answer them, Facebook answers 403 with Graph code 200,
// and before this guard the handler crashed, so Facebook redelivered the event and the
// bot repeated the same failing write four to six times.
// Real facebookController and fbCommentGuard source, run against stubbed models, axios
// and logger: a group comment must not reach the Graph at all, a permission refusal must
// leave the webhook answering 200, and a real error must still surface.
const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const root = path.join(__dirname, '..', 'server');

const logs = [];
const logger = new Proxy({}, { get: () => (...a) => { logs.push(a); } });

const PAGE_ID = '109226521476323';
const GROUP_PERMALINK = 'https://www.facebook.com/groups/334777528908853/permalink/1241550798231517/';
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

const realLoad = Module._load;
Module._load = function (request, parent) {
  const rel = parent && parent.filename && request.startsWith('.') ? path.resolve(path.dirname(parent.filename), request) : request;
  if (request === 'axios') return axiosStub;
  if (/[\\/]logger$/.test(rel)) return logger;
  if (/[\\/]services[\\/]channelTokenCrypto$/.test(rel)) return { decryptChannelToken: (v) => v };
  if (/[\\/]models[\\/]Bot$/.test(rel)) return Bot;
  if (/[\\/]models[\\/]Conversation$/.test(rel)) return Conversation;
  if (/[\\/]models[\\/]Notification$/.test(rel)) return Notification;
  if (/[\\/]botEngine$/.test(rel)) return { processMessage: async (...a) => { modelCalls.push(a); return 'رد تجريبي'; }, processFeedback: async () => undefined };
  if (/[\\/]services[\\/]channelGuard$/.test(rel)) return { isBotAllowed: () => true };
  if (/[\\/]utils[\\/]reactionReply$/.test(rel)) return { buildReactionReply: () => null, persistSentReply: async () => undefined };
  if (/[\\/]services[\\/]metaSendErrors$/.test(rel)) return realLoad.apply(this, arguments);
  if (/[\\/]services[\\/]fbCommentGuard$/.test(rel)) return realLoad.apply(this, arguments);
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
const { isGroupComment, isPermissionRefusal, recordUnreplyableComment } = require(path.join(root, 'services', 'fbCommentGuard'));
const { describeGraphFailure } = require(path.join(root, 'services', 'metaSendErrors'));

function fakeRes() {
  const res = { _status: null, _body: null };
  res.status = (c) => { res._status = c; return { send: (b) => { res._body = b; } }; };
  res.sendStatus = (c) => { res._status = c; };
  return res;
}

function webhookBody({ permalink, commentId = '1242309374822326', message = 'بكام الدبلة بالاسم' }) {
  const value = {
    item: 'comment',
    verb: 'add',
    comment_id: commentId,
    post_id: `${PAGE_ID}_1241550798231517`,
    from: { id: '40547761481536815', name: 'عميل' },
  };
  if (message !== null) value.message = message;
  if (permalink) value.permalink_url = permalink;
  return { object: 'page', entry: [{ id: PAGE_ID, changes: [{ field: 'feed', value }] }] };
}

function reset() {
  posts.length = 0;
  logs.length = 0;
  notifications.length = 0;
  modelCalls.length = 0;
  axiosImpl = async () => ({ data: { id: 'ok' } });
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
  // 1. detection
  assert.equal(isGroupComment({ permalink_url: GROUP_PERMALINK }), true);
  assert.equal(isGroupComment({ permalink_url: POST_PERMALINK }), false);
  assert.equal(isGroupComment({}), false);
  assert.equal(isGroupComment(null), false);

  // 2. labels keep two permission failures apart
  assert.equal(describeGraphFailure({ response: { status: 403, data: { error: { code: 200 } } } }).graphLabel, 'permission_denied');
  assert.equal(describeGraphFailure({ response: { status: 403, data: { error: { code: 200, error_subcode: 2534014 } } } }).graphLabel, 'permission_denied_sub2534014');
  assert.equal(describeGraphFailure({ response: { status: 400, data: { error: { code: 10 } } } }).graphLabel, 'missing_permission');
  assert.equal(describeGraphFailure({ response: { status: 500, data: { error: { code: 2 } } } }).graphLabel, 'graph_2');

  // 3. a group comment never reaches the Graph, the customer's message is kept, the merchant is told
  reset();
  let res = fakeRes();
  await handleMessage({ body: webhookBody({ permalink: GROUP_PERMALINK }) }, res);
  assert.equal(posts.length, 0, 'no reply write may be attempted for a group comment');
  assert.equal(res._status, 200);
  assert.ok(logs.some((l) => l[0] === 'fb_comment_group_skipped'));
  assert.equal(notifications.length, 1);
  assert.ok(/جروبات/.test(notifications[0].title));
  assert.equal(conversationDoc.messages.length, 1);
  assert.equal(conversationDoc.messages[0].role, 'user');
  assert.equal(conversationDoc.messages[0].messageId, 'comment_1242309374822326');

  // 4. the same comment delivered again does not add a second message or notice
  await handleMessage({ body: webhookBody({ permalink: GROUP_PERMALINK }) }, fakeRes());
  assert.equal(conversationDoc.messages.length, 1);
  assert.equal(notifications.length, 1);

  // 5. a page comment still gets its reply
  reset();
  res = fakeRes();
  await handleMessage({ body: webhookBody({ permalink: POST_PERMALINK }) }, res);
  assert.equal(posts.length, 1);
  assert.ok(String(posts[0][0]).endsWith('/1242309374822326/comments'), String(posts[0][0]));
  assert.equal(res._status, 200);
  assert.equal(notifications.length, 0);

  // 6. no permalink, Facebook refuses the write: webhook still answers 200, merchant told, no crash
  reset();
  axiosImpl = async () => { const e = new Error('Request failed with status code 403'); e.response = { status: 403, data: { error: { code: 200, message: 'leak-me-token' } } }; throw e; };
  res = fakeRes();
  await handleMessage({ body: webhookBody({ permalink: null }) }, res);
  assert.equal(res._status, 200, 'a refusal must not become a 500, or Facebook redelivers and the bot retries');
  assert.ok(logs.some((l) => l[0] === 'fb_comment_reply_refused'));
  assert.equal(notifications.length, 1);
  assert.ok(!JSON.stringify(logs).includes('leak-me-token'), 'provider text must never reach the log');

  // 7. a real failure still surfaces
  reset();
  axiosImpl = async () => { const e = new Error('boom'); e.response = { status: 500, data: { error: { code: 2 } } }; throw e; };
  res = fakeRes();
  await handleMessage({ body: webhookBody({ permalink: POST_PERMALINK }) }, res);
  assert.equal(res._status, 500);

  // 8. service direct: one notice per 24h per reason, message kept once
  reset();
  const bot = { _id: 'bot1', userId: 'user1', name: 'بوت' };
  const conv = { messages: [], save: async () => undefined };
  await recordUnreplyableComment({ bot, conversation: conv, content: 'سؤال', messageId: 'comment_1', reason: 'group_comment' });
  await recordUnreplyableComment({ bot, conversation: conv, content: 'سؤال', messageId: 'comment_1', reason: 'group_comment' });
  assert.equal(conv.messages.length, 1);
  assert.equal(notifications.length, 1);

  // 9. a comment with no text is kept as a placeholder, not dropped
  reset();
  const mediaConv = { messages: [], save: async () => undefined };
  await recordUnreplyableComment({ bot, conversation: mediaConv, content: '', messageId: 'comment_media', reason: 'group_comment' });
  await recordUnreplyableComment({ bot, conversation: mediaConv, content: '   ', messageId: 'comment_blank', reason: 'group_comment' });
  assert.deepEqual(mediaConv.messages.map((m) => m.content), ['[وسائط]', '[وسائط]']);
  assert.equal(notifications.length, 1, 'the placeholder must not change the one-notice-per-24h rule');

  // 10. a comment with no text: recorded, merchant told, no public reply, no model call
  reset();
  res = fakeRes();
  await handleMessage({ body: webhookBody({ permalink: POST_PERMALINK, commentId: '777', message: null }) }, res);
  assert.equal(res._status, 200);
  assert.equal(posts.length, 0, 'an empty comment must not get a public reply');
  assert.equal(modelCalls.length, 0, 'the model must not be asked to answer an empty string');
  assert.deepEqual(conversationDoc.messages.map((m) => m.content), ['[وسائط]']);
  assert.equal(notifications.length, 1, 'the merchant still needs to see it');
  assert.ok(String(notifications[0].title).includes('من غير نص'), String(notifications[0].title));
  assert.ok(logs.some((l) => l[0] === 'fb_comment_no_text_recorded'));

  // 11. a comment with no comment id is still unusable and skipped
  reset();
  res = fakeRes();
  await handleMessage({ body: webhookBody({ permalink: POST_PERMALINK, commentId: null }) }, res);
  assert.equal(res._status, 200);
  assert.equal(posts.length, 0);
  assert.equal(conversationDoc.messages.length, 0);

  console.log('fbCommentGroupSkip: all assertions passed');
})().catch((err) => { console.error(err); process.exit(1); });
