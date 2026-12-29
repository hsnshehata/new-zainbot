const Conversation = require('../models/Conversation');
const { decryptChannelToken } = require('../services/channelTokenCrypto');
const Bot = require('../models/Bot');
const axios = require('axios');
const { processMessage } = require('../botEngine');
const logger = require('../logger');
const { buildReactionReply, persistSentReply } = require('../utils/reactionReply');
const { describeGraphFailure, describeCaughtError } = require('../services/metaSendErrors');
const { recordHandoff } = require('../services/handoffCap');

// Counts a handoff to support in the reply the bot just sent. Wrapped so a
// counting failure can never undo a reply that already went out.
async function noteBotReplyHandoff(bot, conversation, replyText, customerMessage) {
  try {
    return await recordHandoff({ bot, conversation, replyText, customerMessage });
  } catch (err) {
    logger.warn('handoff_cap_hook_failed', { botId: bot && String(bot._id), err: err && err.message });
    return { counted: false, capped: false };
  }
}

// The cap parks the thread; the customer gets one closing message instead of
// silence. Sent after the reply that hit the cap.
async function sendHandoffCapNotice(bot, recipientId, handoff) {
  if (!handoff || !handoff.capped || !handoff.customerNotice) return;
  try {
    await sendMessage(recipientId, handoff.customerNotice, decryptChannelToken(bot.instagramApiKey));
    logger.info('handoff_cap_notice_sent', { botId: String(bot._id) });
  } catch (err) {
    logger.warn('handoff_cap_notice_send_failed', { botId: String(bot._id), ...describeGraphFailure(err) });
  }
}

// دالة لجلب اسم المستخدم من إنستجرام
const getInstagramUsername = async (userId, accessToken) => {
  try {
    const cleanUserId = userId.replace(/^(instagram_|instagram_comment_)/, '');
    logger.info('ig_get_username_attempt', { userId: cleanUserId });
    const response = await axios.get(
      `https://graph.instagram.com/v22.0/${cleanUserId}?fields=name&access_token=${accessToken}`
    );
    if (response.data.name) {
      logger.info('ig_get_username_success', { userId: cleanUserId });
      return response.data.name;
    }
    logger.warn('ig_get_username_no_name', { userId: cleanUserId });
    return cleanUserId;
  } catch (err) {
    logger.error('ig_get_username_error', { userId, ...describeGraphFailure(err) });
    return userId.replace(/^(instagram_|instagram_comment_)/, '');
  }
};

// التحقق من صلاحية التوكن
const validateAccessToken = async (accessToken) => {
  try {
    const response = await axios.get(
      `https://graph.instagram.com/v20.0/me?fields=id&access_token=${accessToken}`
    );
    if (response.data.id) {
      logger.info('ig_token_valid');
      return true;
    }
    return false;
  } catch (err) {
    logger.error('ig_token_invalid', describeGraphFailure(err));
    return false;
  }
};

// إرسال رسالة عبر Instagram API
const sendMessage = async (recipientId, messageText, accessToken) => {
  try {
    const url = `https://graph.instagram.com/v20.0/me/messages?access_token=${accessToken}`;
    const payload = { recipient: { id: recipientId }, message: { text: messageText } };
    const res = await axios.post(url, payload);
    if (res.status < 200 || res.status >= 300) {
      const body = res.data;
      logger.error('ig_send_message_failed', describeGraphFailure(res));
      if (body?.error?.error_subcode === 2534014) {
        logger.warn('ig_send_message_user_unavailable', { recipientId });
        return;
      }
      throw new Error('Failed to send message to Instagram');
    }
    logger.info('ig_send_message_success', { recipientId });
    return res.data;
  } catch (error) {
    const body = error.response?.data || null;
    logger.error('ig_send_message_error', describeGraphFailure(error));
    if (body?.error?.error_subcode === 2534014) {
      logger.warn('ig_send_message_user_unavailable', { recipientId });
      return;
    }
    throw error;
  }
};

