// server/controllers/chatPageController.js

const { v4: uuidv4 } = require('uuid');
const mongoose = require('mongoose');
const ChatPage = require('../models/ChatPage');
const Bot = require('../models/Bot');
const axios = require('axios');
const FormData = require('form-data');
const logger = require('../logger');

// Load environment variables
require('dotenv').config();
const IMGBB_API_KEY = process.env.IMGBB_API_KEY;

// Function to upload image to imgbb using axios
async function uploadToImgbb(file) {
  try {
    const maxSizeInBytes = 32 * 1024 * 1024; // 32MB in bytes
    if (file.size > maxSizeInBytes) {
      throw new Error('حجم الصورة أكبر من الحد الأقصى المسموح (32 ميجابايت)');
    }

    const allowedTypes = ['image/png'];
    if (!allowedTypes.includes(file.mimetype)) {
      throw new Error('نوع الصورة غير مدعوم، يرجى رفع صورة بصيغة PNG');
    }

    const formData = new FormData();
    formData.append('image', file.buffer, file.originalname);
    formData.append('key', IMGBB_API_KEY);

    logger.info('imgbb_upload_start');
    const response = await axios.post('https://api.imgbb.com/1/upload', formData, {
      headers: {
        ...formData.getHeaders(),
      },
    });

    logger.info('imgbb_upload_response', { success: response.data?.success, status: response.status });

    if (response.status !== 200 || !response.data.success) {
      throw new Error(`فشل في رفع الصورة إلى imgbb: ${response.data.error?.message || 'خطأ غير معروف'}`);
    }

    return {
      imageUrl: response.data.data.url, // رابط الصورة الأصلي
      thumbUrl: response.data.data.thumb.url, // رابط الصورة المصغرة
      deleteUrl: response.data.data.delete_url,
    };
  } catch (err) {
    logger.error('imgbb_upload_error', { err: err.message, stack: err.stack });
    throw err;
  }
}

// Function to delete image from imgbb using axios
async function deleteFromImgbb(deleteUrl) {
  if (!deleteUrl) return;

  try {
    const response = await axios.delete(deleteUrl);
    if (response.status !== 200) {
      logger.warn('imgbb_delete_failed', { status: response.status, statusText: response.statusText });
    } else {
      logger.info('imgbb_delete_success');
    }
  } catch (err) {
    logger.error('imgbb_delete_error', { err: err.message, stack: err.stack });
  }
}

