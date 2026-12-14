const Bot = require('../models/Bot');
const User = require('../models/User');
const Feedback = require('../models/Feedback');
const Conversation = require('../models/Conversation');
const axios = require('axios');
const logger = require('../logger');
const { redactSensitive } = require('../utils/logSanitize');
const { serializeBot } = require('../utils/serializers');
const { canCreateAgent } = require('../services/agentLimits');
const { validateToolsAndSkillsLimits, normalizeSkills } = require('../services/agentToolsSkillsLimits');
const { invalidateBotCache } = require('../botEngine');
const AiTierEntitlement = require('../models/AiTierEntitlement');
const AiUserOverride = require('../models/AiUserOverride');
const AiModelCatalog = require('../models/AiModelCatalog');
const { exchangeLongLivedToken } = require('../services/metaAppCredentials');
const { unsubscribeFacebookPage } = require('../services/facebookPageSubscription');
const { decryptChannelToken } = require('../services/channelTokenCrypto');
const {
  createAiModelAccessService,
} = require('../services/aiModelAccessService');

const aiModelAccess = createAiModelAccessService({
  AiTierEntitlement,
  AiUserOverride,
  AiModelCatalog,
});

// جلب كل البوتات
exports.getBots = async (req, res) => {
  try {
    const isDirectSuperadmin = req.auth?.actorRole === 'superadmin'
      && !req.auth?.isImpersonating;
    const filter = isDirectSuperadmin
      ? {}
      : { userId: req.auth?.subjectUserId || req.user.userId };
    if (!(isDirectSuperadmin && req.query.includeArchived === 'true')) {
      filter.archivedAt = null;
    }
    const bots = await Bot.find(filter)
      .populate('userId', 'username email role status subscriptionTier')
      .sort({ createdAt: -1 });

    res.status(200).json(bots.map(serializeBot));
  } catch (err) {
    logger.error('bots_fetch_error', { err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر' });
  }
};

// جلب التقييمات بناءً على botId مع اسم المستخدم من فيسبوك/إنستجرام
// نشاط القنوات الحقيقي: وجود رسائل فعلية في قناة يثبت أن الاتصال يعمل فعلًا
const ACTIVITY_CHANNELS = ['whatsapp', 'facebook', 'instagram', 'telegram'];

exports.getChannelActivity = async (req, res) => {
  try {
    const botId = req.bot._id;
    const entries = await Promise.all(ACTIVITY_CHANNELS.map(async (channel) => {
      const conversation = await Conversation.findOne(
        { botId, channel, 'messages.0': { $exists: true } },
        { 'messages.timestamp': 1 }
      ).lean();
      let lastAt = null;
      if (conversation && Array.isArray(conversation.messages)) {
        for (const message of conversation.messages) {
          const ts = message && message.timestamp ? new Date(message.timestamp) : null;
          if (ts && !Number.isNaN(ts.getTime()) && (!lastAt || ts > lastAt)) lastAt = ts;
        }
      }
      return [channel, { verified: Boolean(conversation), lastAt }];
    }));
    res.json({ success: true, data: Object.fromEntries(entries) });
  } catch (err) {
    logger.error('channel_activity_failed', { botId: req.bot && req.bot._id, err });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر' });
  }
};

exports.getFeedback = async (req, res) => {
  try {
    const botId = req.params.id;
    const { startDate, endDate } = req.query;

    const bot = await Bot.findById(botId);
    if (!bot) {
      return res.status(404).json({ message: 'البوت غير موجود' });
    }

    let query = { botId, isVisible: true };
    if (startDate || endDate) {
      query.timestamp = {};
      if (startDate) query.timestamp.$gte = new Date(startDate);
      if (endDate) query.timestamp.$lte = new Date(endDate);
    }

    const feedback = await Feedback.find(query).sort({ timestamp: -1 });

    // تجنب تكرار طلبات الاسم لنفس المستخدم والحد من الضجيج في اللوجز
    const usernameCache = new Map();

    const feedbackWithUsernames = await Promise.all(
      feedback.map(async (item) => {
        let username = item.userId;
        if (usernameCache.has(item.userId)) {
          return {
            ...item._doc,
            username: usernameCache.get(item.userId),
            feedback: item.type === 'like' ? 'positive' : 'negative',
            userMessage: item.userMessage,
          };
        }

        try {
          if (!item.userId.startsWith('web_')) {
            const apiKey = bot.instagramPageId ? bot.instagramApiKey : bot.facebookApiKey;
            if (!apiKey) {
              usernameCache.set(item.userId, username);
              return {
                ...item._doc,
                username,
                feedback: item.type === 'like' ? 'positive' : 'negative',
                userMessage: item.userMessage,
              };
            }
            const response = await axios.get(
              `https://graph.facebook.com/${item.userId}?fields=name&access_token=${apiKey}`
            );
            if (response.data.name) {
              username = response.data.name;
            }
          }
        } catch (err) {
          if (!usernameCache.has(item.userId)) {
            logger.warn('feedback_username_fetch_error', { botId, userId: item.userId, err: err.message });
          }
        }

        usernameCache.set(item.userId, username);

        // تحويل type إلى feedback للتوافق مع الفرونت
        return {
          ...item._doc,
          username,
          feedback: item.type === 'like' ? 'positive' : 'negative', // توافق مع الفرونت
          userMessage: item.userMessage // إضافة رسالة المستخدم للرد
        };
      })
    );

    res.status(200).json(feedbackWithUsernames);
  } catch (err) {
    logger.error('feedback_fetch_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر' });
  }
};

// جلب أكثر الردود السلبية
exports.getTopNegativeReplies = async (req, res) => {
  try {
    const botId = req.params.id;
    const { startDate, endDate } = req.query;

    let query = { botId, type: 'dislike', isVisible: true };
    if (startDate || endDate) {
      query.timestamp = {};
      if (startDate) query.timestamp.$gte = new Date(startDate);
      if (endDate) query.timestamp.$lte = new Date(endDate);
    }

    const feedback = await Feedback.find(query);

    // تجميع الردود السلبية حسب المحتوى
    const negativeReplies = {};
    feedback.forEach(item => {
      if (item.messageContent) {
        if (!negativeReplies[item.messageContent]) {
          negativeReplies[item.messageContent] = 0;
        }
        negativeReplies[item.messageContent]++;
      }
    });

    // تحويل البيانات لمصفوفة مرتبة
    const result = Object.keys(negativeReplies)
      .map(content => ({
        messageContent: content,
        count: negativeReplies[content],
      }))
      .sort((a, b) => b.count - a.count);

    res.status(200).json(result);
  } catch (err) {
    logger.error('feedback_negative_fetch_error', { botId: req.params.botId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر' });
  }
};

// إخفاء تقييم معين (بدل الحذف)
exports.hideFeedback = async (req, res) => {
  try {
    const feedbackId = req.params.feedbackId;

    const feedback = await Feedback.findById(feedbackId);
    if (!feedback || String(feedback.botId) !== String(req.bot._id)) {
      return res.status(404).json({ message: 'التقييم غير موجود' });
    }

    // إخفاء التقييم بدل الحذف
    feedback.isVisible = false;
    await feedback.save();

    res.status(200).json({ message: 'تم إخفاء التقييم بنجاح' });
  } catch (err) {
    logger.error('feedback_hide_error', { feedbackId: req.params.feedbackId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر' });
  }
};

// إخفاء جميع التقييمات (إيجابية أو سلبية) دفعة واحدة
exports.clearFeedbackByType = async (req, res) => {
  try {
    const botId = req.params.id;
    const type = req.params.type; // 'positive' or 'negative'

    // تحويل type من positive/negative إلى like/dislike
    const feedbackType = type === 'positive' ? 'like' : 'dislike';

    const updated = await Feedback.updateMany(
      { botId, type: feedbackType, isVisible: true },
      { $set: { isVisible: false } }
    );

    if (updated.matchedCount === 0) {
      return res.status(404).json({ message: 'لا توجد تقييمات مرئية للإخفاء' });
    }

    res.status(200).json({ message: 'تم إخفاء التقييمات بنجاح' });
  } catch (err) {
    logger.error('feedback_clear_error', { botId: req.params.id, type: req.params.type, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر' });
  }
};

// إنشاء بوت جديد
exports.createBot = async (req, res) => {
  const { name, userId, facebookApiKey, facebookPageId, instagramApiKey, instagramPageId, subscriptionType, welcomeMessage, agentType, description, customInstructions, objectives, handoffKeywords, autoReplyEnabled, replyMode, copilotSettings, agentTools, agentSkills } = req.body;

  if (!name) {
    return res.status(400).json({ message: 'اسم البوت مطلوب' });
  }

  if (facebookApiKey && !facebookPageId) {
    return res.status(400).json({ message: 'معرف صفحة الفيسبوك مطلوب عند إدخال رقم API' });
  }

  if (instagramApiKey && !instagramPageId) {
    return res.status(400).json({ message: 'معرف صفحة الإنستجرام مطلوب عند إدخال رقم API' });
  }

  if (subscriptionType && !['free', 'monthly', 'yearly'].includes(subscriptionType)) {
    return res.status(400).json({ message: 'نوع الاشتراك غير صالح' });
  }

  try {
    const isDirectSuperadmin = req.auth?.actorRole === 'superadmin'
      && !req.auth?.isImpersonating;
    const ownerUserId = isDirectSuperadmin && userId
      ? userId
      : (req.auth?.subjectUserId || req.user.userId);
    const owner = await User.findOne({ _id: ownerUserId, status: { $ne: 'deleted' } });
    if (!owner) {
      return res.status(400).json({ message: 'المستخدم غير موجود' });
    }

    // تحقق من قيود الباقة المجانية: كل المهارات متاحة، حد أقصى 3 أدوات
    const normalizedSkills = normalizeSkills(agentSkills);
    if (!isDirectSuperadmin) {
      const verdict = validateToolsAndSkillsLimits(owner?.subscriptionTier, agentTools, normalizedSkills, owner?.subscriptionType);
      if (!verdict.allowed) {
        return res.status(400).json({ success: false, error: verdict.error, message: verdict.message });
      }
    }

    const activeAgentCount = await Bot.countDocuments({ userId: ownerUserId, archivedAt: null });
    const agentEntitlement = canCreateAgent(owner.subscriptionTier, activeAgentCount);
    if (!agentEntitlement.allowed) {
      return res.status(409).json({
        success: false,
        error: 'AGENT_LIMIT_REACHED',
        message: 'Agent limit reached for this account tier',
        data: agentEntitlement,
      });
    }

    const resolvedReplyMode = ['auto', 'copilot', 'manual'].includes(replyMode) ? replyMode : 'auto';
    const resolvedAutoReply = autoReplyEnabled !== undefined
      ? autoReplyEnabled
      : resolvedReplyMode !== 'manual';

    const bot = new Bot({
      name,
      userId: ownerUserId,
      facebookApiKey,
      facebookPageId,
      instagramApiKey,
      instagramPageId,
      subscriptionType: isDirectSuperadmin ? (subscriptionType || 'free') : 'free',
      welcomeMessage,
      agentType,
      description,
      customInstructions,
      objectives,
      handoffKeywords,
      autoReplyEnabled: resolvedAutoReply,
      replyMode: resolvedReplyMode,
      ...(copilotSettings ? { copilotSettings } : {}),
      agentTools,
      agentSkills: normalizedSkills,
    });
    await bot.save();
    invalidateBotCache(bot._id);

    await User.findByIdAndUpdate(ownerUserId, { $addToSet: { bots: bot._id } });

    res.status(201).json(serializeBot(bot));
  } catch (err) {
    logger.error('bot_create_error', { err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر' });
  }
};

// تعديل بوت
exports.updateBot = async (req, res) => {
  const { name, userId, facebookApiKey, facebookPageId, instagramApiKey, instagramPageId, isActive, autoStopDate, subscriptionType, welcomeMessage, agentType, description, customInstructions, objectives, handoffKeywords, autoReplyEnabled, replyMode, copilotSettings, userApiKey, userProvider, userModel, userBaseUrl, backupApiKey, backupProvider, backupModel, backupBaseUrl, agentTools, agentSkills } = req.body;

  try {
    logger.info('bot_update_attempt', { botId: req.params.id, userId: req.user.userId, payloadKeys: Object.keys(req.body || {}) });

    const bot = req.bot;
    const isDirectSuperadmin = req.auth?.actorRole === 'superadmin'
      && !req.auth?.isImpersonating;
    const previousOwnerId = String(bot.userId);
    const requestedOwnerId = userId ? String(userId) : previousOwnerId;

    if (requestedOwnerId !== previousOwnerId && !isDirectSuperadmin) {
      return res.status(403).json({ message: 'غير مصرح لك بنقل ملكية البوت' });
    }

    if (requestedOwnerId !== previousOwnerId) {
      const newOwner = await User.findOne({
        _id: requestedOwnerId,
        status: { $ne: 'deleted' },
      });
      if (!newOwner) {
        return res.status(400).json({ message: 'المستخدم الجديد غير موجود' });
      }
    }

    // تحقق من قيود الباقة المجانية عند التعديل: كل المهارات متاحة، حد أقصى 3 أدوات
    const currentOwner = await User.findById(bot.userId).select('subscriptionTier subscriptionType');
    const normalizedSkills = normalizeSkills(agentSkills);
    if (!isDirectSuperadmin && agentTools !== undefined) {
      const verdict = validateToolsAndSkillsLimits(currentOwner?.subscriptionTier, agentTools, normalizedSkills, currentOwner?.subscriptionType, bot.agentTools);
      if (!verdict.allowed) {
        return res.status(400).json({ success: false, error: verdict.error, message: verdict.message });
      }
    }

    if (facebookApiKey && !(facebookPageId || bot.facebookPageId)) {
      logger.warn('bot_update_missing_facebook_page', { botId: bot._id });
      return res.status(400).json({ message: 'معرف صفحة الفيسبوك مطلوب عند إدخال رقم API' });
    }

    if (instagramApiKey && !(instagramPageId || bot.instagramPageId)) {
      logger.warn('bot_update_missing_instagram_page', { botId: bot._id });
      return res.status(400).json({ message: 'معرف صفحة الإنستجرام مطلوب عند إدخال رقم API' });
    }

    // Manual model selection must respect the user's tier entitlement once the
    // admin has curated the model catalog. Clearing userModel returns to Auto.
    const nextUserModel = userModel !== undefined ? String(userModel || '').trim() : bot.userModel;
    const nextUserProvider = userProvider !== undefined ? String(userProvider || '').trim() : bot.userProvider;
    if (nextUserModel) {
      const decision = await aiModelAccess.isModelAllowedForUser(
        req.user,
        nextUserProvider,
        nextUserModel,
        { bypass: isDirectSuperadmin }
      );
      if (!decision.allowed) {
        logger.warn('bot_update_model_not_entitled', {
          botId: bot._id,
          actorUserId: req.auth?.actorUserId,
          provider: nextUserProvider,
          model: nextUserModel,
          reason: decision.reason,
        });
        return res.status(403).json({
          success: false,
          error: 'AI_MODEL_NOT_ENTITLED',
          message: 'هذا النموذج غير متاح في باقتك الحالية',
        });
      }
    }

    bot.name = name ?? bot.name;
    bot.facebookApiKey = facebookApiKey !== undefined ? facebookApiKey : bot.facebookApiKey;
    bot.facebookPageId = facebookPageId !== undefined ? facebookPageId : bot.facebookPageId;
    bot.instagramApiKey = instagramApiKey !== undefined ? instagramApiKey : bot.instagramApiKey;
    bot.instagramPageId = instagramPageId !== undefined ? instagramPageId : bot.instagramPageId;
    bot.isActive = isActive !== undefined ? isActive : bot.isActive;
    bot.autoStopDate = autoStopDate !== undefined ? autoStopDate : bot.autoStopDate;
    bot.welcomeMessage = welcomeMessage !== undefined ? welcomeMessage : bot.welcomeMessage;
    bot.agentType = agentType !== undefined ? agentType : bot.agentType;
    bot.description = description !== undefined ? description : bot.description;
    bot.customInstructions = customInstructions !== undefined ? customInstructions : bot.customInstructions;
    bot.objectives = objectives !== undefined ? objectives : bot.objectives;
    bot.handoffKeywords = handoffKeywords !== undefined ? handoffKeywords : bot.handoffKeywords;
    if (replyMode !== undefined && ['auto', 'copilot', 'manual'].includes(replyMode)) {
      bot.replyMode = replyMode;
      if (autoReplyEnabled === undefined) {
        bot.autoReplyEnabled = replyMode !== 'manual';
      }
    }
    if (autoReplyEnabled !== undefined) {
      bot.autoReplyEnabled = autoReplyEnabled;
    }
    if (copilotSettings && typeof copilotSettings === 'object') {
      const currentCopilot = bot.copilotSettings?.toObject
        ? bot.copilotSettings.toObject()
        : (bot.copilotSettings || {});
      bot.copilotSettings = {
        notifyChannels: {
          inApp: copilotSettings.notifyChannels?.inApp ?? currentCopilot.notifyChannels?.inApp ?? true,
          whatsappToMerchant: copilotSettings.notifyChannels?.whatsappToMerchant ?? currentCopilot.notifyChannels?.whatsappToMerchant ?? false,
          telegramToMerchant: copilotSettings.notifyChannels?.telegramToMerchant ?? currentCopilot.notifyChannels?.telegramToMerchant ?? false,
        },
        draftTtlMinutes: copilotSettings.draftTtlMinutes ?? currentCopilot.draftTtlMinutes ?? 60,
      };
    }
    bot.userApiKey = userApiKey !== undefined ? userApiKey : bot.userApiKey;
    bot.userProvider = userProvider !== undefined ? userProvider : bot.userProvider;
    bot.userModel = userModel !== undefined ? userModel : bot.userModel;
    bot.userBaseUrl = userBaseUrl !== undefined ? userBaseUrl : bot.userBaseUrl;
    bot.backupApiKey = backupApiKey !== undefined ? backupApiKey : bot.backupApiKey;
    bot.backupProvider = backupProvider !== undefined ? backupProvider : bot.backupProvider;
    bot.backupModel = backupModel !== undefined ? backupModel : bot.backupModel;
    bot.backupBaseUrl = backupBaseUrl !== undefined ? backupBaseUrl : bot.backupBaseUrl;
    if (agentTools !== undefined) bot.agentTools = agentTools;
    if (agentSkills !== undefined) bot.agentSkills = normalizedSkills;
    if (isDirectSuperadmin && subscriptionType) {
      bot.subscriptionType = subscriptionType;
    }

    if (requestedOwnerId !== previousOwnerId) {
      await User.findByIdAndUpdate(previousOwnerId, { $pull: { bots: bot._id } });
      await User.findByIdAndUpdate(requestedOwnerId, { $addToSet: { bots: bot._id } });
      bot.userId = requestedOwnerId;
      logger.info('bot_owner_changed', {
        botId: bot._id,
        previousOwnerId,
        requestedOwnerId,
        actorUserId: req.auth.actorUserId,
      });
    }

    logger.info('bot_save_attempt', { botId: bot._id });
    await bot.save();
    invalidateBotCache(bot._id);
    logger.info('bot_save_success', { botId: bot._id });

    res.status(200).json({ success: true, data: serializeBot(bot) });
  } catch (err) {
    logger.error('bot_update_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر', error: err.message });
  }
};

// فك اشتراك الصفحة في الـwebhooks قبل قطع الاتصال.
// لو فيه بوت تاني شغال على نفس الصفحة منسيبها متشتركة، والفشل مش بيمنع القطع.
async function unsubscribePageIfUnused(bot, reason) {
  if (!bot || !bot.facebookPageId || !bot.facebookApiKey) return;
  const pageId = String(bot.facebookPageId);
  try {
    const otherBot = await Bot.exists({
      facebookPageId: pageId,
      _id: { $ne: bot._id },
      archivedAt: null,
    });
    if (otherBot) {
      logger.info('facebook_webhook_unsubscribe_skipped_shared_page', { pageId, botId: bot._id, reason });
      return;
    }
    // Reads of facebookApiKey stay ciphertext, so decrypt before it goes to Graph.
    await unsubscribeFacebookPage({
      pageId,
      accessToken: decryptChannelToken(bot.facebookApiKey),
      botId: bot._id,
      reason,
    });
  } catch (err) {
    logger.warn('facebook_webhook_unsubscribe_failed', {
      pageId,
      botId: bot._id,
      reason,
      err: err.message,
    });
  }
}

// حذف بوت
exports.deleteBot = async (req, res) => {
  try {
    const bot = req.bot;
    // A page left subscribed after its bot is archived keeps sending webhooks nothing answers.
    // Best effort: a Facebook error must not block the merchant's archive.
    await unsubscribePageIfUnused(bot, 'bot_archived');
    bot.isActive = false;
    bot.archivedAt = new Date();
    await bot.save();
    invalidateBotCache(bot._id);
    logger.info('bot_archived', {
      botId: req.params.id,
      actorUserId: req.auth.actorUserId,
    });
    res.status(200).json({
      message: 'تمت أرشفة البوت مع الاحتفاظ بالمحادثات والقنوات',
      data: serializeBot(bot),
    });
  } catch (err) {
    logger.error('bot_delete_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر' });
  }
};

// إلغاء ربط صفحة فيسبوك
exports.unlinkFacebookPage = async (req, res) => {
  try {
    const botId = req.params.id;
    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_unlink_fb_not_found', { botId });
      return res.status(404).json({ message: 'البوت غير موجود' });
    }

    // التحقق من الصلاحيات: السوبر أدمن يقدر يعدل أي بوت، غير كده لازم يكون صاحب البوت
    if (req.user.role !== 'superadmin' && bot.userId.toString() !== req.user.userId.toString()) {
      logger.warn('bot_unlink_fb_unauthorized', { botId, ownerId: bot.userId, requester: req.user.userId });
      return res.status(403).json({ message: 'غير مصرح لك بتعديل هذا البوت' });
    }

    // إلغاء ربط صفحة فيسبوك — نفك الاشتراك قبل ما نمسح التوكن،
    // وإلا الصفحة تفضل متشتركة ورسائل العملاء تروح لصفحة مفيهاش بوت
    await unsubscribePageIfUnused(bot, 'facebook_page_unlinked');

    bot.facebookApiKey = '';
    bot.facebookPageId = '';
    await bot.save();

    logger.info('bot_unlink_fb_success', { botId });
    res.status(200).json({ message: 'تم إلغاء ربط الصفحة بنجاح' });
  } catch (err) {
    logger.error('bot_unlink_fb_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر: ' + err.message });
  }
};

// إلغاء ربط حساب إنستجرام
exports.unlinkInstagramAccount = async (req, res) => {
  try {
    const botId = req.params.id;
    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_unlink_ig_not_found', { botId });
      return res.status(404).json({ message: 'البوت غير موجود' });
    }

    // التحقق من الصلاحيات: السوبر أدمن يقدر يعدل أي بوت، غير كده لازم يكون صاحب البوت
    if (req.user.role !== 'superadmin' && bot.userId.toString() !== req.user.userId.toString()) {
      logger.warn('bot_unlink_ig_unauthorized', { botId, ownerId: bot.userId, requester: req.user.userId });
      return res.status(403).json({ message: 'غير مصرح لك بتعديل هذا البوت' });
    }

    // إلغاء ربط حساب إنستجرام
    bot.instagramApiKey = '';
    bot.instagramPageId = '';
    bot.lastInstagramTokenRefresh = null; // إزالة تاريخ التجديد
    await bot.save();

    logger.info('bot_unlink_ig_success', { botId });
    res.status(200).json({ message: 'تم إلغاء ربط حساب الإنستجرام بنجاح' });
  } catch (err) {
    logger.error('bot_unlink_ig_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر: ' + err.message });
  }
};

// ربط صفحة فيسبوك أو إنستجرام بالبوت
exports.linkSocialPage = async (req, res) => {
  try {
    const botId = req.params.id;
    const { facebookApiKey, facebookPageId, instagramApiKey, instagramPageId } = req.body;

    if ((!facebookApiKey || !facebookPageId) && (!instagramApiKey || !instagramPageId)) {
      logger.warn('bot_link_social_missing_fields', { botId });
      return res.status(400).json({ message: 'مفتاح API ومعرف الصفحة مطلوبان لفيسبوك أو إنستجرام' });
    }

    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_link_social_not_found', { botId });
      return res.status(404).json({ message: 'البوت غير موجود' });
    }

    // التحقق من الصلاحيات: السوبر أدمن يقدر يربط أي بوت، غير كده لازم يكون صاحب البوت
    if (req.user.role !== 'superadmin' && bot.userId.toString() !== req.user.userId.toString()) {
      logger.warn('bot_link_social_unauthorized', { botId, ownerId: bot.userId, requester: req.user.userId });
      return res.status(403).json({ message: 'غير مصرح لك بتعديل هذا البوت' });
    }

    let longLivedToken;
    let pageId;
    let platform;

    // تحديد الحقول المشترك فيها بناءً على المنصة
    let subscribedFields;
    if (facebookApiKey && facebookPageId) {
      platform = 'facebook';
      // طلب توكن طويل الأمد لفيسبوك
      try {
        longLivedToken = await exchangeLongLivedToken(facebookApiKey, { graphVersion: '' }); // legacy unversioned endpoint preserved
      } catch (exchangeErr) {
        if (exchangeErr.code === 'META_APP_NOT_CONFIGURED') {
          logger.error('facebook_exchange_app_not_configured', { botId, missing: exchangeErr.missing });
          return res.status(503).json({ message: 'ربط فيسبوك غير مُعد على السيرفر' });
        }
        logger.warn('facebook_exchange_missing_token', { botId, response: redactSensitive(exchangeErr.response?.data || { message: exchangeErr.message }) });
        return res.status(400).json({ message: 'فشل في جلب توكن طويل الأمد: ' + (exchangeErr.response?.data?.error?.message || 'غير معروف') });
      }
      pageId = facebookPageId;

      // تحديث البوت بالتوكن ومعرف الصفحة
      bot.facebookApiKey = longLivedToken;
      bot.facebookPageId = facebookPageId;

      // حقول فيسبوك المشترك فيها (زي النسخة القديمة)
      subscribedFields = [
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
        'feed'
      ].join(',');

      // الاشتراك في الـ Webhook Events لفيسبوك
      try {
        logger.info('bot_link_fb_subscribe_attempt', { botId, pageId, fields: subscribedFields });
        const subscriptionResponse = await axios.post(
          `https://graph.facebook.com/v20.0/${pageId}/subscribed_apps`,
          {
            subscribed_fields: subscribedFields,
            access_token: longLivedToken
          }
        );

        if (subscriptionResponse.data.success) {
          logger.info('bot_link_fb_subscribe_success', { botId, pageId });
        } else {
          logger.error('bot_link_fb_subscribe_failed', { botId, pageId, response: subscriptionResponse.data });
          return res.status(400).json({ message: 'فشل في الاشتراك في Webhook Events: ' + (subscriptionResponse.data.error?.message || 'غير معروف') });
        }
      } catch (err) {
        logger.error('bot_link_fb_subscribe_error', { botId, pageId, err: err.message, response: redactSensitive(err.response?.data) });
        return res.status(500).json({ message: 'خطأ أثناء الاشتراك في Webhook Events: ' + (err.response?.data?.error?.message || err.message) });
      }
    } else if (instagramApiKey && instagramPageId) {
      platform = 'instagram';
      longLivedToken = instagramApiKey;
      pageId = instagramPageId;

      // تحديث البوت بالتوكن ومعرف الصفحة
      bot.instagramApiKey = longLivedToken;
      bot.instagramPageId = instagramPageId;
    }

    await bot.save();

    logger.info('bot_link_social_success', { botId, platform, pageId });

    res.status(200).json({ message: `تم ربط صفحة ${platform} بنجاح` });
  } catch (err) {
    logger.error('bot_link_social_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في السيرفر: ' + err.message });
  }
};

// تبادل Instagram OAuth code بـ access token
exports.exchangeInstagramCode = async (req, res) => {
  try {
    const botId = req.params.id;
    const { code } = req.body;

    if (!code) {
      logger.warn('bot_exchange_code_missing', { botId });
      return res.status(400).json({ success: false, message: 'OAuth code مطلوب' });
    }

    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_exchange_code_not_found', { botId });
      return res.status(404).json({ success: false, message: 'البوت غير موجود' });
    }

    // التحقق من الصلاحيات
    if (req.user.role !== 'superadmin' && bot.userId.toString() !== req.user.userId.toString()) {
      logger.warn('bot_exchange_code_unauthorized', { botId, ownerId: bot.userId, requester: req.user.userId });
      return res.status(403).json({ success: false, message: 'غير مصرح لك بتعديل هذا البوت' });
    }

    // استخدام redirect_uri ثابت
    // Configurable for self-hosting; must match the URI registered in the Meta app.
    const baseUrl = (process.env.BASE_URL || 'https://zainbot.com').replace(/\/$/, '');
    const redirectUri = process.env.INSTAGRAM_REDIRECT_URI || `${baseUrl}/dashboard`;
    logger.info('instagram_exchange_redirect', { botId, redirectUri });
    logger.info('instagram_exchange_code', { botId });

    // تبادل الـ code بـ short-lived access token
    let tokenResponse;
    try {
      logger.info('instagram_exchange_request', { botId });
      tokenResponse = await axios.post('https://api.instagram.com/oauth/access_token', new URLSearchParams({
        client_id: '2288330081539329',
        client_secret: process.env.INSTAGRAM_APP_SECRET,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code: code,
      }), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });
    } catch (err) {
      logger.error('instagram_exchange_error', { botId, err: err.message, response: redactSensitive(err.response?.data) });
      throw err;
    }

    if (!tokenResponse.data.access_token || !tokenResponse.data.user_id) {
      logger.warn('instagram_exchange_missing_token', { botId, response: redactSensitive(tokenResponse.data) });
      return res.status(400).json({ success: false, message: 'فشل في جلب التوكن: ' + (tokenResponse.data.error_message || 'غير معروف') });
    }

    let shortLivedToken = tokenResponse.data.access_token;
    let userId = tokenResponse.data.user_id;

    logger.info('instagram_exchange_success', { botId, userId });

    // تحويل الـ short-lived token إلى long-lived token
    let longLivedTokenResponse;
    try {
      logger.info('instagram_exchange_long_request', { botId });
      longLivedTokenResponse = await axios.get('https://graph.instagram.com/access_token', {
        params: {
          grant_type: 'ig_exchange_token',
          client_secret: process.env.INSTAGRAM_APP_SECRET,
          access_token: shortLivedToken,
        },
      });
    } catch (err) {
      logger.error('instagram_exchange_long_error', { botId, err: err.message, response: redactSensitive(err.response?.data) });
      return res.status(500).json({ success: false, message: 'خطأ في جلب توكن طويل الأمد: ' + (err.response?.data?.error?.message || err.message) });
    }

    if (!longLivedTokenResponse.data.access_token) {
      logger.warn('instagram_exchange_long_missing_token', { botId, response: redactSensitive(longLivedTokenResponse.data) });
      return res.status(400).json({ success: false, message: 'فشل في جلب توكن طويل الأمد: ' + (longLivedTokenResponse.data.error?.message || 'غير معروف') });
    }

    const longLivedToken = longLivedTokenResponse.data.access_token;
    const expiresIn = longLivedTokenResponse.data.expires_in;

    logger.info('instagram_exchange_long_success', { botId, expiresIn });

    // جلب الـ user_id الصحيح باستخدام /me endpoint
    let instagramPageId;
    try {
      const userResponse = await axios.get(
        `https://graph.instagram.com/v22.0/me?fields=user_id,username&access_token=${longLivedToken}`
      );
      instagramPageId = userResponse.data.user_id;
      logger.info('instagram_page_fetch_success', { botId, instagramPageId });
    } catch (err) {
      logger.error('instagram_page_fetch_error', { botId, err: err.message, response: redactSensitive(err.response?.data) });
      return res.status(500).json({ success: false, message: 'خطأ في جلب معرف الصفحة: ' + (err.response?.data?.error?.message || err.message) });
    }

    // تحديث البوت بالتوكن الطويل الأمد ومعرف الحساب
    bot.instagramApiKey = longLivedToken;
    bot.instagramPageId = instagramPageId;
    bot.lastInstagramTokenRefresh = new Date();
    await bot.save();

    res.status(200).json({ success: true, message: 'تم ربط حساب الإنستجرام بنجاح' });
  } catch (err) {
    logger.error('instagram_exchange_final_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر: ' + err.message });
  }
};