// إرسال رد على كومنت عبر Instagram API
const replyToComment = async (commentId, messageText, accessToken) => {
  try {
    const url = `https://graph.instagram.com/v20.0/${commentId}/replies?access_token=${accessToken}`;
    const res = await axios.post(url, { message: messageText });
    if (res.status < 200 || res.status >= 300) {
      const body = res.data;
      logger.error('ig_reply_comment_failed', { commentId, ...describeGraphFailure(res) });
      if (body?.error?.error_subcode === 2534014) {
        logger.warn('ig_reply_comment_unavailable', { commentId });
        return;
      }
      throw new Error('Failed to reply to comment');
    }
    logger.info('ig_reply_comment_success', { commentId });
    return res.data;
  } catch (error) {
    const body = error.response?.data || null;
    logger.error('ig_reply_comment_error', { commentId, ...describeGraphFailure(error) });
    if (body?.error?.error_subcode === 2534014) {
      logger.warn('ig_reply_comment_unavailable', { commentId });
      return;
    }
    throw error;
  }
};

// The old verifyWebhook handler was removed: it was never mounted (the real
// GET verification lives in routes/webhook.js via verifySubscription with an
// env token and timing-safe comparison) and it carried a hardcoded,
// predictable verification token. Dead code with a baked-in secret must not
// linger in the tree.

