// Coupon codes manager for the dashboard Store page.
// Endpoints: GET/POST/PUT/DELETE /api/coupons/:storeId/coupons (authenticated).
(function (global) {
  'use strict';

  var TEXT = {
    en: {
      title: 'Discount codes', add: 'Add code', empty: 'No discount codes yet.', hint: 'Customers type the code at checkout. The discount is calculated on the server.',
      code: 'Code (English letters and numbers)', type: 'Discount type', percent: 'Percent %', fixed: 'Fixed amount', value: 'Discount value',
      min: 'Minimum order (optional)', limit: 'Max number of uses (optional, empty = unlimited)', starts: 'Starts (optional)', ends: 'Expires (optional)',
      save: 'Save code', saving: 'Saving...', cancel: 'Cancel', del: 'Delete', stop: 'Turn off', start: 'Turn on', confirm_del: 'Delete this code?',
      used: 'used', off: 'off', saved: 'Code saved.', deleted: 'Code deleted.', error_generic: 'Something went wrong. Try again.',
      code_bad: 'Code must be 3-30 English letters or numbers.', value_bad: 'Enter a discount value above zero.', pct_bad: 'Percent cannot be above 100.',
      date_bad: 'Expiry must be after the start date.', loading: 'Loading...', load_failed: 'Could not load codes.', expires: 'expires', min_short: 'min'
    },
    ar: {
      title: 'أكواد الخصم', add: 'إضافة كود', empty: 'لسه مفيش أكواد خصم.', hint: 'العميل بيكتب الكود في صفحة الطلب، والخصم بيتحسب على السيرفر.',
      code: 'الكود (حروف إنجليزي وأرقام)', type: 'نوع الخصم', percent: 'نسبة %', fixed: 'مبلغ ثابت', value: 'قيمة الخصم',
      min: 'أقل قيمة للطلب (اختياري)', limit: 'أقصى عدد استخدامات (اختياري، فاضي = بلا حد)', starts: 'بداية الكود (اختياري)', ends: 'انتهاء الكود (اختياري)',
      save: 'حفظ الكود', saving: 'جارٍ الحفظ...', cancel: 'إلغاء', del: 'حذف', stop: 'إيقاف', start: 'تشغيل', confirm_del: 'حذف الكود ده؟',
      used: 'استخدام', off: 'موقوف', saved: 'تم حفظ الكود.', deleted: 'تم حذف الكود.', error_generic: 'حصل خطأ. حاول تاني.',
      code_bad: 'الكود لازم يكون من 3 إلى 30 حرف إنجليزي أو رقم.', value_bad: 'اكتب قيمة خصم أكبر من صفر.', pct_bad: 'النسبة لا تزيد عن 100.',
      date_bad: 'تاريخ الانتهاء لازم يكون بعد البداية.', loading: 'جارٍ التحميل...', load_failed: 'تعذر تحميل الأكواد.', expires: 'ينتهي', min_short: 'أقل طلب'
    }
  };

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function day(v) { if (!v) return ''; var d = new Date(v); if (isNaN(d)) return ''; return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  function mount(opts) {
    var root = opts.root, store = opts.store, request = opts.request;
    if (!root || !store || !store._id) return;
    var T = TEXT[opts.lang === 'en' ? 'en' : 'ar'];
    var base = '/api/coupons/' + encodeURIComponent(store._id) + '/coupons';
    var state = { list: [], status: 'loading', adding: false, msg: null };

    function errText(err) {
      var m = err && (err.message || (err.data && err.data.message) || (err.payload && err.payload.message));
      return m && String(m).length < 300 ? String(m) : T.error_generic;
    }
    function inp(name, label, attrs) {
      return '<label style="display:grid;gap:4px;">' + esc(label) + '<input name="' + name + '" ' + (attrs || '') + '></label>';
    }
    function row(c) {
      var val = c.type === 'percent' ? Number(c.value) + '%' : Number(c.value);
      var bits = [];
      if (c.minOrder > 0) bits.push(T.min_short + ' ' + c.minOrder);
      if (c.expiresAt) bits.push(T.expires + ' ' + day(c.expiresAt));
      bits.push(Number(c.usedCount || 0) + (c.usageLimit > 0 ? '/' + c.usageLimit : '') + ' ' + T.used);
      return '<div class="glass-card" style="padding:12px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;">' +
        '<div style="flex:1;min-width:160px;"><strong dir="ltr">' + esc(c.code) + '</strong> &middot; ' + esc(val) +
        (c.isActive === false ? ' <span style="background:#6b7280;color:#fff;border-radius:8px;padding:1px 8px;font-size:12px;">' + esc(T.off) + '</span>' : '') +
        '<div style="font-size:13px;opacity:.8;">' + esc(bits.join(' | ')) + '</div></div>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-c-toggle="' + esc(c._id) + '">' + esc(c.isActive === false ? T.start : T.stop) + '</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-c-del="' + esc(c._id) + '">' + esc(T.del) + '</button></div>';
    }
    function formHtml() {
      return '<form class="glass-card" data-c-form novalidate style="padding:16px;display:grid;gap:10px;max-width:560px;margin:10px 0;">' +
        inp('code', T.code, 'maxlength="30" dir="ltr" style="text-transform:uppercase;"') +
        '<label style="display:grid;gap:4px;">' + esc(T.type) + '<select class="form-control" name="type"><option value="percent">' + esc(T.percent) + '</option><option value="fixed">' + esc(T.fixed) + '</option></select></label>' +
        inp('value', T.value, 'type="number" min="0" step="any"') +
        inp('minOrder', T.min, 'type="number" min="0" step="any"') +
        inp('usageLimit', T.limit, 'type="number" min="0" step="1"') +
        inp('startsAt', T.starts, 'type="date"') + inp('expiresAt', T.ends, 'type="date"') +
        '<div style="display:flex;gap:10px;"><button type="submit" class="btn btn-primary" data-c-save>' + esc(T.save) + '</button>' +
        '<button type="button" class="btn btn-secondary" data-c-cancel>' + esc(T.cancel) + '</button></div></form>';
    }
    function render() {
      var body;
      if (state.status === 'loading') body = '<p>' + esc(T.loading) + '</p>';
      else if (state.status === 'error') body = '<p>' + esc(T.load_failed) + '</p>';
      else body = state.list.length ? state.list.map(row).join('') : '<p>' + esc(T.empty) + '</p>';
      root.innerHTML = '<section style="margin-top:24px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><h3 style="margin:0;">' + esc(T.title) + '</h3>' +
        (state.adding ? '' : '<button type="button" class="btn btn-primary btn-sm" data-c-add>' + esc(T.add) + '</button>') + '</div>' +
        '<p style="opacity:.8;font-size:13px;">' + esc(T.hint) + '</p>' +
        '<p data-c-msg aria-live="polite" style="min-height:1.2em;color:' + (state.msg && state.msg.kind === 'error' ? '#dc2626' : '#059669') + ';">' + esc(state.msg ? state.msg.text : '') + '</p>' +
        (state.adding ? formHtml() : '') + '<div style="display:grid;gap:8px;">' + body + '</div></section>';
      wire();
    }
    function load() {
      return request(base, {}, { operation: 'read' }).then(function (r) { state.list = (r && r.coupons) || []; state.status = 'ok'; render(); })
        .catch(function () { state.status = 'error'; render(); });
    }
    function wire() {
      var q = function (s) { return root.querySelector(s); };
      var add = q('[data-c-add]'); if (add) add.addEventListener('click', function () { state.adding = true; state.msg = null; render(); });
      var cancel = q('[data-c-cancel]'); if (cancel) cancel.addEventListener('click', function () { state.adding = false; render(); });
      root.querySelectorAll('[data-c-del]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (global.confirm && !global.confirm(T.confirm_del)) return;
          request(base + '/' + encodeURIComponent(b.getAttribute('data-c-del')), { method: 'DELETE' }, { operation: 'mutation' })
            .then(function () { state.msg = { kind: 'ok', text: T.deleted }; return load(); })
            .catch(function (e) { state.msg = { kind: 'error', text: errText(e) }; render(); });
        });
      });
      root.querySelectorAll('[data-c-toggle]').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-c-toggle');
          var c = state.list.filter(function (x) { return x._id === id; })[0];
          if (!c) return;
          request(base + '/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ isActive: c.isActive === false }) }, { operation: 'mutation' })
            .then(function () { return load(); })
            .catch(function (e) { state.msg = { kind: 'error', text: errText(e) }; render(); });
        });
      });
      var form = q('[data-c-form]');
      if (form) form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var g = function (n) { return form.querySelector('[name="' + n + '"]').value.trim(); };
        var code = g('code').toUpperCase().replace(/\s+/g, ''), type = g('type'), value = Number(g('value'));
        var fail = function (t) { state.msg = { kind: 'error', text: t }; var m = q('[data-c-msg]'); if (m) { m.textContent = t; m.style.color = '#dc2626'; } };
        if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return fail(T.code_bad);
        if (!(value > 0)) return fail(T.value_bad);
        if (type === 'percent' && value > 100) return fail(T.pct_bad);
        if (g('startsAt') && g('expiresAt') && g('expiresAt') < g('startsAt')) return fail(T.date_bad);
        var payload = { code: code, type: type, value: value, minOrder: g('minOrder') || 0, usageLimit: g('usageLimit') || 0,
          startsAt: g('startsAt') || null, expiresAt: g('expiresAt') ? g('expiresAt') + 'T23:59:59' : null };
        var btn = q('[data-c-save]'); btn.disabled = true; btn.textContent = T.saving;
        request(base, { method: 'POST', body: JSON.stringify(payload) }, { operation: 'mutation' })
          .then(function () { state.adding = false; state.msg = { kind: 'ok', text: T.saved }; return load(); })
          .catch(function (e) { btn.disabled = false; btn.textContent = T.save; fail(errText(e)); });
      });
    }
    render();
    load();
  }

  global.ZainBotStoreCoupons = { mount: mount, _text: TEXT };
})(typeof window !== 'undefined' ? window : globalThis);
