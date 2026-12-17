const mongoose = require("mongoose");
const Conversation = require("../models/Conversation");
const logger = require('../logger');

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAILY_RANGE_DAYS = 3660;

function createBadRequestError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function parseDailyDateBound(rawValue, fieldName, { endOfDay = false } = {}) {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  if (Array.isArray(rawValue)) {
    throw createBadRequestError(`${fieldName} is invalid`);
  }
  const trimmed = String(rawValue).trim();
  if (!trimmed) {
    return null;
  }

  const dateOnlyMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number.parseInt(dateOnlyMatch[1], 10);
    const month = Number.parseInt(dateOnlyMatch[2], 10);
    const day = Number.parseInt(dateOnlyMatch[3], 10);
    const date = endOfDay
      ? new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999))
      : new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));

    if (
      date.getUTCFullYear() !== year
      || date.getUTCMonth() !== month - 1
      || date.getUTCDate() !== day
    ) {
      throw createBadRequestError(`${fieldName} is invalid`);
    }
    return date;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw createBadRequestError(`${fieldName} is invalid`);
  }
  return parsed;
}

function toUtcDayStartMs(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function buildDailyMessagesPipeline({ botId, start, end }) {
  const botFilter = mongoose.Types.ObjectId.isValid(botId)
    ? { $in: [new mongoose.Types.ObjectId(botId), String(botId)] }
    : String(botId);

  const timestampFilter = {};
  if (start) timestampFilter.$gte = start;
  if (end) timestampFilter.$lte = end;
  const hasTimestampFilter = Object.keys(timestampFilter).length > 0;

  const conversationMatch = { botId: botFilter };
  if (hasTimestampFilter) {
    // Pre-filter conversations to those with at least one message in the window
    // so MongoDB skips unwinding conversations outside the requested range.
    conversationMatch.messages = { $elemMatch: { timestamp: timestampFilter } };
  }

  const messageMatch = hasTimestampFilter
    ? { "messages.timestamp": timestampFilter }
    : { "messages.timestamp": { $type: "date" } };

  return [
    { $match: conversationMatch },
    { $unwind: "$messages" },
    { $match: messageMatch },
    // Inbound-only filter hook: insert `{ $match: { "messages.role": "user" } }`
    // as a single stage right here (after the message timestamp $match and before $group).
    {
      $group: {
        _id: {
          $dateToString: {
            format: "%Y-%m-%d",
            date: "$messages.timestamp",
            timezone: "UTC",
          },
        },
        count: { $sum: 1 },
      },
    },
    {
      $project: {
        _id: 0,
        date: "$_id",
        count: 1,
      },
    },
    { $sort: { date: 1 } },
  ];
}

function fillDailyDateRange(rows, start, end) {
  if (!start || !end) {
    return rows;
  }

  const startDayMs = toUtcDayStartMs(start);
  const endDayMs = toUtcDayStartMs(end);
  const countsByDate = new Map(rows.map((row) => [row.date, row.count]));
  const filled = [];

  for (let ms = startDayMs; ms <= endDayMs; ms += DAY_MS) {
    const date = new Date(ms).toISOString().slice(0, 10);
    filled.push({
      date,
      count: countsByDate.get(date) || 0,
    });
  }

  return filled;
}

// Get daily messages for a bot
exports.getDailyMessages = async (req, res) => {
  try {
    const { botId } = req.params;
    if (!botId) {
      return res.status(400).json({ message: "botId is required" });
    }

    const start = parseDailyDateBound(req.query.startDate, "startDate", { endOfDay: false });
    const end = parseDailyDateBound(req.query.endDate, "endDate", { endOfDay: true });

    if (start && end) {
      if (start.getTime() > end.getTime()) {
        throw createBadRequestError("startDate must be on or before endDate");
      }
      const totalDays = (toUtcDayStartMs(end) - toUtcDayStartMs(start)) / DAY_MS + 1;
      if (totalDays > MAX_DAILY_RANGE_DAYS) {
        throw createBadRequestError(`Date range exceeds maximum of ${MAX_DAILY_RANGE_DAYS} days`);
      }
    }

    const pipeline = buildDailyMessagesPipeline({ botId, start, end });
    const rows = await Conversation.aggregate(pipeline);
    const result = fillDailyDateRange(rows, start, end);

    return res.status(200).json(result);
  } catch (err) {
    if (err.statusCode === 400) {
      return res.status(400).json({ message: err.message });
    }
    logger.error('daily_messages_fetch_error', { botId: req.params.botId, err: err.message, stack: err.stack });
    return res.status(500).json({ message: "خطأ في السيرفر" });
  }
};

exports.buildDailyMessagesPipeline = buildDailyMessagesPipeline;

function parsePositiveInteger(value, fallback, maximum) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, maximum);
}

