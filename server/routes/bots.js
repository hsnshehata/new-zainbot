// server/routes/bots.js
const express = require('express');
const router = express.Router();
const botsController = require('../controllers/botsController');
const botController = require('../controllers/botController');
const authenticate = require('../middleware/authenticate');
const Bot = require('../models/Bot');
const axios = require('axios');
const { validateBody, Joi } = require('../middleware/validate');
const logger = require('../logger');
const { loadAccessibleBot } = require('../middleware/botAccess');
const { serializeBot } = require('../utils/serializers');
const { createMetaLinkValidator } = require('../services/metaLinkValidator');

// Log عشان نتأكد إن الـ router شغال
logger.info('✅ Initializing bots routes');

// مخططات التحقق
const copilotSettingsSchema = Joi.object({
  notifyChannels: Joi.object({
    inApp: Joi.boolean().optional(),
    whatsappToMerchant: Joi.boolean().optional(),
    telegramToMerchant: Joi.boolean().optional(),
  }).optional(),
  draftTtlMinutes: Joi.number().integer().min(5).max(1440).optional(),
}).optional();

const createBotSchema = Joi.object({
  name: Joi.string().min(2).max(80).required(),
  userId: Joi.string().length(24).optional(),
  facebookApiKey: Joi.string().allow('', null),
  facebookPageId: Joi.string().allow('', null),
  instagramApiKey: Joi.string().allow('', null),
  instagramPageId: Joi.string().allow('', null),
  subscriptionType: Joi.string().valid('free', 'monthly', 'yearly').default('free'),
  welcomeMessage: Joi.string().max(500).allow('', null),
  agentType: Joi.string().valid('customer_support', 'sales', 'lead_qualification', 'custom').default('customer_support'),
  description: Joi.string().max(500).allow('', null),
  customInstructions: Joi.string().max(12_000).allow('', null),
  objectives: Joi.array().items(Joi.string().max(300)).max(20).default([]),
  handoffKeywords: Joi.array().items(Joi.string().max(100)).max(50).default([]),
  autoReplyEnabled: Joi.boolean().default(true),
  replyMode: Joi.string().valid('auto', 'copilot', 'manual').default('auto'),
  copilotSettings: copilotSettingsSchema,
  agentTools: Joi.object().unknown(true).optional(),
  agentSkills: Joi.array().items(Joi.alternatives().try(
    Joi.string().max(100),
    Joi.object({
      skillKey: Joi.string().required(),
      enabled: Joi.boolean().optional()
    }).unknown(true)
  )).optional()
});

const botProviderEnum = ['openai', 'gemini', 'anthropic', 'openrouter', 'custom'];

const updateBotSchema = Joi.object({
  name: Joi.string().min(2).max(80).optional(),
  userId: Joi.string().length(24).optional(),
  facebookApiKey: Joi.string().allow('', null),
  facebookPageId: Joi.string().allow('', null),
  instagramApiKey: Joi.string().allow('', null),
  instagramPageId: Joi.string().allow('', null),
  subscriptionType: Joi.string().valid('free', 'monthly', 'yearly').optional(),
  welcomeMessage: Joi.string().max(500).allow('', null),
  agentType: Joi.string().valid('customer_support', 'sales', 'lead_qualification', 'custom').optional(),
  description: Joi.string().max(500).allow('', null),
  customInstructions: Joi.string().max(12_000).allow('', null),
  objectives: Joi.array().items(Joi.string().max(300)).max(20).optional(),
  handoffKeywords: Joi.array().items(Joi.string().max(100)).max(50).optional(),
  autoReplyEnabled: Joi.boolean().optional(),
  replyMode: Joi.string().valid('auto', 'copilot', 'manual').optional(),
  copilotSettings: copilotSettingsSchema,
  agentTools: Joi.object().unknown(true).optional(),
  agentSkills: Joi.array().items(Joi.alternatives().try(
    Joi.string().max(100),
    Joi.object({
      skillKey: Joi.string().required(),
      enabled: Joi.boolean().optional()
    }).unknown(true)
  )).optional(),
  isActive: Joi.boolean().optional(),
  autoStopDate: Joi.date().optional(),
  userApiKey: Joi.string().max(500).allow('', null),
  userProvider: Joi.string().valid(...botProviderEnum).optional(),
  userModel: Joi.string().max(200).allow('', null),
  userBaseUrl: Joi.string().uri({ allowRelative: false }).allow('', null),
  backupApiKey: Joi.string().max(500).allow('', null),
  backupProvider: Joi.string().valid(...botProviderEnum).optional(),
  backupModel: Joi.string().max(200).allow('', null),
  backupBaseUrl: Joi.string().uri({ allowRelative: false }).allow('', null)
});

