// server/services/generationFailure.js
// When the AI provider call fails, botEngine does not have an answer to give. It
// returns one of these fixed strings instead, so the caller still has something to
// send to the customer.
//
// On a public Facebook comment that string is not a reply, it is an admission: the
// merchant's post gets "حدث خطأ" under it, and because the failure returns before the
// assistant message is pushed, the tenant transcript never shows it. On 22 Dec 2026
// that happened twice (19:43:18Z and 21:33:40Z) and the merchant could not see either.
//
// Keeping the texts in one place lets the comment path recognise a failed generation
// and hand the comment to the merchant instead of publishing the error.
const GENERATION_FAILURE_REPLY = 'عذرًا، حدث خطأ أثناء معالجة طلبك. حاول مرة أخرى.';

// The missing-fields guard in botEngine returns a different sentence; it is a failure
// too, so it is recognised here rather than being posted as if it were an answer.
const MISSING_FIELDS_FAILURE_REPLY = 'عذرًا، حدث خطأ في معالجة الطلب. حاول مرة أخرى.';

const GENERATION_FAILURE_REPLIES = [GENERATION_FAILURE_REPLY, MISSING_FIELDS_FAILURE_REPLY];

function isGenerationFailureReply(text) {
  if (typeof text !== 'string') return false;
  return GENERATION_FAILURE_REPLIES.includes(text.trim());
}

module.exports = {
  GENERATION_FAILURE_REPLY,
  MISSING_FIELDS_FAILURE_REPLY,
  GENERATION_FAILURE_REPLIES,
  isGenerationFailureReply,
};
