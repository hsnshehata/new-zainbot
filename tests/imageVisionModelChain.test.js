'use strict';
// Full processMessage turns with stubbed models, services, controllers and AI.
// Regression for the booking-truth review blockers: bookingResult must be in
// scope for the note injection and the final guard on EVERY turn.
const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const root = path.join(__dirname, '..', 'server');
const logs = [];
const logger = new Proxy({}, { get: () => (...a) => { logs.push(a); } });

const BOOKING = { _id: 'bk1', status: 'pending', serviceType: 'General Appointment', bookingDate: new Date('2026-12-01T15:00:00Z') };
let bookingControllerResult = null;
let bookingControllerThrows = false;
let aiReplyText = 'أهلاً بيك.';
let aiBookingJson = { isBooking: false };
let lastSys = '';
const visionCalls = [];
let visionBehavior = {};

const mkConvo = () => ({
  _id: 'c1', messages: [], labels: [], isHumanHandling: false, mutedUntil: null,
  category: null, save: async function () { return this; },
});
let convo = mkConvo();
const botDoc = { _id: 'b1', userId: 'u1', name: 'TestBot', isActive: true, storeId: null, agentTools: {}, handoffKeywords: [] };

const ConversationStub = { findOne: async () => convo, create: async () => (convo = mkConvo()) };
const lean = (v) => ({ lean: async () => v });

const realLoad = Module._load;
Module._load = function (request, parent) {
  const rel = parent && parent.filename && request.startsWith('.') ? path.resolve(path.dirname(parent.filename), request) : request;
  if (/[\\/]logger$/.test(rel)) return logger;
  if (/[\\/]models[\\/]Conversation$/.test(rel)) return ConversationStub;
  if (/[\\/]models[\\/]Bot$/.test(rel)) return { findById: () => lean(botDoc) };
  if (/[\\/]models[\\/]Rule$/.test(rel)) return { find: () => lean([]) };
  if (/[\\/]models[\\/]Store$/.test(rel)) return { findById: () => lean(null) };
  if (/[\\/]models[\\/]Product$/.test(rel)) return { find: () => lean([]) };
  if (/[\\/]models[\\/]ChatOrder$/.test(rel)) return { findOne: () => ({ sort: async () => null }) };
  if (/[\\/]models[\\/]/.test(rel)) return {};
  if (/[\\/]controllers[\\/]bookingsController$/.test(rel)) {
    return { createOrUpdateFromExtraction: async () => { if (bookingControllerThrows) throw Object.assign(new Error('db down'), { code: 'ECONNREFUSED' }); return bookingControllerResult; } };
  }
  if (/[\\/]controllers[\\/]chatOrdersController$/.test(rel)) return { createOrUpdateFromExtraction: async () => null };
  if (/[\\/]controllers[\\/]chatCustomersController$/.test(rel)) return { upsertChatCustomerProfile: async () => {} };
  if (/[\\/]controllers[\\/]/.test(rel)) return {};
  if (/[\\/]services[\\/](metaSendErrors|conversationPolicy|platformBotId)$/.test(rel)) return realLoad.apply(this, arguments);
  if (/[\\/]services[\\/]aiFailover$/.test(rel)) {
    return { getAiCompletion: async ({ messages, model }) => {
      const last = messages[messages.length - 1];
      const isVision = Array.isArray(last && last.content);
      if (isVision) {
        visionCalls.push(model);
        const behavior = visionBehavior[model];
        if (behavior === 'fail') throw Object.assign(new Error('model not available'), { status: 404, code: 'model_not_found' });
        return { choices: [{ message: { content: 'شايف صورة بتوضح الكفرات ناقصة.' } }] };
      }
      return { choices: [{ message: { content: 'ممكن تكتبلي المشكلة؟' } }] };
    } };
  }
  if (/[\\/]services[\\/]platformSettingsService$/.test(rel)) return { getPlatformDefaultOpenAiModel: async () => 'gpt-4o-mini' };
  if (/[\\/]services[\\/]billingLimits$/.test(rel)) return { checkPlanLimitsAndIncrement: async () => ({ allowed: true, useBackup: false }), settleMessageQuota: async () => {} };
  if (/[\\/]services[\\/]webhookDispatcher$/.test(rel)) return { dispatchWebhook: () => {} };
  if (/[\\/]services[\\/]notificationDispatcher$/.test(rel)) return { dispatchMultiChannelNotification: async () => ({ delivered: 0, failed: 0 }) };
  if (/[\\/]services[\\/]catalogTransition$/.test(rel)) return { beginChatWrite: async () => null, endChatWrite: async () => {} };
  if (/[\\/]services[\\/]chatInventoryPolicy$/.test(rel)) return { chatInventoryHandoff: async () => null };
  if (/[\\/]services[\\/]productContext$/.test(rel)) return { buildProductContext: () => '', buildStorefrontUrl: () => '', effectiveProductPrice: (p) => p && p.price, normalize: (s) => s, tokens: () => [] };
  if (/[\\/]services[\\/]/.test(rel)) return {};
  if (request === 'openai') return function () {};
  if (request === 'mongoose') return { model: () => ({}), Schema: function () {} };
  if (request === 'axios') return {};
  if (request === 'form-data') return function () {};
  if (request === 'uuid') return { v4: () => 'uuid' };
  if (request === 'node-cache') return function () { return { get: () => undefined, set: () => {} }; };
  return realLoad.apply(this, arguments);
};
const file = path.join(root, 'botEngine.js');
const m = new Module(file, null); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
m._compile(fs.readFileSync(file, 'utf8'), file);
const { processMessage, bookingTruthSentence } = m.exports;

(async () => {
  const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  // 1. platform default model reads the image on the first try
  visionCalls.length = 0; visionBehavior = {}; convo = mkConvo();
  let reply = await processMessage('b1', 'facebook_1', '[صورة]', true, false, 'm1', 'facebook', IMG);
  assert.deepStrictEqual(visionCalls, ['gpt-4o-mini']);
  assert.ok(reply.includes('شايف صورة'), 'vision reply returned');

  // 2. default model fails, nano still gets a chance and answers
  visionCalls.length = 0; visionBehavior = { 'gpt-4o-mini': 'fail' }; convo = mkConvo();
  reply = await processMessage('b1', 'facebook_1', '[صورة]', true, false, 'm2', 'facebook', IMG);
  assert.deepStrictEqual(visionCalls, ['gpt-4o-mini', 'gpt-4.1-nano-2025-04-14']);
  assert.ok(reply.includes('شايف صورة'));
  assert.ok(logs.some((l) => l[0] === 'image_vision_model_failed'), 'failure is logged with details');

  // 3. every vision model fails: still a normal text reply (never silent)
  visionCalls.length = 0; visionBehavior = { 'gpt-4o-mini': 'fail', 'gpt-4.1-nano-2025-04-14': 'fail' }; convo = mkConvo();
  reply = await processMessage('b1', 'facebook_1', '[صورة]', true, false, 'm3', 'facebook', IMG);
  assert.ok(reply && reply.includes('ممكن تكتبلي'), 'text fallback reply');
  console.log('imageVisionModelChain ok');
})().catch((e) => { console.error(e); process.exit(1); });
