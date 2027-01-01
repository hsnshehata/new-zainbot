// public/js/dashboard-store-template-preview.js
// Static, read-only template preview for the Store settings page.
//
// Rules this file exists to respect:
//  - Purely visual. It never calls request(), never writes a form field, and
//    never touches the #storeLayout <select> value or the save payload.
//  - Images are local files shipped with the dashboard bundle. No runtime
//    rendering, no storefront CSS/JS, no external URLs, no store data.
//  - Every string comes from the caller (dashboard-store t()), so AR/EN stay
//    in the existing dashboard dictionary.
(function (global) {
  'use strict';

  var WIDTHS = [390, 1280];

  // One live controller per document: a second attach() detaches the first, so
  // re-rendering the settings page can never stack keydown listeners.
  var active = null;

  // 5 layouts x 2 languages x 2 widths, shipped under public/img/store-templates.
  var ASSETS = {};
  ['layout1', 'layout2', 'layout3', 'layout5', 'layout6'].forEach(function (layout) {
    ASSETS[layout] = { ar: {}, en: {} };
    ['ar', 'en'].forEach(function (lang) {
      WIDTHS.forEach(function (width) {
        ASSETS[layout][lang][width] = '/img/store-templates/' + layout + '-' + lang + '-' + width + '.png';
      });
    });
  });

  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Supplemental catalog frames (the same fixture scrolled to the products
  // grid). Optional per layout: only layout3 ships them today.
  var CATALOG = {
    layout3: {
      ar: { 390: '/img/store-templates/layout3-ar-390-catalog.png', 1280: '/img/store-templates/layout3-ar-1280-catalog.png' },
      en: { 390: '/img/store-templates/layout3-en-390-catalog.png', 1280: '/img/store-templates/layout3-en-1280-catalog.png' }
    }
  };

  function imageSrc(layout, lang, width, variant) {
    var row = variant === 'catalog' ? CATALOG[layout] : ASSETS[layout];
    if (!row) return '';
    var byLang = row[lang === 'en' ? 'en' : 'ar'];
    return byLang[width] || '';
  }

  function hasCatalog(layout, lang) {
    var row = CATALOG[layout];
    return !!(row && row[lang === 'en' ? 'en' : 'ar']);
  }

  // The panel carries its own layout picker: browsing another template never
  // touches the real <select>, so the saved choice stays exactly as it was.
  function pickerMarkup(options) {
    var ids = options.layouts || [];
    if (!ids.length) return '';
    var labels = options.labels || {};
    var label = typeof options.labelFor === 'function' ? options.labelFor : function (id) { return id; };
    return '<div role="group" aria-label="' + esc(labels.choose || '') + '" style="display:flex;gap:8px;flex-wrap:wrap;">' +
      ids.map(function (id) {
        var on = id === options.layout;
        return '<button type="button" class="btn btn-sm ' + (on ? 'btn-primary' : 'btn-secondary') + '" ' +
          'data-store-template-preview-pick="' + esc(id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
          esc(String(label(id))) + '</button>';
      }).join('') + '</div>';
  }

  function altText(labels, layoutLabel, width, variant) {
    var what = variant === 'catalog' ? (labels.catalog || labels.alt) : labels.alt;
    return layoutLabel + ' — ' + (what || '') + ' (' + width + 'px)';
  }

  function panelMarkup(options) {
    var layout = options.layout;
    var lang = options.lang === 'en' ? 'en' : 'ar';
    var labels = options.labels || {};
    var layoutLabel = String(options.layoutLabel || layout);
    var figure = function (width, caption, variant) {
      var src = imageSrc(layout, lang, width, variant);
      if (!src) return '';
      return '<figure style="margin:0;display:grid;gap:8px;">' +
        '<figcaption style="font-size:12px;color:var(--text-muted);">' + esc(caption) + '</figcaption>' +
        '<img src="' + esc(src) + '" alt="' + esc(altText(labels, layoutLabel, width, variant)) + '" ' +
        'width="' + width + '" height="1100" loading="lazy" decoding="async" ' +
        'style="display:block;width:100%;max-width:' + (width === 390 ? '260px' : '100%') + ';height:auto;border-radius:10px;border:1px solid rgba(255,255,255,0.12);background:rgba(0,0,0,0.25);">' +
        '</figure>';
    };
    return '<div role="region" aria-labelledby="storeTemplatePreviewTitle" style="display:grid;gap:12px;" dir="' + (lang === 'ar' ? 'rtl' : 'ltr') + '">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">' +
      '<h4 id="storeTemplatePreviewTitle" style="margin:0;font-size:15px;">' + esc(labels.title || '') + ' — ' + esc(layoutLabel) + '</h4>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-store-template-preview-close aria-label="' + esc(labels.close || '') + '">' +
      esc(labels.close || '') + '</button></div>' +
      pickerMarkup(options) +
      '<p style="margin:0;font-size:12px;line-height:1.7;color:var(--text-muted);">' + esc(labels.note || '') + '</p>' +
      (labels.noteSaved
        ? '<p data-store-preview-note-saved style="margin:0;font-size:12px;line-height:1.7;color:var(--text-muted);">' + esc(labels.noteSaved) + '</p>'
        : '') +
      '<div style="display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));align-items:start;">' +
      figure(390, labels.mobile || '') + figure(1280, labels.desktop || '') +
      '</div>' +
      (hasCatalog(layout, lang)
        ? '<div style="display:grid;gap:12px;">' +
          '<p style="margin:0;font-size:12px;font-weight:600;color:var(--text-muted);">' + esc(labels.catalog || '') + '</p>' +
          '<div style="display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));align-items:start;">' +
          figure(390, (labels.catalog || '') + ' · ' + (labels.mobile || ''), 'catalog') +
          figure(1280, (labels.catalog || '') + ' · ' + (labels.desktop || ''), 'catalog') +
          '</div></div>'
        : '') +
      '</div>';
  }

  function attach(options) {
    if (active && active.detach) active.detach();
    active = null;
    var button = options.button;
    var panel = options.panel;
    var select = options.select;
    var labels = options.labels || {};
    if (!button || !panel) return null;
    var lastFocus = null;
    var open = false;
    // null = follow the real select; a layout id = the panel's own choice.
    var picked = null;

    function currentLayout() {
      if (picked && ASSETS[picked]) return picked;
      var value = select && select.value;
      return ASSETS[value] ? value : 'layout1';
    }

    function render() {
      var layout = currentLayout();
      panel.innerHTML = panelMarkup({
        layout: layout,
        lang: options.lang,
        labels: labels,
        layouts: options.layouts || [],
        labelFor: options.layoutLabel,
        layoutLabel: options.layoutLabel ? options.layoutLabel(layout) : layout
      });
      var closeBtn = panel.querySelector('[data-store-template-preview-close]');
      if (closeBtn && closeBtn.addEventListener) closeBtn.addEventListener('click', close);
      Array.prototype.forEach.call(panel.querySelectorAll('[data-store-template-preview-pick]'), function (btn) {
        btn.addEventListener('click', function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          picked = btn.getAttribute('data-store-template-preview-pick');
          render();
          var again = panel.querySelector('[data-store-template-preview-pick="' + picked + '"]');
          if (again && again.focus) again.focus();
        });
      });
      return closeBtn;
    }

    function openPanel() {
      if (open) return;
      open = true;
      lastFocus = (global.document && global.document.activeElement) || button;
      var closeBtn = render();
      panel.removeAttribute('hidden');
      if (panel.hidden !== undefined) panel.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      if (global.document && global.document.addEventListener) global.document.addEventListener('keydown', onKeydown, true);
      if (closeBtn && closeBtn.focus) closeBtn.focus();
    }

    function close() {
      if (!open) return;
      open = false;
      panel.setAttribute('hidden', 'true');
      if (panel.hidden !== undefined) panel.hidden = true;
      panel.innerHTML = '';
      button.setAttribute('aria-expanded', 'false');
      picked = null;
      if (global.document && global.document.removeEventListener) global.document.removeEventListener('keydown', onKeydown, true);
      var target = lastFocus && lastFocus.focus ? lastFocus : button;
      if (target && target.focus) target.focus();
      lastFocus = null;
    }

    // Named handler, attached only while the panel is open and removed with the
    // same reference. While open it claims the Escape it handles, so a second
    // dialog or page-level Escape handler never sees it.
    function ownsEvent(target) {
      if (!target) return false;
      if (button && (target === button || (button.contains && button.contains(target)))) return true;
      return !!(panel && panel.contains && panel.contains(target));
    }

    function panelVisible() {
      if (!panel) return false;
      if (panel.hidden === true) return false;
      if (panel.getAttribute && panel.getAttribute('hidden') !== null) return false;
      return true;
    }

    function onKeydown(ev) {
      if (!open || !panelVisible() || !ev) return;
      if (ev.key !== 'Escape' && ev.key !== 'Esc') return;
      // Escape belongs to this panel only while the event comes from inside it.
      // An Escape raised anywhere else is left completely alone: no
      // preventDefault, no stopPropagation, so other screens behave normally.
      if (!ownsEvent(ev.target)) return;
      if (ev.preventDefault) ev.preventDefault();
      if (ev.stopPropagation) ev.stopPropagation();
      close();
    }

    function onSelectChange() {
      if (!open) return;
      picked = null;
      render();
    }

    function onToggleClick(ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (open) close(); else openPanel();
    }
    if (button.removeEventListener) button.removeEventListener('click', onToggleClick);
    button.addEventListener('click', onToggleClick);
    if (select && select.addEventListener) select.addEventListener('change', onSelectChange);

    var controller = {
      open: openPanel,
      close: close,
      isOpen: function () { return open; },
      currentLayout: currentLayout,
      detach: function () {
        // Leaving a screen closes its panel: no dangling panel, no listener.
        if (open) close();
        if (global.document && global.document.removeEventListener) global.document.removeEventListener('keydown', onKeydown, true);
        if (select && select.removeEventListener) select.removeEventListener('change', onSelectChange);
        if (button && button.removeEventListener) button.removeEventListener('click', onToggleClick);
        if (active === controller) active = null;
      }
    };
    active = controller;
    return controller;
  }

  global.ZainBotStoreTemplatePreview = {
    attach: attach,
    panelMarkup: panelMarkup,
    pickerMarkup: pickerMarkup,
    imageSrc: imageSrc,
    hasCatalog: hasCatalog,
    altText: altText,
    _assets: ASSETS,
    _catalog: CATALOG,
    _widths: WIDTHS
  };
})(typeof window !== 'undefined' ? window : globalThis);
