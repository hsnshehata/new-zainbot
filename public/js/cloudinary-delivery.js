// Browser-side Cloudinary delivery transform helper (presentation only).
// Inserts f_auto,q_auto into res.cloudinary.com /image/upload/ URLs that carry
// no existing transformation segment. Leaves every other host, data URI, and
// relative path untouched, and never mutates stored URLs.
(function (global) {
  'use strict';

  var MARKER = '/image/upload/';
  var TRANSFORM_TOKEN = /^(?:(?:a|ac|af|ar|b|bo|br|c|co|cs|d|dl|dn|dpr|du|e|eo|f|fl|fn|fps|g|h|if|ki|l|o|p|pg|q|r|so|sp|t|u|vc|vs|w|x|y|z)_[^/,]+|\$[a-zA-Z][a-zA-Z0-9]*_[^/,]+)$/;
  var SIGNED_SEGMENT = /^s--[A-Za-z0-9_-]+--$/;

  function isTransformSegment(seg) {
    if (!seg) return false;
    if (SIGNED_SEGMENT.test(seg)) return true;
    var parts = seg.split(',');
    for (var i = 0; i < parts.length; i++) {
      if (!TRANSFORM_TOKEN.test(parts[i])) return false;
    }
    return parts.length > 0;
  }

  function cloudinaryDeliveryUrl(raw) {
    if (typeof raw !== 'string') return raw;
    var trimmed = raw.trim();
    if (!/^https?:\/\//i.test(trimmed)) return raw;
    var u;
    try {
      u = new URL(trimmed);
    } catch (_) {
      return raw;
    }
    if (u.host.toLowerCase() !== 'res.cloudinary.com') return raw;
    var idx = u.pathname.indexOf(MARKER);
    if (idx === -1) return raw;
    var rest = u.pathname.slice(idx + MARKER.length);
    if (!rest || rest.charAt(0) === '/') return raw;
    var slash = rest.indexOf('/');
    var firstSeg = slash === -1 ? '' : rest.slice(0, slash);
    if (isTransformSegment(firstSeg)) return raw;
    u.pathname = u.pathname.slice(0, idx + MARKER.length) + 'f_auto,q_auto/' + rest;
    return u.toString();
  }

  global.cloudinaryDeliveryUrl = cloudinaryDeliveryUrl;
})(typeof window !== 'undefined' ? window : globalThis);
