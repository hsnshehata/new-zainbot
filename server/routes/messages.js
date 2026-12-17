const express = require("express");
const { decryptChannelToken } = require('../services/channelTokenCrypto');
const mongoose = require("mongoose");
const router = express.Router();
const Conversation = require("../models/Conversation");
const Bot = require("../models/Bot");
const CopilotDraft = require("../models/CopilotDraft");
const authenticate = require("../middleware/authenticate");
const axios = require("axios");
const messagesController = require("../controllers/messagesController");
const logger = require("../logger");
const { describeGraphFailure, describeCaughtError } = require('../services/metaSendErrors');
const { getBotAccessFilter, loadAccessibleBot } = require("../middleware/botAccess");
const { deliverReply: deliverManualReply } = require("../services/channelDeliveryService");

// دالة لجلب اسم المستخدم من فيسبوك، إنستجرام، أو واتساب
async function getSocialUsername(userId, bot, platform) {
  try {
    let accessToken =
      platform === "facebook"
        ? decryptChannelToken(bot.facebookApiKey)
        : platform === "instagram"
        ? decryptChannelToken(bot.instagramApiKey)
        : decryptChannelToken(bot.whatsappApiKey);
    let apiUrl =
      platform === "facebook"
        ? "https://graph.facebook.com/v22.0"
        : platform === "instagram"
        ? "https://graph.instagram.com/v22.0"
        : "https://graph.whatsapp.com/v22.0";
    let attempt =
      platform === "facebook"
        ? "فيسبوك (المحاولة الأولى)"
        : platform === "instagram"
        ? "إنستجرام"
        : "واتساب";

    logger.info("social_username_lookup_started", {
      attempt,
      botId: bot._id,
      credentialAvailable: Boolean(accessToken),
    });

    if (!accessToken) {
      logger.error("❌ لم يتم العثور على access token", { attempt, botId: bot._id });
      if (platform === "facebook") {
        // جرب إنستجرام كمحاولة ثانية
        logger.info("📋 محاولة جلب الاسم باستخدام توكن إنستجرام كبديل...");
        accessToken = decryptChannelToken(bot.instagramApiKey);
        apiUrl = "https://graph.instagram.com/v22.0";
        attempt = "إنستجرام (المحاولة الثانية)";
        if (!accessToken) {
          logger.error("❌ لم يتم العثور على توكن إنستجرام أيضاً لهذا البوت", { botId: bot._id });
          return platform === "whatsapp"
            ? userId.replace("whatsapp_", "")
            : "مستخدم فيسبوك";
        }
      } else {
        return platform === "whatsapp"
          ? userId.replace("whatsapp_", "")
          : "مستخدم فيسبوك";
      }
    }

    // تنظيف المعرف
    let cleanUserId = userId.replace(
      /^(facebook_|facebook_comment_|instagram_|instagram_comment_|whatsapp_)/,
      ""
    );
    cleanUserId = cleanUserId.replace(/^comment_/, "");
    logger.info("📋 جلب اسم المستخدم", { userId, cleanUserId, attempt });

    // طلب جلب الاسم
    const requestUrl =
      platform === "whatsapp"
        ? `${apiUrl}/${bot.whatsappBusinessAccountId}/contacts`
        : `${apiUrl}/${cleanUserId}`;

    const requestParams =
      platform === "whatsapp"
        ? { phone_numbers: cleanUserId, access_token: accessToken }
        : { access_token: accessToken, fields: platform === "whatsapp" ? "phone_number" : "name" };

    let response;
    try {
      const res = await axios.get(requestUrl, { params: requestParams });
      response = res.data;
    } catch (err) {
      logger.error("❌ خطأ في طلب API لجلب الاسم", { cleanUserId, attempt, ...describeGraphFailure(err) });
      throw err;
    }

    if (response.error) {
      logger.error("❌ خطأ في استجابة API لجلب الاسم", {
        cleanUserId,
        attempt,
        ...describeGraphFailure({ data: response }),
      });
      if (platform === "facebook" && attempt === "فيسبوك (المحاولة الأولى)") {
        // جرب إنستجرام كمحاولة ثانية
        logger.info("📋 محاولة جلب الاسم باستخدام توكن إنستجرام كبديل...");
        accessToken = decryptChannelToken(bot.instagramApiKey);
        apiUrl = "https://graph.instagram.com/v22.0";
        attempt = "إنستجرام (المحاولة الثانية)";
        if (!accessToken) {
          logger.error("❌ لم يتم العثور على توكن إنستجرام لهذا البوت", { botId: bot._id });
          return "مستخدم فيسبوك";
        }

        let retryResponse;
        try {
          const res = await axios.get(`${apiUrl}/${cleanUserId}`, { params: { access_token: accessToken, fields: 'name' } });
          retryResponse = res.data;
        } catch (err) {
          logger.error("❌ خطأ في طلب API لجلب الاسم (محاولة ثانية)", { cleanUserId, attempt, ...describeGraphFailure(err) });
          return "مستخدم فيسبوك";
        }

        if (retryResponse.error) {
          logger.error("❌ خطأ في استجابة API لجلب الاسم (محاولة ثانية)", {
            cleanUserId,
            attempt,
            ...describeGraphFailure({ data: retryResponse }),
          });
          return "مستخدم فيسبوك";
        }
        logger.info("✅ تم جلب الاسم بنجاح (محاولة ثانية)", { cleanUserId, attempt, name: retryResponse.name });
        return retryResponse.name || "مستخدم فيسبوك";
      }
      return platform === "whatsapp" ? cleanUserId : "مستخدم فيسبوك";
    }

    logger.info("✅ تم جلب الاسم بنجاح", {
      cleanUserId,
      attempt,
      name: platform === "whatsapp" ? response.data?.[0]?.phone_number : response.name,
    });
    return platform === "whatsapp"
      ? response.data[0]?.phone_number || cleanUserId
      : response.name || "مستخدم فيسبوك";
  } catch (err) {
    logger.error("❌ خطأ في جلب اسم المستخدم", { userId, platform, ...describeGraphFailure(err) });
    return platform === "whatsapp"
      ? userId.replace("whatsapp_", "")
      : "مستخدم فيسبوك";
  }
}

