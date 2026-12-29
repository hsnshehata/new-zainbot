const axios = require('axios');
const { decryptChannelToken } = require('../services/channelTokenCrypto');
const Bot = require('../models/Bot');
const Conversation = require('../models/Conversation');
const { processMessage, processFeedback } = require('../botEngine');
const logger = require('../logger');
const { buildReactionReply, persistSentReply } = require('../utils/reactionReply');
const { describeGraphFailure, describeCaughtError } = require('../services/metaSendErrors');
const { isGroupComment, isPermissionRefusal, recordUnreplyableComment } = require('../services/fbCommentGuard');
const { isGenerationFailureReply } = require('../services/generationFailure');
const { classifyWebhookEntry } = require('../services/webhookEventClassifier');
const { recordHandoff } = require('../services/handoffCap');
const { applyHumanHandoffMute } = require('../services/humanHandoff');

const handleMessage = async (req, res) => {
  try {
    // Metadata-only: full webhook bodies contain customer PII and must not land in logs
    logger.info('fb_webhook_received', { object: req.body?.object, entryCount: Array.isArray(req.body?.entry) ? req.body.entry.length : 0 });

    const body = req.body;

    if (body.object !== 'page') {
      logger.warn('fb_ignored_non_page', { object: body.object });
      return res.status(200).send('EVENT_RECEIVED');
    }

    for (const entry of body.entry) {
      const pageId = entry.id;

      const bot = await Bot.findOne({ facebookPageId: pageId });
      if (!bot) {
        // Classified, never quoted: enough to tell a customer message from post activity,
        // with no message text and no user identifiers.
        logger.warn('fb_bot_not_found', { pageId, object: body.object, ...classifyWebhookEntry(entry) });
        continue;
      }

      if (!require('../services/channelGuard').isBotAllowed(bot._id)) {
        logger.warn('fb_channels_disabled', { botId: bot._id });
        continue;
      }

      if (!bot.isActive) {
        logger.warn('fb_bot_inactive', { botId: bot._id, name: bot.name });
        continue;
      }

      if (entry.messaging && entry.messaging.length > 0) {
        for (const webhookEvent of entry.messaging) {
          const senderPsid = webhookEvent.sender?.id;
          const recipientId = webhookEvent.recipient?.id;

          if (!senderPsid) {
            logger.warn('fb_sender_missing', { event: webhookEvent });
            continue;
          }

          const prefixedSenderId = `facebook_${senderPsid}`;
          const isOwnerMessage = senderPsid === bot.facebookPageId;
          const pauseKeyword = (bot.ownerPauseKeyword || '').trim().toLowerCase();
          const pauseDurationMinutes = Number(bot.ownerPauseDurationMinutes) || 0;

          if (!isOwnerMessage && recipientId !== bot.facebookPageId) {
            logger.warn('fb_recipient_mismatch', { recipientId, pageId: bot.facebookPageId });
            continue;
          }

          // دعم كتم المحادثة عبر رسالة المالك سواء وصلت كـ echo أو كرسالة عادية
          const maybeOwnerText = webhookEvent.message?.text || '';
          if (pauseKeyword && isOwnerMessage && maybeOwnerText.toLowerCase().includes(pauseKeyword)) {
            const targetUserId = webhookEvent.recipient?.id;
            if (targetUserId) {
              const prefixedTargetUserId = `facebook_${targetUserId}`;
              let targetConversation = await Conversation.findOne({
                botId: bot._id,
                channel: 'facebook',
                userId: prefixedTargetUserId
              });

              if (!targetConversation) {
                targetConversation = new Conversation({
                  botId: bot._id,
                  channel: 'facebook',
                  userId: prefixedTargetUserId,
                  username: 'مستخدم فيسبوك',
                  messages: []
                });
              }

              const durationMs = pauseDurationMinutes > 0 ? pauseDurationMinutes * 60000 : 30 * 60000;
              targetConversation.mutedUntil = new Date(Date.now() + durationMs);
              targetConversation.mutedBy = 'owner_keyword';
              await targetConversation.save();
              logger.info('fb_owner_mute_applied', { userId: prefixedTargetUserId, until: targetConversation.mutedUntil, keyword: bot.ownerPauseKeyword });
            } else {
              logger.warn('fb_owner_keyword_no_recipient');
            }
          }

          if (webhookEvent.message && webhookEvent.message.is_echo) {
            const echoText = webhookEvent.message.text || '';
            logger.info('fb_echo_detected', { senderPsid, recipientId, echoText });
            if (pauseKeyword && echoText.toLowerCase().includes(pauseKeyword) && isOwnerMessage) {
              const targetUserId = webhookEvent.recipient?.id;
              if (targetUserId) {
                const prefixedTargetUserId = `facebook_${targetUserId}`;
                let targetConversation = await Conversation.findOne({
                  botId: bot._id,
                  channel: 'facebook',
                  userId: prefixedTargetUserId
                });

                if (!targetConversation) {
                  targetConversation = new Conversation({
                    botId: bot._id,
                    channel: 'facebook',
                    userId: prefixedTargetUserId,
                    username: 'مستخدم فيسبوك',
                    messages: []
                  });
                }

                const durationMs = pauseDurationMinutes > 0 ? pauseDurationMinutes * 60000 : 30 * 60000;
                targetConversation.mutedUntil = new Date(Date.now() + durationMs);
                targetConversation.mutedBy = 'owner_keyword';
                await targetConversation.save();
                logger.info('fb_echo_mute_applied', { userId: prefixedTargetUserId, until: targetConversation.mutedUntil, keyword: bot.ownerPauseKeyword });
              } else {
                logger.warn('fb_echo_keyword_no_recipient');
              }
            }
            // رد من فريق الصفحة نفسه (مش من إرسال البوت): نسكت في المحادثة دي بس لمدة ٤ ساعات
            if (bot.humanHandoffMuteEnabled) {
              try {
                const handoff = await applyHumanHandoffMute({
                  bot,
                  message: webhookEvent.message,
                  recipientId: webhookEvent.recipient?.id,
                  Conversation,
                  ourAppId: process.env.FACEBOOK_APP_ID?.trim(),
                });
                if (handoff.muted) {
                  logger.info('fb_human_echo_mute_applied', {
                    botId: bot._id,
                    conversationId: handoff.conversationId,
                    until: handoff.until,
                    source: handoff.reason,
                  });
                } else if (String(handoff.reason).startsWith('unknown')) {
                  // مصدر مش معروف: منسكتش، بنسجل بس
                  logger.info('fb_echo_source_unknown', {
                    botId: bot._id,
                    reason: handoff.reason,
                    appId: webhookEvent.message.app_id ?? null,
                  });
                }
              } catch (handoffErr) {
                logger.warn('fb_human_echo_mute_failed', { botId: bot._id, err: handoffErr.message });
              }
            }

            logger.info('fb_echo_ignored', { text: webhookEvent.message.text });
            continue;
          }

          // تم حذف جلب الاسم من فيسبوك، واستخدمنا اسم افتراضي
          const username = 'مستخدم فيسبوك';

          let conversation = await Conversation.findOne({
            botId: bot._id,
            channel: 'facebook',
            userId: prefixedSenderId
          });

          if (!conversation) {
            conversation = new Conversation({
              botId: bot._id,
              channel: 'facebook',
              userId: prefixedSenderId,
              username: username,
              messages: []
            });
            await conversation.save();
          } else if (!conversation.username || conversation.username === "مستخدم فيسبوك") {
            conversation.username = username;
            await conversation.save();
          }

          if (webhookEvent.optin && bot.messagingOptinsEnabled) {
            logger.info('fb_optin', { userId: prefixedSenderId });
            const welcomeMessage = bot.welcomeMessage || 'مرحبًا! كيف يمكنني مساعدتك اليوم؟';
            await sendMessage(senderPsid, welcomeMessage, decryptChannelToken(bot.facebookApiKey));
            continue;
          } else if (webhookEvent.optin && !bot.messagingOptinsEnabled) {
            logger.warn('fb_optin_disabled', { botId: bot._id });
            continue;
          }

          if (webhookEvent.reaction && bot.messageReactionsEnabled) {
            logger.info('fb_reaction', { userId: prefixedSenderId, reaction: webhookEvent.reaction.reaction });
            const responseText = buildReactionReply(webhookEvent.reaction);
            if (responseText) {
              await sendMessage(senderPsid, responseText, decryptChannelToken(bot.facebookApiKey));
              try {
                await persistSentReply(conversation, responseText);
              } catch (persistErr) {
                logger.warn('reaction_reply_persist_failed', { botId: bot._id, err: persistErr.message });
              }
            }
            continue;
          } else if (webhookEvent.reaction && !bot.messageReactionsEnabled) {
            logger.warn('fb_reaction_disabled', { botId: bot._id });
            continue;
          }

          if (webhookEvent.referral && bot.messagingReferralsEnabled) {
            logger.info('fb_referral', { userId: prefixedSenderId, referral: webhookEvent.referral.ref });
            const responseText = `مرحبًا! وصلتني من ${webhookEvent.referral.source}، كيف يمكنني مساعدتك؟`;
            await sendMessage(senderPsid, responseText, decryptChannelToken(bot.facebookApiKey));
            continue;
          } else if (webhookEvent.referral && !bot.messagingReferralsEnabled) {
            logger.warn('fb_referral_disabled', { botId: bot._id });
            continue;
          }

          if (webhookEvent.message_edit && bot.messageEditsEnabled) {
            const editedMessage = webhookEvent.message_edit.message || webhookEvent.message_edit;
            const mid = editedMessage?.mid || webhookEvent.message_edit.mid || `temp_${Date.now()}`;
            const editedText = editedMessage?.text || webhookEvent.message_edit.text || '';
            logger.info('fb_message_edit', { userId: prefixedSenderId, editedText });
            const responseText = await processMessage(bot._id, prefixedSenderId, editedText, false, false, mid, 'facebook');
            if (responseText === null) {
              logger.info('fb_muted_edit', { userId: prefixedSenderId });
              continue;
            }
            await sendMessage(senderPsid, responseText, decryptChannelToken(bot.facebookApiKey));
            const editHandoff = await noteBotReplyHandoff(bot, conversation, responseText, editedText);
            await sendHandoffCapNotice(bot, senderPsid, editHandoff);
            continue;
          } else if (webhookEvent.message_edit && !bot.messageEditsEnabled) {
            logger.warn('fb_message_edit_disabled', { botId: bot._id });
            continue;
          }

          if (webhookEvent.message) {
            const message = webhookEvent.message;
            const mid = message.mid || `temp_${Date.now()}`;
            let text = message.text || '';
            let isImage = false;
            let isVoice = false;
            let mediaUrl = null;

            if (message.text) {
              logger.info('fb_text_message', { userId: prefixedSenderId });
            } else if (message.attachments) {
              // Malformed webhook shapes (empty array, null element, missing payload) must not
              // escape as a 500: the batch would stop and the customer would get no reply.
              const attachmentList = Array.isArray(message.attachments) ? message.attachments : [];
              const firstAttachment = attachmentList.length > 0 && attachmentList[0] && typeof attachmentList[0] === 'object'
                ? attachmentList[0]
                : null;
              const attachmentPayload = firstAttachment && firstAttachment.payload && typeof firstAttachment.payload === 'object'
                ? firstAttachment.payload
                : null;
              const attachmentUrl = attachmentPayload && typeof attachmentPayload.url === 'string' && attachmentPayload.url.length > 0
                ? attachmentPayload.url
                : null;
              const attachment = firstAttachment;
              if (!attachment) {
                logger.warn('fb_message_unknown', { userId: prefixedSenderId });
                text = 'عذرًا، لا أستطيع فهم هذه الرسالة.';
              } else if (attachment.type === 'image') {
                isImage = true;
                mediaUrl = attachmentUrl;
                text = '[صورة]';
                logger.info('fb_image_message', { userId: prefixedSenderId });
              } else if (attachment.type === 'audio') {
                isVoice = true;
                mediaUrl = attachmentUrl;
                text = '';
                logger.info('fb_audio_message', { userId: prefixedSenderId });
              } else {
                logger.warn('fb_attachment_unsupported', { userId: prefixedSenderId, type: attachment.type });
                text = 'عذرًا، لا أستطيع معالجة هذا النوع من المرفقات حاليًا.';
              }
            } else {
              logger.warn('fb_message_unknown', { userId: prefixedSenderId });
              text = 'عذرًا، لا أستطيع فهم هذه الرسالة.';
            }

            logger.info('fb_send_to_botengine', { botId: bot._id, userId: prefixedSenderId, isImage, isVoice });
            const responseText = await processMessage(bot._id, prefixedSenderId, text, isImage, isVoice, mid, 'facebook', mediaUrl);
            if (responseText === null) {
              logger.info('fb_muted', { userId: prefixedSenderId });
              continue;
            }
            await sendMessage(senderPsid, responseText, decryptChannelToken(bot.facebookApiKey));
            const handoff = await noteBotReplyHandoff(bot, conversation, responseText, text);
            await sendHandoffCapNotice(bot, senderPsid, handoff);
          } else if (webhookEvent.response_feedback) {
            const feedbackData = webhookEvent.response_feedback;
            const mid = feedbackData.mid;
            const feedback = feedbackData.feedback;

            if (!mid || !feedback) {
              logger.warn('fb_feedback_invalid', { mid, feedback });
              continue;
            }

            logger.info('fb_feedback_received', { userId: prefixedSenderId, feedback, mid });
            await processFeedback(bot._id, prefixedSenderId, mid, feedback);
          } else {
            logger.warn('fb_no_message_or_feedback', { event: webhookEvent });
          }
        }
      }

      if (entry.changes && entry.changes.length > 0) {
        if (!bot.commentsRepliesEnabled) {
          logger.warn('fb_comments_disabled', { botId: bot._id });
          continue;
        }

        for (const change of entry.changes) {
          if (change.field === 'feed' && change.value.item === 'comment' && change.value.verb === 'add') {
            const commentEvent = change.value;
            const commentId = commentEvent.comment_id;
            const postId = commentEvent.post_id;
            const message = commentEvent.message;
            const commenterId = commentEvent.from?.id;
            const commenterName = commentEvent.from?.name;

            // A comment with no text is not missing data: a photo or a sticker on its own
            // arrives without a message body. Only an event with no commenter or no comment
            // id cannot be handled at all.
            if (!commenterId || !commentId) {
              logger.warn('fb_comment_missing_data', { commentEvent });
              continue;
            }

            const prefixedCommenterId = `facebook_comment_${commenterId}`;

            if (commenterId === bot.facebookPageId) {
              logger.warn('fb_comment_page_self', { commenterId });
              continue;
            }

            // حذف جلب اسم المعلق من فيسبوك واستخدام اسم افتراضي
            const username = 'مستخدم فيسبوك';

            logger.info('fb_comment_received', { postId, commenterId: prefixedCommenterId });

            let conversation = await Conversation.findOne({
              botId: bot._id,
              channel: 'facebook',
              userId: prefixedCommenterId
            });

            if (!conversation) {
              conversation = new Conversation({
                botId: bot._id,
                channel: 'facebook',
                userId: prefixedCommenterId,
                username: username,
                messages: []
              });
              await conversation.save();
            } else if (!conversation.username || conversation.username === "مستخدم فيسبوك") {
              conversation.username = username;
              await conversation.save();
            }

            // A comment inside a group cannot be answered with the page token; attempting
            // it fails with 403 / Graph 200 and, before this guard, made Facebook redeliver
            // the event and the bot repeat the write. Hand it to the merchant instead.
            if (isGroupComment(commentEvent)) {
              logger.info('fb_comment_group_skipped', { commentId });
              await recordUnreplyableComment({
                bot,
                conversation,
                content: message,
                messageId: `comment_${commentId}`,
                commentId,
                reason: 'group_comment',
              });
              continue;
            }

            // A comment with no text is not a question, so no reply is generated: asking
            // the model to answer an empty string would invent something on the merchant's
            // public post. It is still kept in the thread and handed to the merchant.
            if (!message) {
              logger.info('fb_comment_no_text_recorded', { commentId });
              await recordUnreplyableComment({
                bot,
                conversation,
                content: message,
                messageId: `comment_${commentId}`,
                commentId,
                reason: 'no_text',
              });
              continue;
            }

            const mode = bot.commentReplyMode || 'ai';

            if (mode === 'keyword') {
              let reply = null;
              const lowerMessage = message.toLowerCase();

              if (bot.commentKeywords && bot.commentKeywords.length > 0) {
                for (const kwSetting of bot.commentKeywords) {
                  const match = kwSetting.keywords.some(k => {
                    const lowerK = k.trim().toLowerCase();
                    return kwSetting.matchType === 'exact' ? lowerMessage === lowerK : lowerMessage.includes(lowerK);
                  });
                  if (match) {
                    reply = kwSetting.reply;
                    break;
                  }
                }
              }

              if (!reply && bot.commentDefaultReply) {
                reply = bot.commentDefaultReply;
              }

              if (reply) {
                logger.info('fb_comment_keyword_reply', { commentId, reply });
                await replyToCommentSafely({ bot, conversation, commentId, responseText: reply, message });
              } else {
                logger.info('fb_comment_no_keyword_match', { commentId });
              }
              continue;
            }

            if (mode === 'private') {
              logger.info('fb_comment_private_mode', { commentId });

              // 1. Public Reply
              if (bot.privateReplyMessage) {
                await replyToCommentSafely({ bot, conversation, commentId, responseText: bot.privateReplyMessage, message });
              }

              // 2. Private AI Reply
              const responseText = await processMessage(bot._id, prefixedCommenterId, message, false, false, `comment_${commentId}`, 'facebook');

              if (responseText) {
                try {
                  await sendPrivateReply(commentId, responseText, decryptChannelToken(bot.facebookApiKey));
                } catch (err) {
                  logger.error('fb_private_reply_failed', describeCaughtError(err));
                  // Fallback or log?
                }
              }
              continue;
            }

            // Default: 'ai' mode
            const responseText = await processMessage(bot._id, prefixedCommenterId, message, false, false, `comment_${commentId}`, 'facebook');
            if (responseText === null) {
              logger.info('fb_comment_muted', { userId: prefixedCommenterId });
              continue;
            }
            // A failed generation is not an answer: publishing it puts "حدث خطأ" under the
            // merchant's post and, because the failure returns before the assistant message
            // is saved, leaves no trace in the transcript. Keep the comment for the merchant
            // and send nothing public.
            if (isGenerationFailureReply(responseText)) {
              logger.warn('fb_comment_generation_failed_not_posted', { commentId });
              await recordUnreplyableComment({
                bot,
                conversation,
                content: message,
                messageId: `comment_${commentId}`,
                commentId,
                reason: 'generation_failed',
              });
              continue;
            }
            await replyToCommentSafely({ bot, conversation, commentId, responseText, message });
          } else {
            logger.warn('fb_comment_not_add', { change });
          }
        }
      }
    }

    res.status(200).send('EVENT_RECEIVED');
  } catch (err) {
    logger.error('fb_webhook_error_outer', describeCaughtError(err));
    res.sendStatus(500);
  }
};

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

