const mongoose = require('mongoose');

// One row per event a merchant could be told about, so the same event cannot be
// dispatched twice however many paths reach the dispatcher.
//
// The row is a claim, not a receipt: it is written before the send and released
// when the send fails, so a failure is retried rather than silently swallowed.
// status:
//   claimed - a dispatch is in flight (or died mid-flight); stale after CLAIM_TTL_MS
//   sent    - at least one recipient received it; never sent again
//   failed  - nothing reached a recipient; the next dispatch may take it over
const notificationDispatchSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    eventKey: { type: String, required: true },
    event: { type: String },
    status: { type: String, enum: ['claimed', 'sent', 'failed'], default: 'claimed' },
    attempts: { type: Number, default: 1 },
    claimedAt: { type: Date, default: Date.now },
    sentAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true }
);

notificationDispatchSchema.index({ user: 1, eventKey: 1 }, { unique: true });

module.exports = mongoose.model('NotificationDispatch', notificationDispatchSchema);