function parseOptionalPositiveLimit(value) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.min(parsed, 100);
}

function isTruthyFlag(value) {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

function normalizeMessagePreview(m) {
  if (!m || typeof m !== "object") return null;
  const role = m.role || (m.sender === "user" ? "user" : "assistant");
  const content = m.content || m.text || m.message || "";
  return {
    _id: m._id,
    messageId: m.messageId,
    role,
    sender: role === "user" ? "user" : "bot",
    content,
    text: content,
    timestamp: m.timestamp || m.createdAt || null,
  };
}

const CONVERSATION_SUMMARY_PROJECT = Object.freeze({
  _id: 1,
  botId: 1,
  userId: 1,
  username: 1,
  channel: 1,
  updatedAt: 1,
  isHumanHandling: 1,
  category: 1,
  messageCount: {
    $cond: [{ $isArray: "$messages" }, { $size: "$messages" }, 0],
  },
  lastMessage: {
    $cond: [
      {
        $and: [
          { $isArray: "$messages" },
          { $gt: [{ $size: "$messages" }, 0] },
        ],
      },
      { $arrayElemAt: ["$messages", -1] },
      null,
    ],
  },
});

const CONVERSATION_SORT_TIMESTAMP_EXPR = Object.freeze({
  $cond: [
    {
      $and: [
        { $isArray: "$messages" },
        { $gt: [{ $size: "$messages" }, 0] },
      ],
    },
    { $max: "$messages.timestamp" },
    null,
  ],
});

function buildTwoSidedMessageConditions() {
  const nonEmptyContentOrText = {
    $or: [
      { content: /\S/ },
      { content: { $in: [null, ""] }, text: /\S/ },
    ],
  };
  return [
    {
      messages: {
        $elemMatch: {
          $and: [
            {
              $or: [
                { role: "user" },
                { role: { $in: [null, ""] }, sender: "user" },
              ],
            },
            nonEmptyContentOrText,
          ],
        },
      },
    },
    {
      messages: {
        $elemMatch: {
          $and: [
            {
              $or: [{ role: "assistant" }, { sender: "bot" }],
            },
            nonEmptyContentOrText,
          ],
        },
      },
    },
  ];
}

// Get conversation summaries by query param (expected by dashboard_new.js)
router.get("/conversations", authenticate, loadAccessibleBot, async (req, res) => {
  try {
    const botId = req.query.botId;
    if (!botId) {
      return res.status(400).json({ success: false, message: "botId parameter is required" });
    }

    const channelFilter =
      typeof req.query.channel === "string" ? req.query.channel.trim() : "";
    const hasTwoSided = isTruthyFlag(req.query.hasTwoSided);
    const requestedLimit = parseOptionalPositiveLimit(req.query.limit);

    // Find conversations matching either ObjectId or String representation
    const idFilters = mongoose.Types.ObjectId.isValid(botId)
      ? [{ botId: new mongoose.Types.ObjectId(botId) }, { botId: String(botId) }]
      : [{ botId: String(botId) }];

    const matchConditions = [{ $or: idFilters }];
    if (channelFilter) {
      matchConditions.push({ channel: channelFilter });
    }
    if (hasTwoSided) {
      matchConditions.push(...buildTwoSidedMessageConditions());
    }

    const matchFilter =
      matchConditions.length === 1 ? matchConditions[0] : { $and: matchConditions };

    const pipeline = [{ $match: matchFilter }];
    if (hasTwoSided && requestedLimit) {
      // Dedicated onboarding/existence check: short-circuit at the first match
      // without sorting all conversations or projecting full histories.
      pipeline.push({ $limit: requestedLimit });
      pipeline.push({ $project: CONVERSATION_SUMMARY_PROJECT });
    } else {
      // Project before sorting so MongoDB only sorts lightweight summaries
      // instead of buffering full message histories in memory.
      pipeline.push({
        $project: {
          ...CONVERSATION_SUMMARY_PROJECT,
          _sortTimestamp: CONVERSATION_SORT_TIMESTAMP_EXPR,
        },
      });
      pipeline.push({ $sort: { _sortTimestamp: -1, updatedAt: -1, _id: -1 } });
      if (requestedLimit) {
        pipeline.push({ $limit: requestedLimit });
      }
      pipeline.push({ $project: { _sortTimestamp: 0 } });
    }

    const conversations = await Conversation.aggregate(pipeline);

    // Enrich inbox conversations with active pending CopilotDrafts (best-effort)
    const pendingDraftByConv = new Map();
    if (conversations.length > 0 && !hasTwoSided) {
      try {
        const convIds = conversations.map((c) => c._id);
        const now = new Date();
        const pendingDrafts = await CopilotDraft.find({
          conversationId: { $in: convIds },
          status: "pending",
          expiresAt: { $gt: now },
        })
          .sort({ createdAt: -1 })
          .lean();
        for (const draft of pendingDrafts) {
          const key = String(draft.conversationId);
          if (!pendingDraftByConv.has(key)) {
            pendingDraftByConv.set(key, draft);
          }
        }
      } catch (draftErr) {
        logger.warn("conversations_pending_draft_enrich_failed", { err: draftErr?.message || String(draftErr) });
      }
    }

    const normalizedData = conversations.map((conv) => {
      const lastMessage = normalizeMessagePreview(conv.lastMessage);
      const pendingDraft = pendingDraftByConv.get(String(conv._id)) || null;
      const summary = {
        _id: conv._id,
        botId: conv.botId,
        userId: conv.userId,
        username: conv.username || "",
        channel: conv.channel,
        updatedAt: conv.updatedAt || (lastMessage ? lastMessage.timestamp : null),
        isHumanHandling: Boolean(conv.isHumanHandling),
        category: conv.category || "",
        messageCount: Number.isFinite(conv.messageCount) ? conv.messageCount : 0,
        lastMessage,
        pendingDraft,
        hasPendingDraft: Boolean(pendingDraft),
      };
      if (hasTwoSided) {
        summary.hasTwoSidedReply = true;
      }
      return summary;
    });

    res.status(200).json({
      success: true,
      data: normalizedData,
    });
  } catch (err) {
    logger.error("Error in get conversations route", { err });
    res.status(500).json({ success: false, message: "خطأ في السيرفر" });
  }
});

// Get conversations for a bot (using messagesController.getMessages)
router.get("/:botId", authenticate, loadAccessibleBot, async (req, res) => {
  try {
    const { botId } = req.params;
    const { type, startDate, endDate, page, limit } = req.query;
    const bot = req.bot;
    const result = await messagesController.fetchMessages({
      botId,
      channelType: type,
      startDate,
      endDate,
      page,
      limit,
    });

    // إذا كان هناك استجابة من getMessages، نعدل الـ conversations لإضافة الـ username
    const conversationsWithUsernames = await Promise.all(
      result.conversations.map(async (conv) => {
        let username = conv.username || conv.userId;
        if (!conv.username || conv.username === "مستخدم فيسبوك" || conv.username === "مستخدم إنستجرام") {
          if (type === "facebook" && decryptChannelToken(bot.facebookApiKey)) {
            username = await getSocialUsername(conv.userId, bot, "facebook");
          } else if (type === "instagram" && decryptChannelToken(bot.instagramApiKey)) {
            username = await getSocialUsername(conv.userId, bot, "instagram");
          } else if (type === "whatsapp" && bot.whatsappApiKey) {
            username = await getSocialUsername(conv.userId, bot, "whatsapp");
          }
          if (username !== conv.username) {
            conv.username = username;
            await Conversation.findByIdAndUpdate(conv._id, { username });
          }
        }
        return { ...conv, username };
      })
    );

    return res.status(200).json({
      conversations: conversationsWithUsernames,
      totalConversations: result.totalConversations,
      currentPage: result.currentPage,
      totalPages: result.totalPages,
    });
  } catch (err) {
    logger.error("Error fetching conversations", { err: err.message });
    return res
      .status(err.statusCode || 500)
      .json({ message: err.statusCode === 400 ? err.message : "خطأ في السيرفر" });
  }
});

// Get daily messages for a bot
router.get("/daily/:botId", authenticate, loadAccessibleBot, messagesController.getDailyMessages);

// Get social user name
router.get("/social-user/:userId", authenticate, loadAccessibleBot, async (req, res) => {
  try {
    const { userId } = req.params;
    const { botId, platform } = req.query;

    if (!botId || !platform) {
      throw new Error("يرجى تحديد botId وplatform في الطلب");
    }

    if (!["facebook", "instagram", "whatsapp"].includes(platform)) {
      throw new Error("المنصة يجب أن تكون facebook، instagram، أو whatsapp");
    }

    const bot = req.bot;

    const username = await getSocialUsername(userId, bot, platform);
    res.status(200).json({ name: username });
  } catch (err) {
    logger.error("Error fetching social user", { name: err && err.name, ...describeGraphFailure(err) });
    res.status(500).json({ message: "خطأ في جلب اسم المستخدم" });
  }
});

// Delete a single message
router.delete(
  "/delete-message/:botId/:userId/:messageId",
  authenticate,
  loadAccessibleBot,
  async (req, res) => {
    try {
      const { botId, userId, messageId } = req.params;
      const { type } = req.query;

      const query = { botId, userId };
      if (type) query.channel = type;

      const conversation = await Conversation.findOne(query);
      if (!conversation) {
        return res.status(404).json({ message: "المحادثة غير موجودة" });
      }

      conversation.messages = conversation.messages.filter(
        (msg) => msg._id.toString() !== messageId
      );
      await conversation.save();

      res.status(200).json({ message: "تم حذف الرسالة بنجاح" });
    } catch (err) {
      logger.error("Error deleting message", { err });
      res.status(500).json({ message: "خطأ في السيرفر" });
    }
  }
);

// Delete a single conversation by conversationId
router.delete(
  "/delete-conversation/:botId/:conversationId",
  authenticate,
  loadAccessibleBot,
  async (req, res) => {
    try {
      const { botId, conversationId } = req.params;

      const result = await Conversation.deleteOne({ botId, _id: conversationId });
      if (result.deletedCount === 0) {
        return res.status(404).json({ message: "المحادثة غير موجودة" });
      }

      res.status(200).json({ message: "تم حذف المحادثة بنجاح" });
    } catch (err) {
      logger.error("Error deleting conversation", { err });
      res.status(500).json({ message: "خطأ في السيرفر" });
    }
  }
);

// Delete a user's conversations
router.delete("/delete-user/:botId/:userId", authenticate, loadAccessibleBot, messagesController.deleteUserMessages);

// Delete all conversations for a bot
router.delete("/delete-all/:botId", authenticate, loadAccessibleBot, messagesController.deleteAllMessages);

// Download all messages
router.get("/download/:botId", authenticate, loadAccessibleBot, async (req, res) => {
  try {
    const { botId } = req.params;
    const { type } = req.query;

    const query = { botId };
    if (type) query.channel = type;

    const conversations = await Conversation.find(query);
    let textContent = "";

    for (const conv of conversations) {
      textContent += `User ID: ${conv.userId}\n`;
      conv.messages.forEach((msg) => {
        textContent += `${
          msg.role === "user" ? "User" : "Bot"
        } (${new Date(msg.timestamp).toLocaleString("ar-EG")}): ${msg.content}\n`;
      });
      textContent += "-------------------------\n";
    }

    res.set("Content-Type", "text/plain");
    res.send(textContent);
  } catch (err) {
    logger.error("Error downloading messages", { err });
    res.status(500).json({ message: "خطأ في السيرفر" });
  }
});

// مسار التبديل بين الرد الآلي والتفاعل البشري (Human Handoff)
router.patch("/conversations/:id/handoff", authenticate, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: "المحادثة غير موجودة" });
    }
    const { isHumanHandling } = req.body;
    const conversation = await Conversation.findById(req.params.id);
    if (!conversation) {
      return res.status(404).json({ success: false, message: "المحادثة غير موجودة" });
    }
    const accessibleBot = await Bot.exists(getBotAccessFilter(req, conversation.botId));
    if (!accessibleBot) {
      return res.status(404).json({ success: false, message: "المحادثة غير موجودة" });
    }
    conversation.isHumanHandling = Boolean(isHumanHandling);
    await conversation.save();
    res.json({ success: true, isHumanHandling: conversation.isHumanHandling });
  } catch (err) {
    logger.error("Error updating human handoff", { err });
    res.status(500).json({ success: false, message: "خطأ في تعديل حالة المحادثة" });
  }
});

