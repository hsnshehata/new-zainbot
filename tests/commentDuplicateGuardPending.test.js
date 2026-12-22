'use strict';
// PENDING - these two cases fail today on purpose. They are the reason the duplicate
// guard is NOT in the shipping PR: a read of conversation.messages before the AI call
// cannot promise "answered once", and a stored assistant reply is not proof that the
// public comment was published.
//
// Case A: two deliveries of the same comment processed at the same time both read the
// conversation before either saves, so both generate and both post.
// Case B: the assistant reply is saved, the Facebook post then fails, and a redelivery
// is skipped - so the customer never gets an answer at all.
//
// Fixing these needs a real claim (an atomic per-comment record) plus a publication
// state, which is a schema change and its own decision.
const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const root = path.join(__dirname, '..', 'server');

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
let conversationSnapshot;
const notifications = [];

const Bot = { findOne: async () => botDoc };
// Every delivery loads its own copy, the way two webhook deliveries do in production.
const Conversation = {
  findOne: async () => {
    const copy = {
      botId: 'bot1',
      userId: 'facebook_comment_40547761481536815',
      channel: 'facebook',
      messages: conversationSnapshot.messages.map((m) => ({ ...m })),
      save: async () => { conversationSnapshot.messages = copy.messages; },
    };
    return copy;
  },
  create: async (doc) => doc,
};
const Notification = {
  findOne: (query) => {
    const found = notifications.find((n) => n.user === query.user && n.title === query.title) || null;
    return { select: () => ({ lean: async () => found }) };
  },
  create: async (doc) => { notifications.push(doc); return doc; },
};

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
  const res = { _status: null };
  res.status = (c) => { res._status = c; return { send: () => {} }; };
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
  conversationSnapshot = { messages: [] };
}

(async () => {
  const failures = [];

  // A. two concurrent deliveries of the same comment
  reset();
  await Promise.all([
    handleMessage({ body: webhookBody({ commentId: '9100' }) }, fakeRes()),
    handleMessage({ body: webhookBody({ commentId: '9100' }) }, fakeRes()),
  ]);
  if (posts.length !== 1) {
    failures.push(`A: two concurrent deliveries produced ${posts.length} public replies (want 1)`);
  }

  // B. the assistant reply was stored, the public post never landed, the delivery repeats
  reset();
  conversationSnapshot.messages.push({ role: 'assistant', content: 'رد سابق', messageId: 'response_comment_9200', timestamp: new Date() });
  await handleMessage({ body: webhookBody({ commentId: '9200' }) }, fakeRes());
  if (posts.length !== 1) {
    failures.push(`B: a stored reply with no published comment produced ${posts.length} public replies (want 1 retry)`);
  }

  if (failures.length) {
    console.error('commentDuplicateGuardPending: expected failures, the guard is not ready:');
    failures.forEach((f) => console.error('  - ' + f));
    process.exit(1);
  }
  console.log('commentDuplicateGuardPending: the guard now holds both cases');
})().catch((err) => { console.error(err); process.exit(1); });