// معالجة الرسائل والكومنتات القادمة من Instagram
const handleMessage = async (req, res) => {
  try {
    const body = req.body;

    if (body.object !== 'instagram') {
      logger.warn('ig_ignored_non_instagram', { object: body.object });
      return res.sendStatus(400);
    }

    // Metadata-only: full webhook bodies contain customer PII and must not land in logs
    logger.info('ig_webhook_received', { object: body.object, entryCount: Array.isArray(body.entry) ? body.entry.length : 0 });

    for (const entry of body.entry) {
      const pageId = entry.id;

      // Instagram Webhooks can be tricky: 
      // Sometimes pageId (entry.id) is the Instagram Account ID, sometimes it's the Facebook Page ID.
      // The actual Instagram recipient ID is often inside entry.messaging[0].recipient.id
      // We will try finding the bot by pageId first. If not found, we look deeper.
      let bot = await Bot.findOne({ instagramPageId: pageId });

      if (!bot && entry.messaging && entry.messaging.length > 0) {
        const recipientId = entry.messaging[0].recipient?.id;
        if (recipientId) {
          bot = await Bot.findOne({ instagramPageId: recipientId });
          if (bot) {
            logger.info('ig_bot_found_via_recipient_id', { pageId, recipientId });
          }
        }
      }

      if (!bot) {
        logger.warn('ig_bot_not_found', { pageId, recipientId: entry.messaging?.[0]?.recipient?.id });
        continue;
      }

      if (!require('../services/channelGuard').isBotAllowed(bot._id)) {
        logger.warn('ig_channels_disabled', { botId: bot._id });
        continue;
      }

      if (bot.isActive === false || bot.archivedAt) {
        logger.warn('ig_bot_inactive', { botId: bot._id, name: bot.name });
        continue;
      }

      const isTokenValid = await validateAccessToken(decryptChannelToken(bot.instagramApiKey));
      if (!isTokenValid) {
        logger.error('ig_bot_token_invalid', { botId: bot._id });
        continue;
      }

      if (entry.messaging) {
        for (const event of entry.messaging) {
          const senderId = event.sender.id;
          const recipientId = event.recipient.id;
          const timestamp = event.timestamp;

          const prefixedSenderId = `instagram_${senderId}`;

          const pauseKeyword = (bot.ownerPauseKeyword || '').trim().toLowerCase();
          const pauseDurationMinutes = Number(bot.ownerPauseDurationMinutes) || 0;

          if (senderId === recipientId) {
            logger.warn('ig_self_message', { senderId });
            continue;
          }

          if (event.message && event.message.is_echo) {
            const echoText = event.message.text || '';
            if (pauseKeyword && echoText.toLowerCase().includes(pauseKeyword)) {
              const targetUserId = event.recipient?.id;
              if (targetUserId) {
                const prefixedTargetUserId = `instagram_${targetUserId}`;
                let targetConversation = await Conversation.findOne({
                  botId: bot._id,
                  channel: 'instagram',
                  userId: prefixedTargetUserId
                });

                if (!targetConversation) {
                  targetConversation = new Conversation({
                    botId: bot._id,
                    channel: 'instagram',
                    userId: prefixedTargetUserId,
                    username: 'مستخدم إنستجرام',
                    messages: []
                  });
                }

                const durationMs = pauseDurationMinutes > 0 ? pauseDurationMinutes * 60000 : 30 * 60000;
                targetConversation.mutedUntil = new Date(Date.now() + durationMs);
                targetConversation.mutedBy = 'owner_keyword';
                await targetConversation.save();
                logger.info('ig_owner_mute_applied', { userId: prefixedTargetUserId, until: targetConversation.mutedUntil, keyword: bot.ownerPauseKeyword });
              }
            }
            logger.info('ig_echo_ignored', { senderId });
            continue;
          }

          const username = await getInstagramUsername(prefixedSenderId, decryptChannelToken(bot.instagramApiKey));

          let conversation = await Conversation.findOne({
            botId: bot._id,
            channel: 'instagram',
            userId: prefixedSenderId
          });

          if (!conversation) {
            conversation = new Conversation({
              botId: bot._id,
              channel: 'instagram',
              userId: prefixedSenderId,
              username: username,
              messages: []
            });
            await conversation.save();
          } else if (!conversation.username || conversation.username === "مستخدم إنستجرام") {
            conversation.username = username;
            await conversation.save();
          }

          logger.info('ig_add_label', { userId: prefixedSenderId });
          conversation.labels = Array.isArray(conversation.labels) ? conversation.labels : [];
          if (!conversation.labels.some((label) => label && label.name === 'new_message')) {
            conversation.labels.push({ name: 'new_message', timestamp: new Date() });
            await conversation.save();
          }

          if (event.optin && bot.instagramMessagingOptinsEnabled) {
            logger.info('ig_optin', { userId: prefixedSenderId });
            const welcomeMessage = bot.welcomeMessage || 'مرحبًا! كيف يمكنني مساعدتك اليوم؟';
            await sendMessage(senderId, welcomeMessage, decryptChannelToken(bot.instagramApiKey));
            continue;
          } else if (event.optin && !bot.instagramMessagingOptinsEnabled) {
            logger.warn('ig_optin_disabled', { botId: bot._id });
            continue;
          }

          if (event.reaction && bot.instagramMessageReactionsEnabled) {
            logger.info('ig_reaction', { userId: prefixedSenderId, reaction: event.reaction.reaction });
            const responseText = buildReactionReply(event.reaction);
            if (responseText) {
              await sendMessage(senderId, responseText, decryptChannelToken(bot.instagramApiKey));
              try {
                await persistSentReply(conversation, responseText);
              } catch (persistErr) {
                logger.warn('reaction_reply_persist_failed', { botId: bot._id, err: persistErr.message });
              }
            }
            continue;
          } else if (event.reaction && !bot.instagramMessageReactionsEnabled) {
            logger.warn('ig_reaction_disabled', { botId: bot._id });
            continue;
          }

          if (event.referral && bot.instagramMessagingReferralsEnabled) {
            logger.info('ig_referral', { userId: prefixedSenderId, referral: event.referral.ref });
            const responseText = `مرحبًا! وصلتني من ${event.referral.source}، كيف يمكنني مساعدتك؟`;
            await sendMessage(senderId, responseText, decryptChannelToken(bot.instagramApiKey));
            continue;
          } else if (event.referral && !bot.instagramMessagingReferralsEnabled) {
            logger.warn('ig_referral_disabled', { botId: bot._id });
            continue;
          }

          if (event.message_edit && bot.instagramMessageEditsEnabled) {
            const editedMessage = event.message_edit.message;
            const mid = editedMessage.mid || `temp_${Date.now()}`;
            logger.info('ig_message_edit', { userId: prefixedSenderId });
            const responseText = await processMessage(bot._id, prefixedSenderId, editedMessage.text, false, false, mid, 'instagram');
            if (responseText === null) {
              logger.info('ig_muted_edit', { userId: prefixedSenderId });
              continue;
            }
            await sendMessage(senderId, responseText, decryptChannelToken(bot.instagramApiKey));
            const editHandoff = await noteBotReplyHandoff(bot, conversation, responseText, editedMessage.text);
            await sendHandoffCapNotice(bot, senderId, editHandoff);
            continue;
          } else if (event.message_edit && !bot.instagramMessageEditsEnabled) {
            logger.warn('ig_message_edit_disabled', { botId: bot._id });
            continue;
          }

          if (event.delivery || event.read) {
            // صمت إيصالات القراءة والاستلام لتجنب الإزعاج في السجلات
            continue;
          }

          if (event.message) {
            const messageId = event.message.mid || `msg_${Date.now()}`;
            let text = '';
            let isImage = false;
            let isVoice = false;
            let mediaUrl = null;

            if (event.message.text) {
              text = event.message.text;
              logger.info('ig_text_message', { userId: prefixedSenderId });
            } else if (event.message.attachments) {
              const attachment = event.message.attachments[0];
              if (attachment.type === 'image') {
                isImage = true;
                mediaUrl = attachment.payload.url;
                text = '[صورة]';
                logger.info('ig_image_message', { userId: prefixedSenderId });
              } else if (attachment.type === 'audio') {
                isVoice = true;
                mediaUrl = attachment.payload.url;
                text = '';
                logger.info('ig_audio_message', { userId: prefixedSenderId });
              } else {
                logger.warn('ig_attachment_unsupported', { userId: prefixedSenderId, type: attachment.type });
                text = 'عذرًا، لا أستطيع معالجة هذا النوع من المرفقات حاليًا.';
              }
            } else {
              logger.warn('ig_message_no_content', { userId: prefixedSenderId });
              continue;
            }

            logger.info('ig_send_to_botengine', { botId: bot._id, userId: prefixedSenderId, isImage, isVoice });
            const reply = await processMessage(bot._id, prefixedSenderId, text, isImage, isVoice, messageId, 'instagram', mediaUrl);

            if (reply === null) {
              logger.info('ig_muted', { userId: prefixedSenderId });
              continue;
            }

            logger.info('ig_send_message_attempt', { senderId });
            await sendMessage(senderId, reply, decryptChannelToken(bot.instagramApiKey));
            const handoff = await noteBotReplyHandoff(bot, conversation, reply, text);
            await sendHandoffCapNotice(bot, senderId, handoff);
          } else {
            logger.warn('ig_unhandled_event', { userId: prefixedSenderId });
          }
        }
      }

      if (entry.changes) {
        if (!bot.instagramCommentsRepliesEnabled) {
          logger.warn('ig_comments_disabled', { botId: bot._id });
          continue;
        }

        for (const change of entry.changes) {
          if (change.field === 'comments') {
            const comment = change.value;
            const commenterId = comment.from.id;
            const commentId = comment.id;
            const commentText = comment.text;

            const prefixedCommenterId = `instagram_comment_${commenterId}`;

            if (commenterId === pageId) {
              logger.warn('ig_comment_page_self', { commenterId });
              continue;
            }

            const username = await getInstagramUsername(prefixedCommenterId, decryptChannelToken(bot.instagramApiKey));

            logger.info('ig_comment_received', { userId: prefixedCommenterId });

            let conversation = await Conversation.findOne({
              botId: bot._id,
              channel: 'instagram',
              userId: prefixedCommenterId
            });

            if (!conversation) {
              conversation = new Conversation({
                botId: bot._id,
                channel: 'instagram',
                userId: prefixedCommenterId,
                username: username,
                messages: []
              });
              await conversation.save();
            } else if (!conversation.username || conversation.username === "مستخدم إنستجرام") {
              conversation.username = username;
              await conversation.save();
            }

            logger.info('ig_comment_add_label', { userId: prefixedCommenterId });
            conversation.labels = Array.isArray(conversation.labels) ? conversation.labels : [];
            if (!conversation.labels.some((label) => label && label.name === 'new_comment')) {
              conversation.labels.push({ name: 'new_comment', timestamp: new Date() });
              await conversation.save();
            }

            logger.info('ig_comment_processing', { botId: bot._id, userId: prefixedCommenterId });
            const reply = await processMessage(bot._id, prefixedCommenterId, commentText, false, false, commentId, 'instagram');

            if (reply === null) {
              logger.info('ig_comment_muted', { userId: prefixedCommenterId });
              continue;
            }

            logger.info('ig_reply_comment_attempt', { commentId });
            await replyToComment(commentId, reply, decryptChannelToken(bot.instagramApiKey));
          }
        }
      }
    }

    res.sendStatus(200);
  } catch (err) {
    logger.error('ig_handle_error', describeCaughtError(err));
    res.sendStatus(500);
  }
};

module.exports = { handleMessage };