const linkSocialSchema = Joi.object({
  facebookApiKey: Joi.string().allow('', null),
  facebookPageId: Joi.string().allow('', null),
  instagramApiKey: Joi.string().allow('', null),
  instagramPageId: Joi.string().allow('', null),
  whatsappApiKey: Joi.string().allow('', null),
  whatsappBusinessAccountId: Joi.string().allow('', null),
  convertToLongLived: Joi.boolean().optional()
}).custom((value, helpers) => {
  const hasFacebook = value.facebookApiKey || value.facebookPageId;
  const hasInstagram = value.instagramApiKey || value.instagramPageId;
  const hasWhatsapp = value.whatsappApiKey || value.whatsappBusinessAccountId;
  if (!hasFacebook && !hasInstagram && !hasWhatsapp) {
    return helpers.error('any.custom', { message: 'يجب إرسال بيانات ربط واحدة على الأقل' });
  }
  if (value.facebookApiKey && !value.facebookPageId) {
    return helpers.error('any.custom', { message: 'معرف صفحة الفيسبوك مطلوب عند إدخال مفتاح الفيسبوك' });
  }
  if (value.instagramApiKey && !value.instagramPageId) {
    return helpers.error('any.custom', { message: 'معرف صفحة الإنستجرام مطلوب عند إدخال مفتاح الإنستجرام' });
  }
  if (value.whatsappApiKey && !value.whatsappBusinessAccountId) {
    return helpers.error('any.custom', { message: 'whatsappBusinessAccountId مطلوب عند إدخال مفتاح واتساب' });
  }
  return value;
}, 'Link social validation');

// التحقق من بيانات Meta قبل الحفظ (فيسبوك/إنستجرام) — قابل للاستبدال في الاختبارات
const defaultMetaLinkValidator = createMetaLinkValidator();
let metaLinkValidator = defaultMetaLinkValidator;

function _setMetaLinkValidatorForTests(validator) {
  metaLinkValidator = validator || defaultMetaLinkValidator;
}

// Subscribe a Facebook page to this app's webhook events after linking.
// Without this the connect "succeeds" but no message ever reaches the bot.
// Injectable for tests.
const FACEBOOK_WEBHOOK_FIELDS = [
  'messages',
  'messaging_postbacks',
  'messaging_optins',
  'messaging_optouts',
  'messaging_referrals',
  'message_edits',
  'message_reactions',
  'inbox_labels',
  'messaging_customer_information',
  'response_feedback',
  'messaging_integrity',
  'feed',
].join(',');

async function defaultFacebookWebhookSubscriber({ pageId, accessToken }) {
  const configuredVersion = process.env.META_GRAPH_API_VERSION?.trim();
  const graphVersion = /^v\d+\.\d+$/.test(configuredVersion || '') ? configuredVersion : 'v24.0';
  const response = await axios.post(
    `https://graph.facebook.com/${graphVersion}/${pageId}/subscribed_apps`,
    { subscribed_fields: FACEBOOK_WEBHOOK_FIELDS, access_token: accessToken },
    { timeout: 10_000 }
  );
  if (!response.data?.success) {
    const error = new Error('Facebook webhook subscription was not confirmed');
    error.code = 'FACEBOOK_SUBSCRIBE_FAILED';
    throw error;
  }
  logger.info('facebook_webhook_subscribe_succeeded', { pageId });
}

let facebookWebhookSubscriber = defaultFacebookWebhookSubscriber;

function _setFacebookWebhookSubscriberForTests(subscriber) {
  facebookWebhookSubscriber = subscriber || defaultFacebookWebhookSubscriber;
}

// Never let a token value reach logs or responses (Graph messages can echo parts of it).
function redactTokens(text, ...secrets) {
  if (!text) return undefined;
  let out = String(text);
  for (const s of secrets) if (s && String(s).length > 8) out = out.split(String(s)).join('[token]');
  return out.replace(/EA[A-Za-z0-9]{20,}/g, '[token]').slice(0, 300);
}