// جلب إعدادات البوت العامة (مثل أوقات العمل)
exports.getSettings = async (req, res) => {
  try {
    const botId = req.params.id;
    logger.info('bot_settings_fetch_start', { botId });

    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_settings_not_found', { botId });
      return res.status(404).json({ success: false, message: 'البوت غير موجود' });
    }

    const settings = {
      messagingOptinsEnabled: bot.messagingOptinsEnabled,
      messageReactionsEnabled: bot.messageReactionsEnabled,
      messagingReferralsEnabled: bot.messagingReferralsEnabled,
      messageEditsEnabled: bot.messageEditsEnabled,
      inboxLabelsEnabled: bot.inboxLabelsEnabled,
      commentsRepliesEnabled: bot.commentsRepliesEnabled,
    };

    logger.info('bot_settings_fetch_success', { botId });
    res.status(200).json({ success: true, data: settings });
  } catch (err) {
    logger.error('bot_settings_fetch_error', { botId, err: err.message, stack: err.stack });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر' });
  }
};

// تحديث إعدادات البوت العامة
exports.updateSettings = async (req, res) => {
  try {
    const botId = req.params.id;
    const { messagingOptinsEnabled, messageReactionsEnabled, messagingReferralsEnabled, messageEditsEnabled, inboxLabelsEnabled, commentsRepliesEnabled } = req.body;

    logger.info('bot_settings_update_start', { botId, data: req.body });

    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_settings_update_not_found', { botId });
      return res.status(404).json({ success: false, message: 'البوت غير موجود' });
    }

    if (req.user.role !== 'superadmin' && bot.userId.toString() !== req.user.userId.toString()) {
      logger.warn('bot_settings_update_unauthorized', { botId, ownerId: bot.userId, requester: req.user.userId });
      return res.status(403).json({ success: false, message: 'غير مصرح لك بتعديل هذا البوت' });
    }

    // التحقق من القيم الـ Boolean
    const booleanFields = {
      messagingOptinsEnabled,
      messageReactionsEnabled,
      messagingReferralsEnabled,
      messageEditsEnabled,
      inboxLabelsEnabled,
      commentsRepliesEnabled,
    };

    let hasChanges = false;
    for (const [key, value] of Object.entries(booleanFields)) {
      if (value !== undefined) {
        if (typeof value !== 'boolean') {
          logger.warn('bot_settings_invalid_value', { botId, field: key, value });
          return res.status(400).json({ success: false, message: `القيمة ${key} يجب أن تكون true أو false` });
        }
        if (bot[key] !== value) {
          bot[key] = value;
          hasChanges = true;
        }
      }
    }

    // حفظ التغييرات فقط لو فيه تغييرات فعلية
    if (hasChanges) {
      await bot.save();
      logger.info('bot_settings_update_success', { botId });
    } else {
      logger.info('bot_settings_no_changes', { botId });
    }

    const updatedSettings = {
      messagingOptinsEnabled: bot.messagingOptinsEnabled,
      messageReactionsEnabled: bot.messageReactionsEnabled,
      messagingReferralsEnabled: bot.messagingReferralsEnabled,
      messageEditsEnabled: bot.messageEditsEnabled,
      inboxLabelsEnabled: bot.inboxLabelsEnabled,
      commentsRepliesEnabled: bot.commentsRepliesEnabled,
    };

    res.status(200).json({ success: true, data: updatedSettings });
  } catch (err) {
    logger.error('bot_settings_update_error', { botId, err: err.message, stack: err.stack });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر' });
  }
};