// When the cap parks the thread the customer must not be left in silence: the
// bot says it is handing the conversation to support and how to reach them.
// Sent after the reply that hit the cap, so the customer always gets it.
async function sendHandoffCapNotice(bot, recipientId, handoff) {
  if (!handoff || !handoff.capped || !handoff.customerNotice) return;
  try {
    await sendMessage(recipientId, handoff.customerNotice, decryptChannelToken(bot.facebookApiKey));
    logger.info('handoff_cap_notice_sent', { botId: String(bot._id) });
  } catch (err) {
    logger.warn('handoff_cap_notice_send_failed', { botId: String(bot._id), ...describeGraphFailure(err) });
  }
}

const sendMessage = (senderPsid, responseText, facebookApiKey) => {
  return new Promise((resolve, reject) => {
    logger.info('fb_send_message_attempt', { senderPsid });
    const requestBody = {
      recipient: { id: senderPsid },
      message: { text: responseText },
    };

    axios.post(
      `https://graph.facebook.com/v20.0/me/messages`,
      requestBody,
      {
        params: { access_token: facebookApiKey },
      }
    ).then(response => {
      logger.info('fb_send_message_success', { senderPsid });
      resolve(response.data);
    }).catch(err => {
      logger.error('fb_send_message_error', describeGraphFailure(err));
      reject(err);
    });
  });
};