// Create a new chat page
exports.createChatPage = async (req, res) => {
  try {
    // Body userId is ignored: the page is always owned by the bot's tenant.
    const { botId, linkId } = req.body;
    if (!botId) {
      return res.status(400).json({ message: 'Bot ID is required' });
    }
    if (!mongoose.isValidObjectId(botId)) {
      return res.status(404).json({ message: 'Bot not found' });
    }

    // Ownership gate (mirrors botAccess.js): the bot must belong to the
    // caller — a direct (non-impersonating) superadmin keeps full access.
    // Unowned bots get 404 with zero side effects: no read, no provision.
    const callerUserId = req.user.userId;
    const isDirectSuperadmin = req.auth?.actorRole === 'superadmin'
      && !req.auth?.isImpersonating;
    const botDoc = await Bot.findOne(
      isDirectSuperadmin ? { _id: botId } : { _id: botId, userId: callerUserId }
    ).select('userId name');
    if (!botDoc) {
      return res.status(404).json({ message: 'Bot not found' });
    }

    // Tenant consistency: the page lives in the bot's owning tenant. For a
    // caller creating on their own bot that is the caller; a direct superadmin
    // creating for another tenant's bot provisions the page INTO that tenant —
    // never a caller-owned page casually bound to a foreign bot.
    const ownerUserId = botDoc.userId ? String(botDoc.userId) : callerUserId;

    // إذا المستخدم مدخلش linkId، هنولد UUID تلقائيًا ونظبطه عشان يكون مناسب
    let finalLinkId = linkId;
    if (!finalLinkId) {
      // نولد UUID ونزيل الفواصل منه
      const rawUuid = uuidv4().replace(/-/g, '');
      // ناخد أول 12 حرف بس عشان ميبقاش طويل أوي وفي نفس الوقت يفي بالشرط بتاع 4 أحرف على الأقل
      finalLinkId = rawUuid.substring(0, 12);
    }

    const existingPage = await ChatPage.findOne({ botId });
    if (existingPage) {
      const chatLink = `${process.env.APP_URL || 'https://zainbot.com'}/chat/${existingPage.linkId}`;
      return res.status(200).json({ link: chatLink, chatPageId: existingPage._id, exists: true });
    }

    // التحقق إذا كان الـ linkId موجود بالفعل
    const linkExists = await ChatPage.findOne({ linkId: finalLinkId });
    if (linkExists) {
      return res.status(400).json({ message: 'الرابط مستخدم بالفعل، يرجى اختيار رابط آخر' });
    }

    // Brand defaults mirror the retired GET auto-provision contract: a new
    // page starts from the branded dark chat theme with suggested questions
    // and image upload enabled, customizable afterwards.
    const chatPage = new ChatPage({
      userId: ownerUserId,
      botId,
      linkId: finalLinkId,
      title: botDoc.name || 'محادثة المبيعات الذكية',
      titleColor: '#ffffff',
      colors: {
        header: '#0F172A',
        titleColor: '#ffffff',
        outerBackgroundColor: '#0A0F1D',
        containerBackgroundColor: '#0F172A',
        chatAreaBackground: '#0B1329',
        userMessageBackground: '#06B6D4',
        userMessageTextColor: '#ffffff',
        botMessageBackground: '#1E293B',
        botMessageTextColor: '#F8FAFC',
        sendButtonColor: '#06B6D4',
        button: '#06B6D4',
        inputTextColor: '#ffffff',
      },
      suggestedQuestionsEnabled: true,
      suggestedQuestions: [
        'ما هي المنتجات والعروض المتوفرة؟',
        'كيف يمكنني تأكيد موعد أو طلب؟',
        'ما هي طرق الدفع والتوصيل المتاحة؟',
      ],
      imageUploadEnabled: true,
      headerHidden: false,
    });

    await chatPage.save();

    const chatLink = `${process.env.APP_URL || 'https://zainbot.com'}/chat/${finalLinkId}`;

    res.status(201).json({ link: chatLink, chatPageId: chatPage._id, exists: false });
  } catch (err) {
    logger.error('chat_page_create_error', { err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في إنشاء صفحة الدردشة' });
  }
};

// Update chat page settings
exports.updateChatPage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ message: 'Chat page not found' });
    }
    // Ownership scope (mirrors botAccess.js): callers only touch their own
    // pages; a direct (non-impersonating) superadmin keeps full access.
    const isDirectSuperadmin = req.auth?.actorRole === 'superadmin'
      && !req.auth?.isImpersonating;
    const chatPage = isDirectSuperadmin
      ? await ChatPage.findById(id)
      : await ChatPage.findOne({ _id: id, userId: req.user.userId });
    if (!chatPage) {
      return res.status(404).json({ message: 'Chat page not found' });
    }

    // حماية السجلات غير المتسقة: إذا كانت ملكية الصفحة لا تطابق مالك البوت،
    // يُرفض التعديل لغير السوبرأدمن المباشر بدل منح أي طرف تحكمًا في بيانات
    // طرف آخر، ويُسجل الحدث لمعالجة السجل بقرار صريح لاحقًا.
    const pageBot = await Bot.findById(chatPage.botId);
    const botOwnerId = pageBot?.userId ? String(pageBot.userId) : null;
    const pageOwnerId = chatPage.userId ? String(chatPage.userId) : null;
    if (!pageBot) {
      logger.warn('chat_page_orphan_bot', {
        chatPageId: String(chatPage._id),
        linkId: chatPage.linkId,
        botId: String(chatPage.botId),
        action: 'update',
      });
    }
    if (pageOwnerId && botOwnerId && pageOwnerId !== botOwnerId) {
      logger.warn('chat_page_owner_mismatch', {
        chatPageId: String(chatPage._id),
        linkId: chatPage.linkId,
        pageUserId: pageOwnerId,
        botId: String(chatPage.botId),
        botUserId: botOwnerId,
        action: 'update',
        callerUserId: String(req.user.userId),
      });
      if (!isDirectSuperadmin) {
        return res.status(403).json({ message: 'ملكية صفحة الدردشة غير متسقة مع مالك البوت؛ تواصل مع الدعم لمعالجتها' });
      }
    }

    const title = req.body.title !== undefined ? req.body.title : chatPage.title;
    const titleColor = req.body.titleColor !== undefined ? req.body.titleColor : chatPage.titleColor;
    
    let colors = chatPage.colors || {};
    if (req.body.colors) {
      if (typeof req.body.colors === 'object') {
        colors = { ...colors, ...req.body.colors };
      } else {
        try {
          colors = { ...colors, ...JSON.parse(req.body.colors) };
        } catch (e) {
          logger.warn('chat_page_parse_colors_error', { err: e.message });
        }
      }
    }

    let suggestedQuestionsEnabled = chatPage.suggestedQuestionsEnabled;
    if (req.body.suggestedQuestionsEnabled !== undefined) {
      suggestedQuestionsEnabled = req.body.suggestedQuestionsEnabled === true || req.body.suggestedQuestionsEnabled === 'true';
    }

    let suggestedQuestions = chatPage.suggestedQuestions || [];
    if (req.body.suggestedQuestions !== undefined) {
      if (Array.isArray(req.body.suggestedQuestions)) {
        suggestedQuestions = req.body.suggestedQuestions;
      } else if (typeof req.body.suggestedQuestions === 'string') {
        try {
          const parsed = JSON.parse(req.body.suggestedQuestions);
          if (Array.isArray(parsed)) suggestedQuestions = parsed;
          else suggestedQuestions = req.body.suggestedQuestions.split('\n').map(s => s.trim()).filter(Boolean);
        } catch (e) {
          suggestedQuestions = req.body.suggestedQuestions.split('\n').map(s => s.trim()).filter(Boolean);
        }
      }
    }

    let imageUploadEnabled = chatPage.imageUploadEnabled;
    if (req.body.imageUploadEnabled !== undefined) {
      imageUploadEnabled = req.body.imageUploadEnabled === true || req.body.imageUploadEnabled === 'true';
    }

    let headerHidden = chatPage.headerHidden;
    if (req.body.headerHidden !== undefined) {
      headerHidden = req.body.headerHidden === true || req.body.headerHidden === 'true';
    }

    let linkId = chatPage.linkId;
    if (req.body.linkId && req.body.linkId !== chatPage.linkId) {
      const newLinkId = req.body.linkId.toString().trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (newLinkId.length >= 3) {
        const linkExists = await ChatPage.findOne({ linkId: newLinkId, _id: { $ne: chatPage._id } });
        if (linkExists) {
          return res.status(400).json({ message: 'الرابط مستخدم بالفعل، يرجى اختيار رابط آخر' });
        }
        linkId = newLinkId;
      }
    }

    let logoUrl = chatPage.logoUrl;
    let logoDeleteUrl = chatPage.logoDeleteUrl;

    if (req.body.logoUrl !== undefined) {
      logoUrl = req.body.logoUrl ? String(req.body.logoUrl).trim() : '';
    }

    if (req.file) {
      try {
        if (logoDeleteUrl) {
          await deleteFromImgbb(logoDeleteUrl);
        }

        const uploadResult = await uploadToImgbb(req.file);
        logoUrl = uploadResult.imageUrl;
        logoDeleteUrl = uploadResult.deleteUrl;
      } catch (err) {
        return res.status(500).json({ message: `فشل في رفع الشعار: ${err.message}` });
      }
    }

    chatPage.title = title;
    chatPage.titleColor = titleColor;
    chatPage.colors = colors;
    chatPage.logoUrl = logoUrl;
    chatPage.logoDeleteUrl = logoDeleteUrl;
    chatPage.suggestedQuestionsEnabled = suggestedQuestionsEnabled;
    chatPage.suggestedQuestions = suggestedQuestions;
    chatPage.imageUploadEnabled = imageUploadEnabled;
    chatPage.headerHidden = headerHidden;
    chatPage.linkId = linkId;

    await chatPage.save();

    const updatedChatLink = `${process.env.APP_URL || 'https://zainbot.com'}/chat/${linkId}`;

    res.status(200).json({
      success: true,
      message: 'تم تحديث إعدادات صفحة الدردشة بنجاح',
      logoUrl: chatPage.logoUrl,
      colors: chatPage.colors,
      headerHidden: chatPage.headerHidden,
      link: updatedChatLink,
      linkId: chatPage.linkId,
      chatPageId: chatPage._id,
      title: chatPage.title,
      titleColor: chatPage.titleColor,
      suggestedQuestionsEnabled: chatPage.suggestedQuestionsEnabled,
      suggestedQuestions: chatPage.suggestedQuestions,
      imageUploadEnabled: chatPage.imageUploadEnabled,
    });
  } catch (err) {
    logger.error('chat_page_update_error', { chatPageId: req.params.id, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في تحديث إعدادات صفحة الدردشة' });
  }
};

// Get chat page settings by linkId
const { classifyChatPage, CHAT_PAGE_GONE, CHAT_PAGE_GONE_MESSAGE } = require('../lib/chatPageState');

exports.getChatPageByLinkId = async (req, res) => {
  try {
    const { linkId } = req.params;
    let chatPage = await ChatPage.findOne({ linkId }).populate('botId');
    if (!chatPage && mongoose.Types.ObjectId.isValid(linkId)) {
      chatPage = await ChatPage.findOne({ botId: linkId }).populate('botId') || await ChatPage.findById(linkId).populate('botId');
    }
    if (!chatPage) {
      // A link that never existed and a link whose page was removed look the
      // same to a visitor, and both should read as "this page is no longer
      // available" rather than as a load failure.
      return res.status(404).json({ code: CHAT_PAGE_GONE, message: CHAT_PAGE_GONE_MESSAGE });
    }
    // كشف سجلات غير متسقة: ملكية الصفحة لا تطابق مالك البوت. الخدمة العامة
    // لا تتوقف (روابط عملاء حية)، لكن يُسجل الحدث دائمًا للمعالجة.
    const pageOwnerId = chatPage.userId ? String(chatPage.userId) : null;
    const botOwnerId = chatPage.botId && chatPage.botId.userId ? String(chatPage.botId.userId) : null;
    const verdict = classifyChatPage(chatPage);
    if (verdict.state === 'gone') {
      // The page outlived its bot, or the owner archived the agent: the
      // conversation cannot work, so say so plainly instead of serving a chat
      // box that can never answer.
      logger.warn(chatPage.botId ? 'chat_page_archived_bot' : 'chat_page_orphan_bot', {
        chatPageId: String(chatPage._id),
        linkId: chatPage.linkId,
        botId: chatPage.botId ? String(chatPage.botId._id || chatPage.botId) : null,
        action: 'gone',
      });
      return res.status(verdict.status).json({ code: CHAT_PAGE_GONE, message: CHAT_PAGE_GONE_MESSAGE });
    }
    if (pageOwnerId && botOwnerId && pageOwnerId !== botOwnerId) {
      logger.warn('chat_page_owner_mismatch', {
        chatPageId: String(chatPage._id),
        linkId: chatPage.linkId,
        pageUserId: pageOwnerId,
        botId: chatPage.botId?._id ? String(chatPage.botId._id) : String(chatPage.botId),
        botUserId: botOwnerId,
        action: 'serve',
      });
    }
    res.status(200).json({
      title: chatPage.title,
      titleColor: chatPage.titleColor,
      colors: chatPage.colors,
      logoUrl: chatPage.logoUrl,
      suggestedQuestionsEnabled: chatPage.suggestedQuestionsEnabled,
      suggestedQuestions: chatPage.suggestedQuestions,
      imageUploadEnabled: chatPage.imageUploadEnabled,
      headerHidden: chatPage.headerHidden,
      botId: chatPage.botId?._id || chatPage.botId,
      linkId: chatPage.linkId,
      // A paused agent keeps its page: the visitor still sees the page and the
      // history, with the agent shown as unavailable. Only a gone page is an
      // error, and a paused agent must never be turned into one.
      agentPaused: verdict.agentPaused,
    });
  } catch (err) {
    logger.error('chat_page_fetch_error', { linkId: req.params.linkId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في جلب إعدادات صفحة الدردشة' });
  }
};

// Get chat page settings by botId
exports.getChatPageByBotId = async (req, res) => {
  try {
    const { botId } = req.params;
    if (!mongoose.isValidObjectId(botId)) {
      return res.status(404).json({ message: 'Bot not found' });
    }
    // Ownership gate (mirrors botAccess.js): the bot must belong to the
    // caller — a direct (non-impersonating) superadmin keeps full access.
    // Unowned bots get 404 with zero side effects: no read, no provision.
    const isDirectSuperadmin = req.auth?.actorRole === 'superadmin'
      && !req.auth?.isImpersonating;
    const accessibleBot = isDirectSuperadmin
      ? await Bot.exists({ _id: botId })
      : await Bot.exists({ _id: botId, userId: req.user.userId });
    if (!accessibleBot) {
      return res.status(404).json({ message: 'Bot not found' });
    }

    const chatPage = await ChatPage.findOne({ botId });

    // لا إنشاء تلقائي عند القراءة: إنشاء صفحة الدردشة إجراء مقصود ومصرّح عبر
    // POST /api/chat-page فقط. صفحة غير موجودة = 404 بلا أي آثار جانبية.
    if (!chatPage) {
      return res.status(404).json({ success: false, message: 'لا توجد صفحة دردشة لهذا البوت بعد' });
    }

    const chatLink = `${process.env.APP_URL || 'https://zainbot.com'}/chat/${chatPage.linkId}`;
    res.status(200).json({
      success: true,
      link: chatLink,
      linkId: chatPage.linkId,
      chatPageId: chatPage._id,
      title: chatPage.title,
      titleColor: chatPage.titleColor,
      colors: chatPage.colors,
      logoUrl: chatPage.logoUrl,
      suggestedQuestionsEnabled: chatPage.suggestedQuestionsEnabled,
      suggestedQuestions: chatPage.suggestedQuestions,
      imageUploadEnabled: chatPage.imageUploadEnabled,
      headerHidden: chatPage.headerHidden,
    });
  } catch (err) {
    logger.error('chat_page_fetch_by_bot_error', { botId: req.params.botId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في جلب إعدادات صفحة الدردشة' });
  }
};

// Public endpoint for the website widget: resolve a bot's chat link id only.
// Returns no configuration and no secrets - the same payload is already
// public through /api/chat-page/:linkId.
exports.getPublicLinkIdByBot = async (req, res) => {
  try {
    const { botId } = req.params;
    if (!botId || !mongoose.Types.ObjectId.isValid(botId)) {
      return res.status(400).json({ success: false, message: 'معرف البوت غير صالح' });
    }
    const chatPage = await ChatPage.findOne({ botId }).select('linkId').lean();
    if (!chatPage) {
      return res.status(404).json({ success: false, message: 'لا توجد صفحة دردشة لهذا البوت' });
    }
    res.status(200).json({ success: true, linkId: chatPage.linkId });
  } catch (err) {
    logger.error('chat_page_public_link_error', { botId: req.params?.botId, err: err.message, stack: err.stack });
    res.status(500).json({ success: false, message: 'خطأ في جلب رابط الدردشة' });
  }
};

// submitFeedback was removed: it was unreachable dead code whose payload
// shape could never satisfy the Feedback schema (missing type/userMessage).
// Live feedback flows through POST /api/feedback in server.js.

// Admin-only surface: chat pages whose owning user no longer matches the
// bot's tenant, plus pages pointing at deleted bots. Read-only reporting;
// repairs are explicit one-off operations, never automatic.
exports.getChatPageOwnershipIssues = async (req, res) => {
  try {
    const pages = await ChatPage.find({})
      .select('userId botId linkId title createdAt')
      .lean();
    const botIds = [...new Set(pages.map((page) => String(page.botId)))];
    const bots = await Bot.find({ _id: { $in: botIds } })
      .select('userId name archivedAt')
      .lean();
    const botById = new Map(bots.map((bot) => [String(bot._id), bot]));

    const mismatched = [];
    const orphans = [];
    for (const page of pages) {
      const bot = botById.get(String(page.botId));
      if (!bot) {
        orphans.push({
          pageId: page._id,
          linkId: page.linkId,
          title: page.title,
          pageUserId: page.userId,
          botId: page.botId,
          createdAt: page.createdAt,
        });
        continue;
      }
      if (String(bot.userId) !== String(page.userId)) {
        mismatched.push({
          pageId: page._id,
          linkId: page.linkId,
          title: page.title,
          pageUserId: page.userId,
          botId: page.botId,
          botUserId: bot.userId,
          botName: bot.name || null,
          createdAt: page.createdAt,
        });
      }
    }

    res.status(200).json({
      success: true,
      totalPages: pages.length,
      mismatched,
      orphans,
      counts: { mismatched: mismatched.length, orphans: orphans.length },
    });
  } catch (err) {
    logger.error('chat_page_ownership_issues_error', { err: err.message, stack: err.stack });
    res.status(500).json({ success: false, message: 'خطأ في فحص ملكية صفحات الدردشة' });
  }
};
