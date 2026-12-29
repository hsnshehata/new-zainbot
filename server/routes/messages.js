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
const { resetHandoffCap } = require('../services/handoffCap');

const SOCIAL_USERNAME_PLACEHOLDERS = new Set(["مستخدم فيسبوك", "مستخدم إنستجرام"]);
const ENRICH_MAX_PER_REQUEST = 5;
const ENRICH_CONCURRENCY = 3;
const ENRICH_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const ENRICH_COOLDOWN_MAX_ENTRIES = 1000;

// Short-lived, bounded, self-expiring in-memory cooldown for failed or
// placeholder-only username lookups. Keyed by `${botId}:${platform}:${convId}`
// -> expiry timestamp (ms). No background timers; expired entries purge lazily.
const usernameLookupCooldown = new Map();

function isPlaceholderUsername(username) {
  return !username || SOCIAL_USERNAME_PLACEHOLDERS.has(username);
}

function getCooldownKey(bot, platform, conv) {
  const botKey = bot && bot._id ? String(bot._id) : "";
  const convKey = conv && conv._id ? String(conv._id) : String((conv && conv.userId) || "");
  return `${botKey}:${platform}:${convKey}`;
}

function isInFailureCooldown(key, now = Date.now()) {
  const expiresAt = usernameLookupCooldown.get(key);
  if (expiresAt === undefined) return false;
  if (expiresAt <= now) {
    usernameLookupCooldown.delete(key);
    return false;
  }
  return true;
}

function recordFailureCooldown(key, now = Date.now(), ttlMs = ENRICH_FAILURE_COOLDOWN_MS) {
  usernameLookupCooldown.delete(key);
  if (usernameLookupCooldown.size >= ENRICH_COOLDOWN_MAX_ENTRIES) {
    for (const [k, exp] of usernameLookupCooldown) {
      if (exp <= now) {
        usernameLookupCooldown.delete(k);
      }
    }
    while (usernameLookupCooldown.size >= ENRICH_COOLDOWN_MAX_ENTRIES) {
      const oldestKey = usernameLookupCooldown.keys().next().value;
      if (oldestKey === undefined) break;
      usernameLookupCooldown.delete(oldestKey);
    }
  }
  usernameLookupCooldown.set(key, now + ttlMs);
}

function resolveLookupPlatform(type, bot) {
  if (!bot) return null;
  if (type === "facebook" && decryptChannelToken(bot.facebookApiKey)) {
    return "facebook";
  }
  if (type === "instagram" && decryptChannelToken(bot.instagramApiKey)) {
    return "instagram";
  }
  if (type === "whatsapp" && decryptChannelToken(bot.whatsappApiKey)) {
    return "whatsapp";
  }
  return null;
}

async function runWithConcurrency(items, concurrency, worker) {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

// دالة داخلية لجلب اسم المستخدم مع إرجاع حالة النجاح/الفشل
async function lookupSocialUsername(userId, bot, platform) {
  const fallback =
    platform === "whatsapp"
      ? userId.replace("whatsapp_", "")
      : "مستخدم فيسبوك";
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
          return { username: fallback, ok: false };
        }
      } else {
        return { username: fallback, ok: false };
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

    if (response && response.error) {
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
          return { username: "مستخدم فيسبوك", ok: false };
        }

        let retryResponse;
        try {
          const res = await axios.get(`${apiUrl}/${cleanUserId}`, { params: { access_token: accessToken, fields: 'name' } });
          retryResponse = res.data;
        } catch (err) {
          logger.error("❌ خطأ في طلب API لجلب الاسم (محاولة ثانية)", { cleanUserId, attempt, ...describeGraphFailure(err) });
          return { username: "مستخدم فيسبوك", ok: false };
        }

        if (retryResponse && retryResponse.error) {
          logger.error("❌ خطأ في استجابة API لجلب الاسم (محاولة ثانية)", {
            cleanUserId,
            attempt,
            ...describeGraphFailure({ data: retryResponse }),
          });
          return { username: "مستخدم فيسبوك", ok: false };
        }
        const retryName = typeof retryResponse?.name === "string" ? retryResponse.name.trim() : "";
        logger.info("✅ تم جلب الاسم بنجاح (محاولة ثانية)", { cleanUserId, attempt, name: retryResponse?.name });
        if (retryName) {
          return { username: retryName, ok: true };
        }
        return { username: "مستخدم فيسبوك", ok: false };
      }
      return { username: platform === "whatsapp" ? cleanUserId : "مستخدم فيسبوك", ok: false };
    }

    const rawResolved =
      platform === "whatsapp"
        ? response?.data?.[0]?.phone_number
        : response?.name;
    const resolvedName = typeof rawResolved === "string" ? rawResolved.trim() : "";
    logger.info("✅ تم جلب الاسم بنجاح", {
      cleanUserId,
      attempt,
      name: rawResolved,
    });
    if (resolvedName) {
      return { username: resolvedName, ok: true };
    }
    return { username: platform === "whatsapp" ? cleanUserId : "مستخدم فيسبوك", ok: false };
  } catch (err) {
    logger.error("❌ خطأ في جلب اسم المستخدم", { userId, platform, ...describeGraphFailure(err) });
    return { username: fallback, ok: false };
  }
}