function parseOptionalDate(value, fieldName) {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    const error = new Error(`${fieldName} is invalid`);
    error.statusCode = 400;
    throw error;
  }
  return parsed;
}

async function fetchMessages({
  botId,
  channelType,
  startDate,
  endDate,
  page,
  limit,
}) {
  if (!botId || !channelType) {
    const error = new Error('معرف البوت أو القناة غير محدد.');
    error.statusCode = 400;
    throw error;
  }

  const normalizedPage = parsePositiveInteger(page, 1, 1_000_000);
  const normalizedLimit = parsePositiveInteger(limit, 20, 100);
  const parsedStartDate = parseOptionalDate(startDate, 'startDate');
  const parsedEndDate = parseOptionalDate(endDate, 'endDate');
  const query = { botId, channel: channelType };

  if (parsedStartDate || parsedEndDate) {
    query['messages.timestamp'] = {};
    if (parsedStartDate) query['messages.timestamp'].$gte = parsedStartDate;
    if (parsedEndDate) query['messages.timestamp'].$lte = parsedEndDate;
  }

  const skip = (normalizedPage - 1) * normalizedLimit;
  const [conversations, totalConversations] = await Promise.all([
    Conversation.find(query)
      .select('userId username messages')
      .sort({ 'messages.timestamp': -1 })
      .skip(skip)
      .limit(normalizedLimit)
      .lean(),
    Conversation.countDocuments(query),
  ]);

  return {
    conversations,
    totalConversations,
    currentPage: normalizedPage,
    totalPages: Math.ceil(totalConversations / normalizedLimit),
  };
}

// Get conversations for a bot
exports.getMessages = async (req, res) => {
  try {
    const result = await fetchMessages({
      botId: req.params.botId,
      channelType: req.query.type,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.status(200).json(result);
  } catch (err) {
    logger.error('messages_fetch_error', {
      botId: req.params.botId,
      channelType: req.query.type,
      err: err.message,
    });
    return res
      .status(err.statusCode || 500)
      .json({ message: err.statusCode === 400 ? err.message : 'خطأ في جلب المحادثات.' });
  }
};

exports.fetchMessages = fetchMessages;

// Delete a user's conversations
exports.deleteUserMessages = async (req, res) => {
  try {
    const botId = req.params.botId;
    const userId = req.params.userId;
    const channelType = req.query.type;

    if (!botId || !userId || !channelType) {
      return res.status(400).json({ message: "معرف البوت أو المستخدم أو القناة غير محدد." });
    }

    await Conversation.deleteMany({ botId, userId, channel: channelType });
    res.status(200).json({ message: "تم حذف محادثات المستخدم بنجاح." });
  } catch (error) {
    logger.error('messages_delete_user_error', {
      botId: req.params.botId,
      channelType: req.query.type,
      err: error.message,
    });
    res.status(500).json({ message: "خطأ في حذف المحادثات." });
  }
};

// Delete all conversations for a bot
exports.deleteAllMessages = async (req, res) => {
  try {
    const botId = req.params.botId;
    const channelType = req.query.type;

    if (!botId || !channelType) {
      return res.status(400).json({ message: "معرف البوت أو القناة غير محدد." });
    }

    await Conversation.deleteMany({ botId, channel: channelType });
    res.status(200).json({ message: "تم حذف جميع المحادثات بنجاح." });
  } catch (error) {
    logger.error('messages_delete_all_error', {
      botId: req.params.botId,
      channelType: req.query.type,
      err: error.message,
    });
    res.status(500).json({ message: "خطأ في السيرفر" });
  }
};
