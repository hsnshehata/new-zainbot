'use strict';

// Builds the merchant-facing low-stock message(s) for one nightly run.
// One product -> the normal single-product message. Several -> one short summary per user.

const MAX_LISTED = 5;

function singleMessage({ product, store }) {
  return {
    title: `انخفاض مخزون ${product.productName}`,
    message: `المنتج ${product.productName} في متجر ${store.storeName} وصل إلى المخزون المنخفض (${product.stock} وحدة). يرجى إعادة تعبئة المخزون.`,
    dispatchText: `المنتج ${product.productName} في متجر ${store.storeName} قارب على النفاد (المتبقي: ${product.stock} فقط). يرجى تزويد المخزون.`
  };
}

function summaryMessage(items) {
  const sorted = [...items].sort((a, b) => (a.product.stock - b.product.stock) || String(a.product.productName).localeCompare(String(b.product.productName), 'ar'));
  const shown = sorted.slice(0, MAX_LISTED);
  const rest = sorted.length - shown.length;
  const lines = shown.map(({ product }) => `• ${product.productName} (${product.stock})`).join('\n');
  const tail = rest > 0 ? `\nو${rest} منتج آخر. شوف باقي القائمة من لوحة التحكم.` : '';
  const out = items.filter(({ product }) => product.stock <= 0).length;
  const head = `${items.length} منتج وصل إلى المخزون المنخفض${out > 0 ? ` (منهم ${out} نفد)` : ''}. الأقل مخزوناً:`;
  const text = `${head}\n${lines}${tail}`;
  return { title: `انخفاض مخزون ${items.length} منتج`, message: text, dispatchText: text };
}

// items: [{ product: { productName, stock }, store: { storeName } }] for ONE user.
function buildLowStockMessage(items) {
  if (!items || items.length === 0) return null;
  return items.length === 1 ? singleMessage(items[0]) : summaryMessage(items);
}

module.exports = { buildLowStockMessage, MAX_LISTED };
