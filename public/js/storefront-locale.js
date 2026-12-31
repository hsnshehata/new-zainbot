'use strict';
// A6 static customer-facing copy only. This pure module is not loaded by the
// storefront entry point until every layout has been migrated and EN verified.
(function(root,factory){
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StorefrontLocale = api;
})(typeof window !== 'undefined' ? window : globalThis,function(){
  const entries = Object.freeze({
    store: ['المتجر','Store'],
    loading: ['جاري تجهيز واجهة المتجر المخصصة...','Preparing your storefront...'],
    storeLinkMissing: ['تعذر تحديد رابط المتجر','Unable to identify the store link'],
    storeUnavailable: ['تعذر جلب بيانات المتجر','Unable to load the store'],
    productUnavailable: ['تعذر عرض المنتج المطلوب حاليًا. يمكنك متابعة تصفح منتجات المتجر.','This product cannot be displayed right now. You can continue browsing the store.'],
    loadingError: ['حدث خطأ أثناء تحميل صفحة الهبوط: {message}','An error occurred while loading the storefront: {message}'],
    cssError: ['فشل تحميل CSS: {asset}','Unable to load CSS: {asset}'],
    scriptError: ['فشل تحميل Script: {asset}','Unable to load script: {asset}'],
    layoutError: ['قالب غير جاهز للعرض: {template}','Layout is not available: {template}'],
    nav: ['قائمة التنقل','Navigation'],
    home: ['الرئيسية','Home'],
    products: ['المنتجات','Products'],
    contactUs: ['اتصل بنا','Contact us'],
    search: ['البحث','Search'],
    searchShort: ['بحث','Search'],
    searchProduct: ['بحث عن منتج','Search products'],
    searchPlaceholder: ['ابحث عن منتج...','Search products...'],
    favorites: ['المفضلة','Favorites'],
    favoriteAdd: ['أضف للمفضلة','Add to favorites'],
    cart: ['السلة','Cart'],
    viewCart: ['عرض السلة','View cart'],
    shoppingCart: ['سلة المشتريات','Shopping cart'],
    cartEmpty: ['السلة فارغة','Your cart is empty'],
    optionSeparator: [' ، ',', '],
    close: ['إغلاق','Close'],
    back: ['رجوع','Back'],
    total: ['الإجمالي','Total'],
    remove: ['إزالة','Remove'],
    addToCart: ['أضف للسلة','Add to cart'],
    quickView: ['عرض سريع','Quick view'],
    view: ['عرض','View'],
    viewProduct: ['عرض المنتج','View product'],
    share: ['مشاركة','Share'],
    productLinkCopied: ['تم نسخ رابط المنتج','Product link copied'],
    outOfStock: ['نفد المخزون','Out of stock'],
    lowStock: ['باقي {count} فقط','Only {count} left'],
    unconfirmedQuantity: ['الكمية غير مؤكدة في المتجر المتصل. يلزم تأكيدها قبل الشراء.','Quantity is unconfirmed in the connected store. Confirm quantity before ordering.'],
    productHidden: ['المنتج غير متوفر حالياً وتم إخفاؤه من المتجر مؤقتًا','This product is currently unavailable and has been temporarily hidden from the store'],
    maxQuantity: ['أقصى كمية متاحة حالياً: {count}','Maximum available quantity: {count}'],
    sale: ['عرض','Offer'],
    bestSeller: ['الأكثر مبيعاً','Best seller'],
    discount: ['خصم {percent}%','{percent}% off'],
    saved: ['وفرت {amount} {currency}','You save {amount} {currency}'],
    new: ['جديد','New'],
    featureBanner: ['بنر مميز','Featured banner'],
    storeBanner: ['بنر المتجر','Store banner'],
    banner: ['بنر','Banner'],
    shopNow: ['ابدأ التسوق الآن','Shop now'],
    goTo: ['انتقل إلى','Go to'],
    all: ['الكل','All'],
    featured: ['منتجاتنا المميزة','Featured products'],
    featuredSome: ['إليك بعض منتجاتنا المميزة','Discover our featured products'],
    prev: ['السابق','Previous'],
    next: ['التالي','Next'],
    categories: ['تصفح حسب القسم','Browse by category'],
    about: ['عن المتجر','About the store'],
    aboutDefault: ['مرحبا بك في متجرنا. نقدم لك أفضل المنتجات بأفضل الأسعار.','Welcome to our store. Discover great products at great prices.'],
    maps: ['خرائط جوجل','Google Maps'],
    website: ['الموقع الإلكتروني','Website'],
    whatsapp: ['واتساب','WhatsApp'],
    mobile: ['موبايل','Mobile'],
    landline: ['أرضي','Landline'],
    email: ['البريد','Email'],
    followUs: ['تابعنا','Follow us'],
    noSocial: ['لا توجد روابط اجتماعية','No social links'],
    getInTouch: ['تواصل معنا','Get in touch'],
    rights: ['جميع الحقوق محفوظة','All rights reserved'],
    noMatchingProducts: ['لا توجد منتجات مطابقة','No matching products'],
    loadMore: ['عرض المزيد من المنتجات','Show more products'],
    noMore: ['لا مزيد من المنتجات','No more products'],
    allProducts: ['كل المنتجات','All products'],
    searchResults: ['نتائج البحث','Search results'],
    chooseOption: ['اختر {name}...','Choose {name}...'],
    imageNumber: ['{name} - صورة {number}','{name} - image {number}'],
    requiredOption: ['يرجى اختيار {name}','Please choose {name}'],
    support: ['الدعم','Support'],
    customerSupport: ['دعم العملاء','Customer support'],
    supportChat: ['دردشة الدعم','Support chat'],
    continueOrder: ['إكمال الطلب','Continue order'],
    phonePlaceholder: ['رقم الموبايل للتواصل','Contact phone number'],
    continue: ['متابعة','Continue'],
    namePlaceholder: ['الاسم الكامل','Full name'],
    emailPlaceholder: ['البريد الإلكتروني (اختياري)','Email (optional)'],
    addressPlaceholder: ['العنوان بالتفصيل (المدينة/المنطقة/الشارع)','Full address (city/area/street)'],
    addressHelp: ['العنوان لازم يكون واضح عشان نوصل طلبك بسهولة','Enter a clear address so we can deliver your order'],
    cashOnDelivery: ['الدفع عند الاستلام','Cash on delivery'],
    walletPay: ['إرسال الطلب على واتساب (تأكيد ودفع بالمحفظة أو إنستاباي)','Send the order on WhatsApp (confirm and pay by wallet or InstaPay)'],
    couponPlaceholder: ['كود الخصم (اختياري)','Discount code (optional)'],
    apply: ['تطبيق','Apply'],
    notePlaceholder: ['ملاحظات (اختياري)','Notes (optional)'],
    confirmOrder: ['تأكيد الطلب','Confirm order'],
    invalidCoupon: ['كود الخصم غير صحيح','Invalid discount code'],
    couponApplied: ['تم تطبيق الكود: خصم {amount} {currency}','Code applied: {amount} {currency} discount'],
    couponError: ['تعذر التحقق من الكود، حاول مرة أخرى','Unable to verify the code. Please try again.'],
    invalidPhone: ['أدخل رقم موبايل صالح','Enter a valid phone number'],
    namePhoneRequired: ['يرجى إدخال الاسم ورقم الموبايل','Please enter your name and phone number'],
    addressRequired: ['يرجى كتابة العنوان بالتفصيل (المدينة/المنطقة/الشارع/المعلم القريب)','Please enter a full address (city/area/street/nearby landmark)'],
    orderConflict: ['حصل تضارب في الطلب، راجع السلة وحاول مرة أخرى','There was a conflict with your order. Check the cart and try again.'],
    orderSuccess: ['تم تسجيل الطلب بنجاح، سنقوم بالتواصل معك قريبًا','Your order was recorded successfully. We will contact you soon.'],
    orderError: ['تعذر إكمال الطلب، حاول مرة أخرى','Unable to complete your order. Please try again.']
  });
  // Exact, explicit and limited to the supported values. No browser-language,
  // account-language or localStorage inference, and malformed/duplicate URL
  // parameters do not enable English accidentally.
  function localeFromUrl(href){
    try {
      const values = new URL(href).searchParams.getAll('lang');
      return values.length === 1 && values[0] === 'en' ? 'en' : 'ar';
    } catch (_) {
      return 'ar';
    }
  }
  // Returns a new immutable URL string and keeps all non-lang query values
  // (including duplicate parameters) and fragment, so product links survive.
  // Restrict to a same-document absolute URL at the callsite when integrating.
  function urlForLocale(href,locale){
    const url = new URL(href);
    if (locale === 'en') url.searchParams.set('lang','en');
    else url.searchParams.delete('lang');
    return url.href;
  }
  function productUrl(href,productId){
    if (productId == null || String(productId) === '') throw new Error('Product ID is required');
    const url = new URL(href);
    url.searchParams.set('product',String(productId));
    return url.href;
  }
  function create(locale){
    const language = locale === 'en' ? 'en' : 'ar';
    const index = language === 'en' ? 1 : 0;
    function t(key,values={}){
      if (!Object.prototype.hasOwnProperty.call(entries,key)) throw new Error('Unknown storefront text: '+key);
      const input = entries[key][index];
      return input.replace(/\{([a-zA-Z0-9_]+)\}/g,(_,token)=>{
        if (!Object.prototype.hasOwnProperty.call(values,token)) throw new Error('Missing storefront text value: '+token);
        return String(values[token]);
      });
    }
    return Object.freeze({language,dir:language==='en'?'ltr':'rtl',t});
  }
  // Text (not HTML) only. Callsite must escape merchant/dynamic values once
  // if interpolated into markup; don't transform merchant-authored content.
  return Object.freeze({localeVersion:'a6-20261230-r2',localeFromUrl,urlForLocale,productUrl,create,keys:Object.freeze(Object.keys(entries))});
});
