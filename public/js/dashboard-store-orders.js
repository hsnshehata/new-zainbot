// Store orders view for the dashboard Store page.
// GET /api/orders/:storeId/orders and PUT /api/orders/:storeId/orders/:id (status), both authenticated.
(function (global) {
  'use strict';

  var TEXT = {
    en: {
      title: 'Store orders', empty: 'No store orders yet.', loading: 'Loading...', load_failed: 'Could not load orders.', refresh: 'Refresh',
      pending: 'Waiting for confirmation', confirmed: 'Confirmed', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled',
      cod: 'Cash on delivery', wa: 'WhatsApp confirmation', total: 'Total', discount: 'Discount', code: 'Code', updated: 'Order status updated.',
      error_generic: 'Something went wrong. Try again.', status: 'Status', del: 'Delete order', del_confirm: 'Delete this cancelled order permanently?', deleted: 'Order deleted.', more: 'Showing the latest 30 orders.'
    },
    ar: {
      title: 'طلبات المتجر', empty: 'لسه مفيش طلبات من المتجر.', loading: 'جارٍ التحميل...', load_failed: 'تعذر تحميل الطلبات.', refresh: 'تحديث',
      pending: 'في انتظار التأكيد', confirmed: 'مؤكد', shipped: 'تم الشحن', delivered: 'تم التسليم', cancelled: 'ملغي',
      cod: 'الدفع عند الاستلام', wa: 'تأكيد على واتساب', total: 'الإجمالي', discount: 'الخصم', code: 'الكود', updated: 'تم تحديث حالة الطلب.',
      error_generic: 'حصل خطأ. حاول تاني.', status: 'الحالة', del: 'حذف الطلب', del_confirm: 'تحذف الطلب الملغي ده نهائيًا؟', deleted: 'تم حذف الطلب.', more: 'بنعرض آخر 30 طلب.'
    }
  };
  var STATUSES = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'];

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function mount(opts) {
    var root = opts.root, store = opts.store, request = opts.request;
    if (!root || !store || !store._id) return;
    var T = TEXT[opts.lang === 'en' ? 'en' : 'ar'];
    var base = '/api/orders/' + encodeURIComponent(store._id) + '/orders';
    var state = { list: [], status: 'loading', msg: null };

    function errText(err) {
      var m = err && (err.message || (err.data && err.data.message) || (err.payload && err.payload.message));
      return m && String(m).length < 300 ? String(m) : T.error_generic;
    }
    function row(o) {
      var items = (o.products || []).map(function (p) { return esc(p.name) + ' × ' + Number(p.quantity); }).join('، ');
      var when = o.createdAt ? new Date(o.createdAt).toLocaleString(opts.lang === 'en' ? 'en-GB' : 'ar-EG') : '';
      var opt = STATUSES.map(function (s) { return '<option value="' + s + '"' + (o.status === s ? ' selected' : '') + '>' + esc(T[s]) + '</option>'; }).join('');
      return '<div class="glass-card" style="padding:12px;display:grid;gap:6px;">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong>' + esc(o.customerName || '-') + '</strong><span style="opacity:.7;font-size:13px;">' + esc(when) + '</span></div>' +
        '<div dir="ltr" style="text-align:start;font-size:13px;">' + esc(o.customerWhatsapp || '') + '</div>' +
        '<div style="font-size:13px;">' + esc(o.customerAddress || '') + '</div>' +
        '<div style="font-size:14px;">' + items + '</div>' +
        '<div style="font-size:14px;">' + esc(T.total) + ': <strong>' + esc(Number(o.totalPrice || 0).toFixed(2)) + ' ' + esc(o.currency || 'EGP') + '</strong>' +
        (o.discountAmount > 0 ? ' · ' + esc(T.discount) + ' ' + esc(Number(o.discountAmount).toFixed(2)) + (o.couponCode ? ' (' + esc(T.code) + ' ' + esc(o.couponCode) + ')' : '') : '') +
        ' · ' + esc(o.paymentMethod === 'whatsapp_confirmation' ? T.wa : T.cod) + '</div>' +
        '<label style="display:flex;gap:8px;align-items:center;">' + esc(T.status) + ' <select class="form-control" style="width:auto;" data-o-status="' + esc(o._id) + '">' + opt + '</select></label>' +
        (o.status === 'cancelled' ? '<button type="button" class="btn btn-secondary btn-sm" data-o-del="' + esc(o._id) + '">' + esc(T.del) + '</button>' : '') + '</div>';
    }
    function render() {
      var body;
      if (state.status === 'loading') body = '<p>' + esc(T.loading) + '</p>';
      else if (state.status === 'error') body = '<p>' + esc(T.load_failed) + '</p>';
      else body = state.list.length ? state.list.map(row).join('') + '<p style="opacity:.7;font-size:12px;">' + esc(T.more) + '</p>' : '<p>' + esc(T.empty) + '</p>';
      root.innerHTML = '<section style="margin-top:24px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><h3 style="margin:0;">' + esc(T.title) + '</h3>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-o-refresh>' + esc(T.refresh) + '</button></div>' +
        '<p data-o-msg aria-live="polite" style="min-height:1.2em;color:' + (state.msg && state.msg.kind === 'error' ? '#dc2626' : '#059669') + ';">' + esc(state.msg ? state.msg.text : '') + '</p>' +
        '<div style="display:grid;gap:8px;">' + body + '</div></section>';
      var r = root.querySelector('[data-o-refresh]'); if (r) r.addEventListener('click', load);
      root.querySelectorAll('[data-o-del]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (global.confirm && !global.confirm(T.del_confirm)) return;
          request(base + '/' + encodeURIComponent(b.getAttribute('data-o-del')), { method: 'DELETE' }, { operation: 'mutation' })
            .then(function () { state.msg = { kind: 'ok', text: T.deleted }; return load(); })
            .catch(function (e) { state.msg = { kind: 'error', text: errText(e) }; return load(); });
        });
      });
      root.querySelectorAll('[data-o-status]').forEach(function (sel) {
        sel.addEventListener('change', function () {
          request(base + '/' + encodeURIComponent(sel.getAttribute('data-o-status')), { method: 'PUT', body: JSON.stringify({ status: sel.value }) }, { operation: 'mutation' })
            .then(function () { state.msg = { kind: 'ok', text: T.updated }; return load(); })
            .catch(function (e) { state.msg = { kind: 'error', text: errText(e) }; return load(); });
        });
      });
    }
    function load() {
      return request(base + '?limit=30', {}, { operation: 'read' }).then(function (r) {
        var arr = Array.isArray(r) ? r : ((r && r.orders) || []);
        state.list = arr.slice(0, 30); state.status = 'ok'; render();
      }).catch(function () { state.status = 'error'; render(); });
    }
    render();
    load();
  }

  global.ZainBotStoreOrders = { mount: mount, _text: TEXT };
})(typeof window !== 'undefined' ? window : globalThis);