// دالة لتحويل توكن قصير المدى لتوكن طويل المدى
const defaultConvertToLongLivedToken = async (shortLivedToken) => {
  const appId = process.env.FACEBOOK_APP_ID?.trim();
  const appSecret = process.env.FACEBOOK_APP_SECRET?.trim();
  const configuredVersion = process.env.META_GRAPH_API_VERSION?.trim() || 'v24.0';
  const graphVersion = /^v\d+\.\d+$/.test(configuredVersion)
    ? configuredVersion
    : 'v24.0';
  if (!appId || !appSecret) {
    const error = new Error('Facebook application credentials are not configured');
    error.code = 'FACEBOOK_APP_NOT_CONFIGURED';
    throw error;
  }

  try {
    const response = await axios.get(
      `https://graph.facebook.com/${graphVersion}/oauth/access_token`,
      {
        params: {
          grant_type: 'fb_exchange_token',
          client_id: appId,
          client_secret: appSecret,
          fb_exchange_token: shortLivedToken,
        },
        timeout: 10_000,
      }
    );
    if (response.data.access_token) {
      logger.info('facebook_token_exchange_succeeded');
      return response.data.access_token;
    }
    throw new Error('Failed to convert token: No access_token in response');
  } catch (err) {
    const graphError = err.response?.data?.error || {};
    logger.error('facebook_token_exchange_failed', {
      status: err.response?.status,
      code: err.code,
      graphCode: graphError.code,
      graphSubcode: graphError.error_subcode,
      graphType: graphError.type,
      graphMessage: redactTokens(graphError.message, shortLivedToken),
    });
    throw err;
  }
};

// If the pasted token is a USER token, find the Page in /me/accounts and return that Page's own access token.
// A Page token derived from a long-lived user token does not expire. Returns null when the token is not a user
// token (e.g. it is already a Page token) or the page is not among the user's pages.
async function defaultDerivePageToken(userToken, pageId) {
  const configuredVersion = process.env.META_GRAPH_API_VERSION?.trim();
  const graphVersion = /^v\d+\.\d+$/.test(configuredVersion || '') ? configuredVersion : 'v24.0';
  let url = `https://graph.facebook.com/${graphVersion}/me/accounts`;
  let params = { fields: 'id,name,access_token', limit: 100, access_token: userToken };
  for (let i = 0; i < 5 && url; i += 1) {
    let response;
    try {
      response = await axios.get(url, { params, timeout: 10_000 });
    } catch (err) {
      const ge = err.response?.data?.error || {};
      logger.info('social_link_me_accounts_unavailable', { status: err.response?.status, graphCode: ge.code, graphSubcode: ge.error_subcode });
      return null;
    }
    const pages = Array.isArray(response.data?.data) ? response.data.data : [];
    const match = pages.find((p) => String(p.id) === String(pageId));
    if (match) return match.access_token || null;
    url = response.data?.paging?.next || null;
    params = undefined; // the paging URL already carries its own query
  }
  return null;
}
let derivePageToken = defaultDerivePageToken;
function _setPageTokenDeriverForTests(fn) { derivePageToken = fn || defaultDerivePageToken; }

let convertToLongLivedToken = defaultConvertToLongLivedToken;
function _setTokenConverterForTests(fn) {
  convertToLongLivedToken = fn || defaultConvertToLongLivedToken;
}

// جلب كل البوتات
router.get('/', authenticate, botsController.getBots);

router.use('/:id', authenticate, loadAccessibleBot);

// حالة نشاط القنوات (إثبات اتصال فعلي بالرسائل)
router.get('/:id/channel-activity', authenticate, botsController.getChannelActivity);

// جلب بوت معين بناءً على الـ ID
router.get('/:id', authenticate, async (req, res) => {
  try {
    logger.info('جاري جلب البوت', { path: `/api/bots/${req.params.id}`, botId: req.params.id, userId: req.user.userId });
    logger.info('تم جلب البوت بنجاح', { botId: req.params.id });
    res.status(200).json({ success: true, data: serializeBot(req.bot) });
  } catch (err) {
    logger.error('❌ خطأ في جلب البوت', { botId: req.params.id, err });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر' });
  }
});

// Routes for settings with botId in the URL
router.get('/:id/settings', authenticate, botController.getSettings);
router.patch('/:id/settings', authenticate, botController.updateSettings);
router.get('/:id/instagram-settings', authenticate, botController.getInstagramSettings);
router.patch('/:id/instagram-settings', authenticate, botController.updateInstagramSettings);

// جلب التقييمات لبوت معين
router.get('/:id/feedback', authenticate, botsController.getFeedback);

