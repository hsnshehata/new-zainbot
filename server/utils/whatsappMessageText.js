// server/utils/whatsappMessageText.js
// A WhatsApp message can arrive with no text at all: a photo, a voice note, a video,
// a document, a sticker or a location pin carries its payload in media, and message.body
// is empty. The sessions used to pass that empty string on, so the conversation stored a
// blank bubble and the model received nothing.
//
// This keeps a short label in the body instead, the same way the image and voice cases
// already did. The label says what kind of message arrived and nothing about its
// contents: no download, no description, no change to how media is handled elsewhere.
const MEDIA_LABELS = {
  image: '[صورة]',
  audio: '[رسالة صوتية]',
  ptt: '[رسالة صوتية]',
  video: '[فيديو]',
  document: '[ملف]',
  sticker: '[ملصق]',
  location: '[موقع]',
};

function whatsappMessageText(message) {
  const body = message && typeof message.body === 'string' ? message.body : '';
  if (body) return body;
  const type = message && message.type;
  return MEDIA_LABELS[type] || '';
}

module.exports = { whatsappMessageText, MEDIA_LABELS };
