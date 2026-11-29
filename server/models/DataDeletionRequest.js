const mongoose = require('mongoose');

// Meta "User Data Deletion Request" callback records (additive collection).
const schema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, index: true },
  provider: { type: String, default: 'meta' },
  metaUserId: { type: String, required: true, index: true },
  status: { type: String, enum: ['received', 'completed'], default: 'received' },
  deletedConversations: { type: Number, default: 0 },
  completedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

module.exports = mongoose.models.DataDeletionRequest || mongoose.model('DataDeletionRequest', schema);
