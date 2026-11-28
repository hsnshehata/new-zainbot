'use strict';
// Offer pricing: a product offer is active when hasOffer is set, both prices
// are valid, and "now" is inside the optional start/end window.
function toDate(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isOfferActive(product, now = new Date()) {
  if (!product || !product.hasOffer) return false;
  const orig = Number(product.originalPrice);
  const disc = Number(product.discountedPrice);
  if (!(orig > 0) || !(disc > 0) || disc >= orig) return false;
  const start = toDate(product.offerStartsAt);
  const end = toDate(product.offerEndsAt);
  if (start && now < start) return false;
  if (end && now > end) return false;
  return true;
}

function effectiveUnitPrice(product, now = new Date()) {
  return isOfferActive(product, now) ? Number(product.discountedPrice) : Number(product.price) || 0;
}

module.exports = { isOfferActive, effectiveUnitPrice, toDate };
