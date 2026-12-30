// Safe output helpers for the public storefront. Stored store/product/category
// text is data: it is shown literally and never parsed as markup. URLs from
// stored data are only used when they are http(s), same-site relative paths,
// or (for images) data:image/* URLs.
(function(){
  const MAP = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;', '`':'&#96;' };
  function esc(v){ return String(v == null ? '' : v).replace(/[&<>"'`]/g, ch => MAP[ch]); }
  function parse(v){
    try { return new URL(String(v).trim(), typeof location !== 'undefined' ? location.href : undefined); } catch (_) { return null; }
  }
  // Returns an attribute-safe URL, or the (escaped) fallback when unsafe.
  function url(v, fallback){
    const raw = v == null ? '' : String(v).trim();
    if (!raw) return esc(fallback || '');
    const u = parse(raw);
    if (u && (u.protocol === 'http:' || u.protocol === 'https:')) return esc(raw);
    return esc(fallback || '');
  }
  // Neutral placeholder for products without an image (no broken-image icon).
  const PH = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#f1f3f5"/><g fill="none" stroke="#adb5bd" stroke-width="10" stroke-linejoin="round"><rect x="140" y="95" width="120" height="95" rx="12"/><circle cx="200" cy="142" r="24"/></g></svg>');
  try {
    document.addEventListener('error', function(e){
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.src !== PH && !t.dataset.phDone) { t.dataset.phDone = '1'; t.src = PH; t.alt = ''; }
    }, true);
  } catch(_){}
  function deliverImg(raw){
    return typeof window.cloudinaryDeliveryUrl === 'function' ? window.cloudinaryDeliveryUrl(raw) : raw;
  }
  function img(v, fallback){
    const raw = v == null ? '' : String(v).trim();
    if (!raw && (!fallback || /icons\/icon-512\.png$/.test(fallback))) return PH;
    if (/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i.test(raw)) return esc(raw);
    return url(raw ? deliverImg(raw) : raw, fallback ? deliverImg(fallback) : fallback);
  }
  // wa.me expects digits only; tel/mailto keep scheme fixed and escape the rest.
  function digits(v){ return esc(String(v == null ? '' : v).replace(/\D/g, '')); }
  function tel(v){ return esc(String(v == null ? '' : v).replace(/[^\d+*#,;]/g, '')); }
  function mail(v){ return esc(encodeURI(String(v == null ? '' : v).trim())); }
  // Only plain CSS colours or theme variables may reach a style attribute.
  function color(v, fallback){
    const raw = v == null ? '' : String(v).trim();
    const ok = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|var\(--[\w-]+\)|(rgb|hsl)a?\([\d\s.,%\/]+\))$/i.test(raw);
    return esc(ok ? raw : (fallback || 'var(--primary-color)'));
  }
  // Allow-list for the enumerated link-type values stored in config.
  function token(v, allowed, fallback){ const raw = String(v == null ? '' : v); return allowed.includes(raw) ? raw : (fallback || ''); }
  // Sale display: old price struck through plus a percent badge. Only shown
  // when the server marks the offer active (hasOffer) and prices are sane.
  function saleInfo(p){
    const o = Number(p && p.originalPrice), d = Number(p && p.discountedPrice);
    if (!(p && p.hasOffer) || !(o > 0) || !(d > 0) || d >= o) return null;
    return { was: o, now: d, pct: Math.round((1 - d / o) * 100) };
  }
  function priceBlock(p){
    const sale = saleInfo(p);
    const cur = '<span style="font-size:12px;color:#6b7280">' + esc(p && p.currency || '') + '</span>';
    if (!sale) return '<div class="price">' + esc(p && p.price) + ' ' + cur + '</div>';
    return '<div class="price">' + esc(sale.now) + ' ' + cur +
      ' <del style="font-size:13px;opacity:.55;font-weight:400">' + esc(sale.was) + '</del>' +
      ' <span style="background:#dc2626;color:#fff;border-radius:8px;padding:1px 7px;font-size:12px;font-weight:700">-' + esc(sale.pct) + '%</span></div>';
  }
  function outOfStock(p){ return !!p && p.stockTracked !== false && Number(p.stock ?? 0) <= 0; }
  // The shared locale module is deliberately not loaded by store-landing yet.
  // Default and stale-cache behavior is byte-equivalent to the old Arabic
  // stock labels; inventoryNotice keeps its previous document.lang fallback.
  function storefrontText(key,values,fallback){
    const locale = window.StorefrontLocale;
    const language = /^en(?:-|$)/i.test(document.documentElement?.lang || '') ? 'en' : 'ar';
    if (locale && typeof locale.create === 'function') {
      try { return locale.create(language).t(key,values); } catch (_) { /* Mixed cache fallback. */ }
    }
    return typeof fallback === 'function' ? fallback(language) : fallback;
  }
  function stockLabel(p){
    if (!p || p.stockTracked === false) return '';
    const n = Number(p.stock ?? 0);
    if (n <= 0) return '<div style="color:#b91c1c;font-weight:700;font-size:13px">' + esc(storefrontText('outOfStock',{},'نفد المخزون')) + '</div>';
    if (n <= 5) return '<div style="color:#b45309;font-weight:600;font-size:13px">' + esc(storefrontText('lowStock',{count:n},'باقي ' + n + ' فقط')) + '</div>';
    return '';
  }
  function inventoryNotice(){
    return storefrontText('unconfirmedQuantity',{}, language => language === 'en'
      ? 'Quantity is unconfirmed in the connected store. Confirm quantity before ordering.'
      : 'الكمية غير مؤكدة في المتجر المتصل. يلزم تأكيدها قبل الشراء.');
  }
  window.StorefrontSafe = { localeVersion: 'a6-20261230-r2', saleInfo, priceBlock, outOfStock, stockLabel, esc, url, img, digits, tel, mail, color, token, inventoryNotice };
})();