// جلب إعدادات الإنستجرام
exports.getInstagramSettings = async (req, res) => {
  try {
    const botId = req.params.id;
    logger.info('bot_instagram_settings_fetch_start', { botId });

    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_instagram_settings_not_found', { botId });
      return res.status(404).json({ success: false, message: 'البوت غير موجود' });
    }

    const instagramSettings = {
      instagramMessagingOptinsEnabled: bot.instagramMessagingOptinsEnabled,
      instagramMessageReactionsEnabled: bot.instagramMessageReactionsEnabled,
      instagramMessagingReferralsEnabled: bot.instagramMessagingReferralsEnabled,
      instagramMessageEditsEnabled: bot.instagramMessageEditsEnabled,
      instagramInboxLabelsEnabled: bot.instagramInboxLabelsEnabled,
      instagramCommentsRepliesEnabled: bot.instagramCommentsRepliesEnabled,
    };

    logger.info('bot_instagram_settings_fetch_success', { botId });
    res.status(200).json({ success: true, data: instagramSettings });
  } catch (err) {
    logger.error('bot_instagram_settings_fetch_error', { botId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر' });
  }
};

// تحديث إعدادات الإنستجرام
exports.updateInstagramSettings = async (req, res) => {
  try {
    const botId = req.params.id;
    const { instagramMessagingOptinsEnabled, instagramMessageReactionsEnabled, instagramMessagingReferralsEnabled, instagramMessageEditsEnabled, instagramInboxLabelsEnabled, instagramCommentsRepliesEnabled } = req.body;

    logger.info('bot_instagram_settings_update_start', { botId, data: req.body });

    const bot = await Bot.findById(botId);
    if (!bot) {
      logger.warn('bot_instagram_settings_update_not_found', { botId });
      return res.status(404).json({ success: false, message: 'البوت غير موجود' });
    }

    if (req.user.role !== 'superadmin' && bot.userId.toString() !== req.user.userId.toString()) {
      logger.warn('bot_instagram_settings_update_unauthorized', { botId, ownerId: bot.userId, requester: req.user.userId });
      return res.status(403).json({ success: false, message: 'غير مصرح لك بتعديل هذا البوت' });
    }

    // التحقق من القيم الـ Boolean
    const booleanFields = {
      instagramMessagingOptinsEnabled,
      instagramMessageReactionsEnabled,
      instagramMessagingReferralsEnabled,
      instagramMessageEditsEnabled,
      instagramInboxLabelsEnabled,
      instagramCommentsRepliesEnabled,
    };

    let hasChanges = false;
    for (const [key, value] of Object.entries(booleanFields)) {
      if (value !== undefined) {
        if (typeof value !== 'boolean') {
          logger.warn('bot_instagram_settings_invalid_value', { botId, field: key, value });
          return res.status(400).json({ success: false, message: `القيمة ${key} يجب أن تكون true أو false` });
        }
        if (bot[key] !== value) {
          bot[key] = value;
          hasChanges = true;
        }
      }
    }

    // حفظ التغييرات فقط لو فيه تغييرات فعلية
    if (hasChanges) {
      await bot.save();
      logger.info('bot_instagram_settings_update_success', { botId });
    } else {
      logger.info('bot_instagram_settings_no_changes', { botId });
    }

    const updatedInstagramSettings = {
      instagramMessagingOptinsEnabled: bot.instagramMessagingOptinsEnabled,
      instagramMessageReactionsEnabled: bot.instagramMessageReactionsEnabled,
      instagramMessagingReferralsEnabled: bot.instagramMessagingReferralsEnabled,
      instagramMessageEditsEnabled: bot.instagramMessageEditsEnabled,
      instagramInboxLabelsEnabled: bot.instagramInboxLabelsEnabled,
      instagramCommentsRepliesEnabled: bot.instagramCommentsRepliesEnabled,
    };

    res.status(200).json({ success: true, data: updatedInstagramSettings });
  } catch (err) {
    logger.error('bot_instagram_settings_update_error', { botId, err: err.message, stack: err.stack });
    res.status(500).json({ success: false, message: 'خطأ في السيرفر' });
  }
};
module.exports = exports;
