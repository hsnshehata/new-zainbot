'use strict';
// Meta (Facebook/Instagram) "User Data Deletion Request" callback.
//   POST /api/meta/data-deletion        form field signed_request
//   GET  /api/meta/data-deletion/status?code=...
const crypto = require('crypto');
const express = require('express');
const logger = require('../logger');
const DataDeletionRequest = require('../models/DataDeletionRequest');
const Conversation = require('../models/Conversation');

const router = express.Router();
const SECRET_ENVS = ['FACEBOOK_APP_SECRET', 'INSTAGRAM_APP_SECRET', 'WHATSAPP_APP_SECRET', 'META_APP_SECRET'];
const STATUS_PAGE = 'https://zainbot.com/data-deletion.html';

function b64urlToBuffer(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function parseSignedRequest(signedRequest, secrets) {
  if (typeof signedRequest !== 'string' || signedRequest.length > 4096) return null;
  const [sig, payload] = signedRequest.split('.');
  if (!sig || !payload) return null;
  let data;
  try { data = JSON.parse(b64urlToBuffer(payload).toString('utf8')); } catch (_) { return null; }
  if (!data || String(data.algorithm || '').toUpperCase() !== 'HMAC-SHA256') return null;
  const given = b64urlToBuffer(sig);
  for (const secret of secrets) {
    const expected = crypto.createHmac('sha256', secret).update(payload).digest();
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return data;
  }
  return null;
}

router.post('/data-deletion', async (req, res) => {
  const secrets = SECRET_ENVS.map((k) => process.env[k]?.trim()).filter(Boolean);
  if (!secrets.length) {
    logger.error('data_deletion_secret_missing');
    return res.status(503).json({ message: 'Not configured' });
  }
  const data = parseSignedRequest(req.body?.signed_request, secrets);
  const metaUserId = data && /^\d{1,40}$/.test(String(data.user_id || '')) ? String(data.user_id) : '';
  if (!metaUserId) return res.status(400).json({ message: 'Invalid signed_request' });

  try {
    const code = crypto.randomBytes(12).toString('hex');
    await DataDeletionRequest.create({ code, metaUserId });
    // Best effort: remove stored conversations keyed by this exact id.
    // (Meta sends an app-scoped id; page-scoped customer ids can differ.)
    let deleted = 0;
    try {
      const r = await Conversation.deleteMany({
        channel: { $in: ['facebook', 'instagram'] },
        userId: { $in: [metaUserId, `facebook_${metaUserId}`, `instagram_${metaUserId}`] },
      });
      deleted = r?.deletedCount || 0;
    } catch (e) {
      logger.error('data_deletion_conversations_failed', { err: e.message });
    }
    await DataDeletionRequest.updateOne({ code }, { $set: { status: 'completed', completedAt: new Date(), deletedConversations: deleted } });
    logger.info('data_deletion_request_processed', { code, deleted });
    return res.json({ url: `${STATUS_PAGE}?code=${code}`, confirmation_code: code });
  } catch (e) {
    logger.error('data_deletion_failed', { err: e.message });
    return res.status(500).json({ message: 'Failed' });
  }
});

router.get('/data-deletion/status', async (req, res) => {
  const code = String(req.query.code || '');
  if (!/^[a-f0-9]{24}$/.test(code)) return res.status(404).json({ status: 'not_found' });
  const doc = await DataDeletionRequest.findOne({ code }).lean().catch(() => null);
  if (!doc) return res.status(404).json({ status: 'not_found' });
  return res.json({ status: doc.status, requestedAt: doc.createdAt, completedAt: doc.completedAt });
});

module.exports = router;
module.exports._parseSignedRequest = parseSignedRequest;