// الرد اليدوي من موحد الرسائل (Take-over)
router.post("/reply", authenticate, async (req, res) => {
  try {
    const { conversationId, content } = req.body || {};
    const text = typeof content === "string" ? content.trim() : "";
    if (!conversationId || !text) {
      return res.status(400).json({ success: false, message: "conversationId و content مطلوبان" });
    }
    if (text.length > 4000) {
      return res.status(400).json({ success: false, message: "الرسالة طويلة جداً" });
    }
    if (!mongoose.isValidObjectId(conversationId)) {
      return res.status(404).json({ success: false, message: "المحادثة غير موجودة" });
    }

    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      return res.status(404).json({ success: false, message: "المحادثة غير موجودة" });
    }
    const accessibleBot = await Bot.exists(getBotAccessFilter(req, conversation.botId));
    if (!accessibleBot) {
      return res.status(404).json({ success: false, message: "المحادثة غير موجودة" });
    }

    let delivered = false;
    try {
      delivered = await deliverManualReply(conversation, text);
    } catch (err) {
      logger.error("manual_reply_delivery_failed", {
        conversationId,
        channel: conversation.channel,
        ...describeCaughtError(err),
      });
    }

    conversation.messages.push({
      role: "assistant",
      content: text,
      messageId: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      timestamp: new Date(),
    });
    conversation.isHumanHandling = true;
    await conversation.save();

    return res.status(200).json({ success: true, delivered });
  } catch (err) {
    logger.error("manual_reply_error", describeCaughtError(err));
    return res.status(500).json({ success: false, message: "خطأ في إرسال الرد" });
  }
});

module.exports = router;