// دالة لجلب اسم المستخدم من فيسبوك، إنستجرام، أو واتساب
async function getSocialUsername(userId, bot, platform) {
  const { username } = await lookupSocialUsername(userId, bot, platform);
  return username;
}

async function enrichConversationUsernames(conversations, bot, type) {
  const platform = resolveLookupPlatform(type, bot);
  const now = Date.now();

  const toEnrich = [];
  if (platform) {
    for (let i = 0; i < conversations.length && toEnrich.length < ENRICH_MAX_PER_REQUEST; i++) {
      const conv = conversations[i];
      if (!isPlaceholderUsername(conv.username)) continue;
      const cooldownKey = getCooldownKey(bot, platform, conv);
      if (isInFailureCooldown(cooldownKey, now)) continue;
      toEnrich.push({ index: i, conv, cooldownKey });
    }
  }

  const resolvedByIndex = new Map();
  const bulkOps = [];

  if (toEnrich.length > 0) {
    const outcomes = await runWithConcurrency(
      toEnrich,
      ENRICH_CONCURRENCY,
      async (item) => {
        const lookup = await lookupSocialUsername(item.conv.userId, bot, platform);
        return { item, lookup };
      }
    );

    const completedAt = Date.now();
    for (const { item, lookup } of outcomes) {
      const { index, conv, cooldownKey } = item;
      const resolved = lookup && lookup.ok ? lookup.username : null;
      const usable =
        Boolean(resolved) &&
        !isPlaceholderUsername(resolved) &&
        resolved !== conv.username;

      if (usable) {
        resolvedByIndex.set(index, resolved);
        if (conv._id) {
          bulkOps.push({
            updateOne: {
              filter: { _id: conv._id },
              update: { $set: { username: resolved } },
            },
          });
        }
      } else {
        recordFailureCooldown(cooldownKey, completedAt);
      }
    }

    if (bulkOps.length > 0) {
      try {
        await Conversation.bulkWrite(bulkOps, { ordered: false });
      } catch (writeErr) {
        logger.warn("conversation_username_bulk_write_failed", {
          botId: bot && bot._id,
          count: bulkOps.length,
          ...describeCaughtError(writeErr),
        });
      }
    }
  }

  return conversations.map((conv, index) => {
    const resolved = resolvedByIndex.get(index);
    const username = resolved || conv.username || conv.userId;
    return { ...conv, username };
  });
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
  // The keyset cursor is built from (lastMessageAt, _id), so the summary has
  // to carry the sort key as well as the row itself.
  lastMessageAt: 1,
  botId: 1,
  userId: 1,
  username: 1,
  channel: 1,
  updatedAt: 1,
  isHumanHandling: 1,
  // The cap parks a thread without claiming a human took over, so the inbox
  // needs both fields to tell "handed to a person" from "bot stopped, nobody
  // picked it up".
  handoffCappedAt: 1,
  handoffCount: 1,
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

// The inbox feed is the read the merchant actually sees, and it used to compute a
// per-conversation timestamp (max of messages.timestamp) inside the pipeline and then
// sort on that computed field. No index can serve a sort on a computed value, so every
// feed load buffered the bot's whole conversation list to order it.
//
// With lastMessageAt stored and maintained (deploy 1 plus the backfill), the same order
// comes from a stored field, and { botId, channel, lastMessageAt, updatedAt, _id } serves
// the sort directly. The sort has to run before the $project for that to work, and the
// tie-breakers stay exactly as they were: updatedAt then _id.
const INBOX_SORT_BY_LAST_MESSAGE_AT = process.env.INBOX_LAST_MESSAGE_AT_SORT === 'on';

function buildConversationSummariesPipeline({
  matchFilter,
  hasTwoSided = false,
  requestedLimit = null,
  sortByLastMessageAt = false,
} = {}) {
  const pipeline = [{ $match: matchFilter }];

  if (hasTwoSided && requestedLimit) {
    // Dedicated onboarding/existence check: short-circuit at the first match
    // without sorting all conversations or projecting full histories.
    pipeline.push({ $limit: requestedLimit });
    pipeline.push({ $project: CONVERSATION_SUMMARY_PROJECT });
    return pipeline;
  }

  if (sortByLastMessageAt) {
    pipeline.push({ $sort: { lastMessageAt: -1, updatedAt: -1, _id: -1 } });
    if (requestedLimit) {
      pipeline.push({ $limit: requestedLimit });
    }
    pipeline.push({ $project: CONVERSATION_SUMMARY_PROJECT });
    return pipeline;
  }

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
  return pipeline;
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
    // Point 5: the feed pages by keyset, not by offset. The cursor carries the
    // sort key of the last row the caller already has, so the next page starts
    // exactly there and the query stays on the lastMessageAt index.
    const rawCursor = typeof req.query.cursor === "string" ? req.query.cursor.trim() : "";
    let cursorKey = null;
    if (rawCursor) {
      if (!INBOX_SORT_BY_LAST_MESSAGE_AT) {
        return res.status(400).json({ success: false, code: "cursor_requires_last_message_at_sort" });
      }
      try {
        cursorKey = messagesController.decodeInboxCursor(rawCursor);
      } catch (cursorErr) {
        return res.status(400).json({ success: false, code: "cursor_invalid" });
      }
    }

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

    let matchFilter =
      matchConditions.length === 1 ? matchConditions[0] : { $and: matchConditions };
    if (cursorKey) {
      matchFilter = {
        $and: [
          matchFilter,
          {
            $or: [
              { lastMessageAt: { $lt: cursorKey.lastMessageAt } },
              { lastMessageAt: cursorKey.lastMessageAt, _id: { $lt: cursorKey.id } },
            ],
          },
        ],
      };
    }

    // The onboarding/existence probe (hasTwoSided) is not a page: it keeps its
    // exact $limit. Only the feed asks for one extra row, which is how it knows
    // another page exists without a count query.
    const paged = Boolean(requestedLimit) && !hasTwoSided;
    const pipeline = buildConversationSummariesPipeline({
      matchFilter,
      hasTwoSided,
      requestedLimit: paged ? requestedLimit + 1 : requestedLimit,
      sortByLastMessageAt: INBOX_SORT_BY_LAST_MESSAGE_AT,
    });

    const fetched = await Conversation.aggregate(pipeline);
    const hasMore = paged && fetched.length > requestedLimit;
    const conversations = hasMore ? fetched.slice(0, requestedLimit) : fetched;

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
        handoffCappedAt: conv.handoffCappedAt || null,
        handoffCount: Number.isFinite(conv.handoffCount) ? conv.handoffCount : 0,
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

    const lastRow = conversations[conversations.length - 1];
    const nextCursor = hasMore && lastRow && lastRow.lastMessageAt && lastRow._id
      ? messagesController.encodeInboxCursor({
        lastMessageAt: new Date(lastRow.lastMessageAt),
        id: lastRow._id,
      })
      : null;

    res.status(200).json({
      success: true,
      data: normalizedData,
      hasMore,
      nextCursor,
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
    const { type, startDate, endDate, page, limit, cursor } = req.query;
    const bot = req.bot;
    const result = await messagesController.fetchMessages({
      botId,
      channelType: type,
      startDate,
      endDate,
      page,
      limit,
      cursor,
      sortByLastMessageAt: process.env.INBOX_LAST_MESSAGE_AT_SORT === 'on',
    });

    // Enrich a bounded batch of missing/placeholder usernames with limited concurrency
    // and persist any resolved names in a single bulkWrite.
    const conversationsWithUsernames = await enrichConversationUsernames(
      result.conversations,
      bot,
      type
    );

    return res.status(200).json({
      conversations: conversationsWithUsernames,
      totalConversations: result.totalConversations,
      currentPage: result.currentPage,
      totalPages: result.totalPages,
      hasMore: result.hasMore === true,
      nextCursor: result.nextCursor || null,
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
    if (!conversation.isHumanHandling) {
      // A person releasing the thread is also the end of a cap park: the bot
      // may reply again, and a later loop can park the thread once more.
      resetHandoffCap(conversation);
    }
    await conversation.save();
    res.json({
      success: true,
      isHumanHandling: conversation.isHumanHandling,
      handoffCappedAt: conversation.handoffCappedAt || null,
    });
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

router._usernameEnrichment = {
  ENRICH_MAX_PER_REQUEST,
  ENRICH_CONCURRENCY,
  ENRICH_FAILURE_COOLDOWN_MS,
  ENRICH_COOLDOWN_MAX_ENTRIES,
  cooldownMap: usernameLookupCooldown,
  clearCooldown: () => usernameLookupCooldown.clear(),
  isInFailureCooldown,
  recordFailureCooldown,
};

router.buildConversationSummariesPipeline = buildConversationSummariesPipeline;
router.INBOX_SORT_BY_LAST_MESSAGE_AT = INBOX_SORT_BY_LAST_MESSAGE_AT;

module.exports = router;