const replyToComment = (commentId, responseText, facebookApiKey) => {
  return new Promise((resolve, reject) => {
    logger.info('fb_reply_comment_attempt', { commentId });
    const requestBody = {
      message: responseText,
    };

    axios.post(
      `https://graph.facebook.com/v20.0/${commentId}/comments`,
      requestBody,
      {
        params: { access_token: facebookApiKey },
      }
    ).then(response => {
      logger.info('fb_reply_comment_success', { commentId });
      resolve(response.data);
    }).catch(err => {
      logger.error('fb_reply_comment_error', describeGraphFailure(err));
      reject(err);
    });
  });
};

// A permission refusal is a normal outcome, not a crash: the page cannot answer a
// comment it does not own (a group comment is the usual case) and Facebook answers
// 403 with Graph code 200. Rethrowing would turn the webhook into a 500, which makes
// Facebook redeliver the event and the bot repeat the same failing write.
const replyToCommentSafely = async ({ bot, conversation, commentId, responseText, message }) => {
  try {
    await replyToComment(commentId, responseText, decryptChannelToken(bot.facebookApiKey));
    return true;
  } catch (err) {
    if (!isPermissionRefusal(err)) throw err;
    logger.warn('fb_comment_reply_refused', { commentId });
    await recordUnreplyableComment({
      bot,
      conversation,
      content: message,
      messageId: `comment_${commentId}`,
      commentId,
      reason: 'permission_denied',
    });
    return false;
  }
};

const sendPrivateReply = (commentId, responseText, facebookApiKey) => {
  return new Promise((resolve, reject) => {
    logger.info('fb_send_private_reply_attempt', { commentId });
    const requestBody = {
      recipient: { comment_id: commentId },
      message: { text: responseText },
    };

    axios.post(
      `https://graph.facebook.com/v20.0/me/messages`,
      requestBody,
      {
        params: { access_token: facebookApiKey },
      }
    ).then(response => {
      logger.info('fb_send_private_reply_success', { commentId });
      resolve(response.data);
    }).catch(err => {
      logger.error('fb_send_private_reply_error', describeGraphFailure(err));
      reject(err);
    });
  });
};

module.exports = { handleMessage, sendMessage, sendPrivateReply };
