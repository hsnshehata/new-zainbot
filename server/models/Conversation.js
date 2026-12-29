const mongoose = require("mongoose");
const logger = require("../logger");

const messageSchema = new mongoose.Schema({
  role: { type: String, enum: ["user", "assistant"], required: true },
  content: { type: String, required: true },
  messageId: { type: String }, // Unique message ID from webhook
  timestamp: { type: Date, default: Date.now },
  // How the message arrived: 'text', 'voice' or 'image' for new messages.
  // Additive and nullable on purpose: documents written before this existed
  // simply have no value, nothing reads it yet, and no query, index or
  // validation depends on it. A voice note is transcribed before it is stored,
  // so without this the fact that it was audio is lost for good.
  source: { type: String, default: null },
});

const conversationSchema = new mongoose.Schema({
  botId: { type: mongoose.Schema.Types.ObjectId, ref: "Bot", required: true },
  userId: { type: String, required: true }, // Facebook user ID
  channel: { type: String, required: true }, // Add channel field
  username: { type: String },
  messages: [messageSchema],
  lastMessageAt: { type: Date, default: null },
  lastKnownPhone: { type: String, default: "" },
  lastKnownPhoneAt: { type: Date },
  pendingDraftAt: { type: Date },
  mutedUntil: { type: Date },
  mutedBy: { type: String },
  isHumanHandling: { type: Boolean, default: false },
  // Handoffs to support counted in this thread, and when the cap parked it.
  // handoffCappedAt is the "parked by the cap" marker: the pause then lasts
  // until a human clears isHumanHandling, not until a timer runs out.
  handoffCount: { type: Number, default: 0 },
  handoffCappedAt: { type: Date, default: null },
  // Answers the bot gave to the customer's own "how do I reach support"
  // question. They are not handoffs and never park the thread; the merchant is
  // told once when the customer has had to ask CONTACT_ANSWER_NOTICE_AT times.
  contactAnswerCount: { type: Number, default: 0 },
  contactAnswerNoticeAt: { type: Date, default: null },
  followUpSentAt: { type: Date },
  category: { type: String, trim: true, default: '' },
  labels: [{
    name: { type: String, trim: true, required: true },
    color: { type: String, trim: true, default: '#06b6d4' },
    timestamp: { type: Date, default: Date.now },
  }],
});

function toValidDateMs(value) {
  if (!(value instanceof Date) && Object.prototype.toString.call(value) !== "[object Date]") {
    return null;
  }
  const ms = value.getTime();
  return Number.isFinite(ms) ? ms : null;
}

const lastMessageAtHelpers = {
  computeNewestTimestamp(messages, currentLastMessageAt) {
    const currentMs = toValidDateMs(currentLastMessageAt);
    let bestMs = currentMs;

    if (Array.isArray(messages)) {
      for (const msg of messages) {
        const ms = toValidDateMs(msg && msg.timestamp);
        if (ms !== null && (bestMs === null || ms > bestMs)) {
          bestMs = ms;
        }
      }
    }

    if (bestMs !== null && (currentMs === null || bestMs > currentMs)) {
      return new Date(bestMs);
    }
    return null;
  },
};

// Keep lastMessageAt current whenever messages changes without ever being able
// to fail a conversation save.
conversationSchema.pre("save", function syncLastMessageAt() {
  try {
    if (!this.isModified("messages")) return;
    const nextLastMessageAt = lastMessageAtHelpers.computeNewestTimestamp(
      this.messages,
      this.lastMessageAt
    );
    const nextMs = toValidDateMs(nextLastMessageAt);
    if (nextMs !== null) {
      this.lastMessageAt = new Date(nextMs);
    }
  } catch (err) {
    try {
      logger.warn("conversation_last_message_at_sync_failed", {
        conversationId: this && this._id ? String(this._id) : undefined,
        err: err && err.message ? err.message : String(err),
      });
    } catch (_logErr) {
      // Never allow logging errors to abort a conversation save.
    }
  }
});

// إضافة Index على messages.timestamp لتسريع الـ Sort
conversationSchema.index({ "messages.timestamp": -1 });

// Index على botId — كل قراءات اللوحة (العدّ والإحصائيات) مفلترة به،
// وغيابه كان يجبر Mongo على فحص المجموعة كاملة في كل تحميل Overview
conversationSchema.index({ botId: 1 });

// Compound index for deploy 2 inbox sorting by newest message per bot.
//
// The inbox query filters on botId AND channel and sorts on (lastMessageAt, _id),
// because _id is the keyset tiebreaker. A sort can only be served by an index when
// the sort pattern is a prefix of the index, so { botId, lastMessageAt } cannot
// serve a sort that ends in _id: Mongo falls back to a blocking in-memory SORT.
// This index carries the two equality fields first and then the exact sort order,
// which is what keeps the sort out of memory. tests/inboxIndexPlan.test.js asserts
// the plan, not just the index's existence.
conversationSchema.index({ botId: 1, channel: 1, lastMessageAt: -1, _id: -1 });

// The inbox feed sorts on (lastMessageAt, updatedAt, _id): lastMessageAt is the
// activity order, and updatedAt then _id are the tie-breakers the feed has always
// used. A sort can only be served by an index whose key pattern it matches from the
// start, so the tie-breaker has to be in the index too, after the equality fields.
conversationSchema.index({ botId: 1, channel: 1, lastMessageAt: -1, updatedAt: -1, _id: -1 });

// Same feed sort without a channel filter, which is what an "all channels" inbox view
// asks for: channel sits between botId and lastMessageAt in the index above, so without
// an equality on channel the index order no longer matches the sort and Mongo falls back
// to buffering. This one keeps that view index-served too.
conversationSchema.index({ botId: 1, lastMessageAt: -1, updatedAt: -1, _id: -1 });

// إضافة unique index على messageId داخل messages
conversationSchema.index({ "messages.messageId": 1 }, { unique: true, sparse: true });

// التأكد إن المودل ما يتعرفش أكتر من مرة
const Conversation = mongoose.models.Conversation || mongoose.model("Conversation", conversationSchema);
Conversation._lastMessageAtHelpers = lastMessageAtHelpers;
module.exports = Conversation;