// جلب أكثر الردود السلبية
router.get('/:id/negative-replies', authenticate, botsController.getTopNegativeReplies);

// إخفاء تقييم معين
router.delete('/:id/feedback/:feedbackId', authenticate, botsController.hideFeedback);

// إخفاء جميع التقييمات (إيجابية أو سلبية)
router.delete('/:id/feedback/:type/clear', authenticate, botsController.clearFeedbackByType);

// إنشاء بوت جديد
router.post('/', authenticate, validateBody(createBotSchema), botsController.createBot);

// تعديل بوت
router.put('/:id', authenticate, validateBody(updateBotSchema), botsController.updateBot);

// ربط صفحة فيسبوك أو إنستجرام أو واتساب بالبوت
router.post('/:id/link-social', authenticate, validateBody(linkSocialSchema), async (req, res) => {
  const { id: botId } = req.params;
  const { facebookApiKey, facebookPageId, instagramApiKey, instagramPageId, whatsappApiKey, whatsappBusinessAccountId, convertToLongLived } = req.body;

  try {
    const bot = req.bot;
    logger.info('social_link_requested', {
      requestId: req.requestId,
      botId,
      actorUserId: req.auth.actorUserId,
    });

    // التحقق من البيانات بناءً على نوع الربط
    let updateData = {};

    // لو فيسبوك
    if (facebookApiKey && facebookPageId) {
      let finalFacebookApiKey = facebookApiKey;
      if (convertToLongLived) {
        try {
          finalFacebookApiKey = await convertToLongLivedToken(facebookApiKey);
        } catch (err) {
          if (err.code === 'FACEBOOK_APP_NOT_CONFIGURED') {
            return res.status(503).json({
              success: false,
              error: err.code,
              message: 'فشل التحقق من مفتاح فيسبوك أو تحويله',
            });
          }
          const graphStatus = err.response?.status;
          if (graphStatus && graphStatus >= 400 && graphStatus < 500) {
            // Graph rejected the exchange (typically a page token, which cannot be exchanged, or a token from
            // another app). Keep the token as sent and let the validation below decide if it is usable.
            logger.warn('social_link_exchange_skipped_using_token_as_is', { botId, graphStatus });
            finalFacebookApiKey = facebookApiKey;
          } else {
            return res.status(502).json({
              success: false,
              error: err.code || 'FACEBOOK_TOKEN_EXCHANGE_FAILED',
              message: 'تعذر الاتصال بفيسبوك لتحويل المفتاح، حاول مرة أخرى بعد قليل',
            });
          }
        }
      }
      // A user token was pasted: store the Page's own access token instead (works for Messenger sends and,
      // after the long-lived exchange above, does not expire).
      try {
        const derived = await derivePageToken(finalFacebookApiKey, facebookPageId);
        if (derived) {
          logger.info('social_link_page_token_derived', { botId, viaLongLivedExchange: Boolean(convertToLongLived) });
          finalFacebookApiKey = derived;
        }
      } catch (deriveErr) {
        logger.warn('social_link_page_token_derive_failed', { botId, err: deriveErr.message });
      }
      // التحقق من التوكن ومعرف الصفحة عبر Graph API قبل الحفظ
      const facebookValidation = await metaLinkValidator.validateFacebook({
        accessToken: finalFacebookApiKey,
        pageId: facebookPageId,
      });
      if (!facebookValidation.ok) {
        logger.warn('social_link_facebook_validation_failed', { botId, errorCode: facebookValidation.errorCode });
        return res.status(400).json({
          success: false,
          error: facebookValidation.errorCode,
          message: 'تعذر التحقق من بيانات فيسبوك المرسلة',
        });
      }

      updateData.facebookApiKey = finalFacebookApiKey;
      updateData.facebookPageId = facebookPageId;
      updateData.lastFacebookTokenRefresh = new Date();

      // Subscribe the page to this app's webhook events; otherwise the link
      // looks successful but inbound Messenger messages never arrive.
      try {
        await facebookWebhookSubscriber({ pageId: facebookPageId, accessToken: finalFacebookApiKey });
      } catch (subscribeErr) {
        const subGraph = subscribeErr.response?.data?.error || {};
        logger.warn('social_link_facebook_subscribe_failed', {
          botId,
          errorCode: subscribeErr.code || 'FACEBOOK_SUBSCRIBE_FAILED',
          status: subscribeErr.response?.status,
          graphCode: subGraph.code,
          graphSubcode: subGraph.error_subcode,
          graphMessage: redactTokens(subGraph.message, finalFacebookApiKey),
        });
        return res.status(subscribeErr.code === 'FACEBOOK_APP_NOT_CONFIGURED' ? 503 : 502).json({
          success: false,
          error: subscribeErr.code || 'FACEBOOK_SUBSCRIBE_FAILED',
          message: 'فشل في الاشتراك في Webhook Events',
        });
      }
    }

    // لو إنستجرام
    if (instagramApiKey && instagramPageId) {
      const instagramValidation = await metaLinkValidator.validateInstagram({
        accessToken: instagramApiKey,
        accountId: instagramPageId,
      });
      if (!instagramValidation.ok) {
        logger.warn('social_link_instagram_validation_failed', { botId, errorCode: instagramValidation.errorCode });
        return res.status(400).json({
          success: false,
          error: instagramValidation.errorCode,
          message: 'تعذر التحقق من بيانات إنستجرام المرسلة',
        });
      }

      updateData.instagramApiKey = instagramApiKey;
      updateData.instagramPageId = instagramPageId;
      updateData.lastInstagramTokenRefresh = new Date();
    }

    // لو واتساب
    if (whatsappApiKey && whatsappBusinessAccountId) {
      updateData.whatsappApiKey = whatsappApiKey;
      updateData.whatsappBusinessAccountId = whatsappBusinessAccountId;
      updateData.lastWhatsappTokenRefresh = new Date();
    }

    // التحقق إن فيه بيانات للتحديث
    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ success: false, message: 'لا توجد بيانات لربط الحساب' });
    }

    // لوج قبل التحديث
    logger.info('social_link_update_started', { botId, fields: Object.keys(updateData) });

    // تحديث البوت
    const updatedBot = await Bot.findByIdAndUpdate(
      botId,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!updatedBot) {
      logger.error('Failed to update bot during link-social', { botId });
      return res.status(500).json({ success: false, message: 'فشل في تحديث البوت' });
    }

    // لوج بعد التحديث
    logger.info('social_link_update_succeeded', { botId, fields: Object.keys(updateData) });

    res.status(200).json({
      success: true,
      message: 'تم ربط الحساب بنجاح',
      data: serializeBot(updatedBot),
    });
  } catch (error) {
    logger.error('Error linking social account', { botId, err: error });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر: ' + error.message });
  }
});

// إلغاء ربط صفحة فيسبوك
router.post('/:id/unlink-facebook', authenticate, botsController.unlinkFacebookPage);

// إلغاء ربط حساب إنستجرام
router.post('/:id/unlink-instagram', authenticate, botsController.unlinkInstagramAccount);

// تبادل Instagram OAuth code بـ access token
router.post('/:id/exchange-instagram-code', authenticate, (req, res) => {
  logger.info('Received request for exchange-instagram-code', { botId: req.params.id });
  botsController.exchangeInstagramCode(req, res);
});

// تشغيل الأتمتة وفحص المبيعات يدوياً للبوت
router.post('/:id/trigger-automation', authenticate, async (req, res) => {
  try {
    const { action } = req.body || {};
    const botId = req.params.id;
    const { runBotSalesRecovery, runBotDailySummary } = require('../cronJobs');

    if (action === 'daily_digest') {
      const summary = await runBotDailySummary(botId);
      return res.json({
        success: true,
        message: 'تم توليد وإرسال ملخص المبيعات بنجاح',
        data: summary,
      });
    }

    const result = await runBotSalesRecovery(botId);
    return res.json({
      success: true,
      message: `تم فحص المحادثات: تم استعادة ${result.recovered} محادثة مهتمة بنجاح`,
      data: result,
    });
  } catch (err) {
    logger.error('error_triggering_automation', { botId: req.params.id, err: err.message });
    return res.status(500).json({ success: false, message: 'حدث خطأ أثناء تشغيل الأتمتة' });
  }
});

// حذف بوت
router.delete('/:id', authenticate, botsController.deleteBot);

module.exports = router;
module.exports._setMetaLinkValidatorForTests = _setMetaLinkValidatorForTests;
module.exports._setPageTokenDeriverForTests = _setPageTokenDeriverForTests;
module.exports._setTokenConverterForTests = _setTokenConverterForTests;
module.exports._setFacebookWebhookSubscriberForTests = _setFacebookWebhookSubscriberForTests;
