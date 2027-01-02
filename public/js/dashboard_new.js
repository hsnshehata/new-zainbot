// public/js/dashboard_new.js

(function() {
  'use strict';

  /* <zainbot-lang-persistence> */
  window.ZainbotLangPersistence = window.ZainbotLangPersistence || (function () {
    var STORAGE_KEY = 'zainbot_lang';
    var memoryLanguage = null;
    function normalizeLanguage(value, defaultLanguage) {
      if (value === 'ar' || value === 'en') return value;
      return defaultLanguage;
    }
    function getStorage() {
      try {
        if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
      } catch (err) { /* storage blocked */ }
      return null;
    }
    function readStoredLanguage(defaultLanguage) {
      if (memoryLanguage === 'ar' || memoryLanguage === 'en') return memoryLanguage;
      var storage = getStorage();
      if (!storage) return defaultLanguage;
      try {
        return normalizeLanguage(storage.getItem(STORAGE_KEY), defaultLanguage);
      } catch (err) {
        return defaultLanguage;
      }
    }
    function writeStoredLanguage(language, defaultLanguage) {
      var normalized = normalizeLanguage(language, defaultLanguage);
      memoryLanguage = normalized;
      var storage = getStorage();
      if (!storage) return normalized;
      try {
        storage.setItem(STORAGE_KEY, normalized);
      } catch (err) { /* keep in-memory fallback */ }
      return normalized;
    }
    function resolveExternalLanguage(event, currentLanguage, defaultLanguage) {
      if (!event) return null;
      if (event.key !== null && event.key !== undefined && event.key !== STORAGE_KEY) return null;
      var next = normalizeLanguage(event.newValue, defaultLanguage);
      if (next === currentLanguage) return null;
      return next;
    }
    return {
      storageKey: STORAGE_KEY,
      normalizeLanguage: normalizeLanguage,
      readStoredLanguage: readStoredLanguage,
      writeStoredLanguage: writeStoredLanguage,
      resolveExternalLanguage: resolveExternalLanguage
    };
  })();
  /* </zainbot-lang-persistence> */

  /* <zainbot-dashboard-i18n> */
  window.ZainBotDashboardI18n = window.ZainBotDashboardI18n || (function () {
    var renderers = {};
    function getLanguage() {
      var lang = null;
      try {
        lang = (typeof currentLanguage !== 'undefined' && currentLanguage) || null;
      } catch (err) {
        lang = null;
      }
      if (lang !== 'ar' && lang !== 'en') {
        try {
          lang = window.ZainbotLangPersistence
            ? window.ZainbotLangPersistence.readStoredLanguage('ar')
            : 'ar';
        } catch (err2) {
          lang = 'ar';
        }
      }
      return lang;
    }
    function table() {
      try {
        if (typeof translations !== 'undefined' && translations) return translations;
      } catch (err) { /* fall through */ }
      return {};
    }
    function lookup(key) {
      var lang = getLanguage();
      var dict = table();
      if (dict[lang] && dict[lang][key] !== undefined && dict[lang][key] !== '') {
        return { value: dict[lang][key], missing: false };
      }
      if (dict.en && dict.en[key] !== undefined && dict.en[key] !== '') {
        return { value: dict.en[key], missing: true };
      }
      return { value: null, missing: true };
    }
    function interpolate(template, params) {
      if (!params) return template;
      return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
        return params[name] !== undefined && params[name] !== null ? String(params[name]) : match;
      });
    }
    function t(key, params) {
      var found = lookup(key);
      if (!found.missing) return interpolate(found.value, params);
      var strict = false;
      try {
        strict = typeof window !== 'undefined' && window.ZainbotI18nStrict === true;
      } catch (err) { strict = false; }
      if (strict) return '[i18n-missing:' + key + ']';
      if (found.value !== null) return interpolate(found.value, params);
      return key;
    }
    function registerLanguageRenderer(id, render) {
      if (typeof id !== 'string' || !id || typeof render !== 'function') {
        throw new Error('registerLanguageRenderer requires (id: string, render: function)');
      }
      renderers[id] = render;
      return function unregister() {
        if (renderers[id] === render) delete renderers[id];
      };
    }
    function refreshLanguageRenderers() {
      Object.keys(renderers).forEach(function (id) {
        try {
          renderers[id]();
        } catch (err) {
          if (typeof console !== 'undefined' && console.error) console.error('language renderer failed:', id, err);
        }
      });
    }
    return {
      t: t,
      getLanguage: getLanguage,
      registerLanguageRenderer: registerLanguageRenderer,
      refreshLanguageRenderers: refreshLanguageRenderers
    };
  })();
  /* </zainbot-dashboard-i18n> */

  /* <zainbot-dashboard-locale> */
  function dashboardLanguage() {
    try {
      if (typeof currentLanguage !== 'undefined' && (currentLanguage === 'ar' || currentLanguage === 'en')) {
        return currentLanguage;
      }
    } catch (err) { /* fall through to default */ }
    return 'en';
  }
  function dashboardUnavailableText() {
    try {
      if (typeof window !== 'undefined' && window.ZainBotDashboardI18n) {
        return window.ZainBotDashboardI18n.t('format_date_unavailable');
      }
    } catch (err) { /* fall through */ }
    try {
      if (typeof translations !== 'undefined' && translations) {
        var lang = dashboardLanguage();
        if (translations[lang] && translations[lang].format_date_unavailable) {
          return translations[lang].format_date_unavailable;
        }
        if (translations.en && translations.en.format_date_unavailable) {
          return translations.en.format_date_unavailable;
        }
      }
    } catch (err2) { /* fall through */ }
    return 'Unavailable';
  }
  function formatDate(value, options) {
    if (value === undefined || value === null || value === '') {
      return dashboardUnavailableText();
    }
    var date = value instanceof Date ? value : new Date(value);
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      return dashboardUnavailableText();
    }
    try {
      return date.toLocaleString(dashboardLanguage() === 'ar' ? 'ar-EG' : 'en-US', options);
    } catch (err) {
      return dashboardUnavailableText();
    }
  }
  function formatNumber(value, options) {
    if (value === undefined || value === null || value === '') return '';
    var num = typeof value === 'number' ? value : Number(value);
    if (typeof num !== 'number' || Number.isNaN(num)) {
      return String(value === undefined || value === null ? '' : value);
    }
    try {
      return num.toLocaleString(dashboardLanguage() === 'ar' ? 'ar-EG' : 'en-US', options);
    } catch (err) {
      return String(num);
    }
  }
  /* </zainbot-dashboard-locale> */

  // State Management
  let currentUser = null;
  let currentBot = null;
  let storeModule = null;
  let workspaceBots = [];
  let activeTab = 'page-overview';
  let currentLanguage = window.ZainbotLangPersistence.readStoredLanguage('ar');
  let conversations = [];
  let selectedConversationId = null;
  // Point 4: one admin-user search in flight at a time. Starting a newer one
  // aborts the older request, and a superseded answer never reaches the table.
  const adminUsersGate = (window.ZainBotRequest && typeof window.ZainBotRequest.createRequestGate === 'function')
    ? window.ZainBotRequest.createRequestGate()
    : null;


  // Cache/DOM selectors
  const sidebar = document.getElementById('sidebar');
  const menuMobileToggle = document.getElementById('menuMobileToggle');
  const sidebarScrim = document.getElementById('sidebarScrim');
  const mobileSidebarMedia = window.matchMedia('(max-width: 991px)');
  const langToggleBtn = document.getElementById('dashboardLangToggle');
  const headerUsername = document.getElementById('headerUsername');
  const headerUserAvatar = document.getElementById('headerUserAvatar');
  const sidebarLogout = document.getElementById('sidebarLogout');
  const accountMenuToggle = document.getElementById('accountMenuToggle');
  const accountMenu = document.getElementById('accountMenu');
  
  // Translation Table
  const translations = window.DASHBOARD_TRANSLATIONS || {};

  // Helper: Get JWT token from storage
  window.__zainbotSettingsState = () => ({ translations: translations[currentLanguage], bot: currentBot });

  function getToken() {
    return localStorage.getItem('token');
  }

  // Point 3: an identical read that is already in flight is not sent twice.
  // Only a GET with no body, no caller-supplied signal and no custom headers
  // is shareable: a caller that passes its own AbortController wants its own
  // lifecycle (the debounced search inputs, point 4), and a custom header can
  // change what the endpoint answers. Nothing is cached — the entry is gone
  // the moment the read settles, so the next call still goes to the network.
  function sharedReadKey(url, options, operation, timeoutMs) {
    if (operation === 'mutation') return null;
    const opts = options || {};
    const method = String(opts.method || 'GET').toUpperCase();
    if (method !== 'GET') return null;
    if (opts.body !== undefined && opts.body !== null) return null;
    if (opts.signal) return null;
    if (opts.headers && Object.keys(opts.headers).length > 0) return null;
    return `read:${operation}:${timeoutMs == null ? 'default' : timeoutMs}:${getToken() || 'anonymous'}:${url}`;
  }

  function shareReadWhenPossible(key, run) {
    const core = window.ZainBotRequest;
    if (key && core && typeof core.shareRead === 'function') {
      return core.shareRead(key, run);
    }
    return run();
  }

  // Helper: API calls with JWT auth header
  async function apiFetch(url, options = {}) {
    return shareReadWhenPossible(
      sharedReadKey(url, options, 'read', null),
      () => apiFetchOnce(url, options)
    );
  }

  async function apiFetchOnce(url, options = {}) {
    const token = getToken();
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      ...options,
      headers
    });

    if (response.status === 401) {
      clearSessionKeys();
      window.location.href = '/login';
      return null;
    }

    return response.json();
  }

  // D04: request helper for lifecycle flows. Uses the D02 request core when
  // present (15s read timeout, 401-only session callback, no auto-retry);
  // falls back to apiFetch otherwise. Login redirect happens ONLY via the
  // 401 callback or a missing token — never on network/HTTP failures.
  function clearSessionKeys() {
    if (window.clearAuthSession) window.clearAuthSession();
    else ['token', 'tokenExpiry', 'role', 'userId'].forEach((k) => localStorage.removeItem(k));
  }
  function dashboardRequest(url, options, policy) {
    const core = window.ZainBotRequest;
    if (core && typeof core.requestJson === 'function') {
      const operation = (policy && policy.operation) || 'read';
      const timeoutMs = policy && policy.timeoutMs;
      const run = () => core.requestJson(url, options || {}, {
        operation,
        timeoutMs,
        onUnauthorized: () => { clearSessionKeys(); window.location.href = '/login'; },
      });
      return shareReadWhenPossible(sharedReadKey(url, options, operation, timeoutMs), run);
    }
    return apiFetch(url, options);
  }

  function dashboardT(key, params) {
    const adapter = window.ZainBotDashboardI18n;
    if (adapter && typeof adapter.t === 'function') return adapter.t(key, params);
    const table = translations[currentLanguage] || translations.en;
    let template = (table && table[key]) || translations.en[key] || key;
    if (params) {
      template = String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (m, name) => (
        params[name] !== undefined && params[name] !== null ? String(params[name]) : m
      ));
    }
    return template;
  }

  function notifyDashboard(level, key, params) {
    if (window.ZainBotFeedback && typeof window.ZainBotFeedback.notify === 'function') {
      window.ZainBotFeedback.notify({ level, key, params }, dashboardT);
    }
  }

  /* <zainbot-dashboard-skeletons> */
  function escapeSkeletonHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderConversationSkeletonRows(count = 5) {
    const rowCount = Math.max(1, Number(count) || 5);
    const nameWidths = [56, 48, 64, 52, 60];
    const previewWidths = [82, 68, 76, 86, 62];
    const rows = [];
    for (let i = 0; i < rowCount; i++) {
      const nw = nameWidths[i % nameWidths.length];
      const pw = previewWidths[i % previewWidths.length];
      rows.push(
        `<div class="skeleton-chat-row">` +
          `<span class="skeleton-block skeleton-chat-avatar"></span>` +
          `<div class="skeleton-chat-details">` +
            `<span class="skeleton-block skeleton-chat-name" style="width:${nw}%;"></span>` +
            `<span class="skeleton-block skeleton-chat-preview" style="width:${pw}%;"></span>` +
          `</div>` +
        `</div>`
      );
    }
    return `<div class="skeleton-list" aria-hidden="true">${rows.join('')}</div>`;
  }

  function renderThreadSkeletonBubbles(count = 4) {
    const bubbleCount = Math.max(1, Number(count) || 4);
    const presets = [
      { side: 'incoming', width: 60, height: 66 },
      { side: 'outgoing', width: 42, height: 42 },
      { side: 'incoming', width: 54, height: 44 },
      { side: 'outgoing', width: 48, height: 64 }
    ];
    const bubbles = [];
    for (let i = 0; i < bubbleCount; i++) {
      const preset = presets[i % presets.length];
      bubbles.push(
        `<div class="skeleton-bubble-row skeleton-bubble-row--${preset.side}">` +
          `<div class="skeleton-block skeleton-bubble skeleton-bubble--${preset.side}" style="width:${preset.width}%; height:${preset.height}px;"></div>` +
        `</div>`
      );
    }
    return `<div class="skeleton-thread" aria-hidden="true">${bubbles.join('')}</div>`;
  }

  function renderStatSkeletonValue() {
    return '<span class="skeleton-block skeleton-stat-value" aria-hidden="true"></span>';
  }

  function renderLoadingSkeletonContainer(skeletonMarkup, labelText) {
    const label = escapeSkeletonHtml(labelText);
    return `<div class="skeleton-status" role="status"><span class="sr-only" aria-live="polite">${label}</span>${skeletonMarkup}</div>`;
  }
  /* </zainbot-dashboard-skeletons> */

  // Language translation handler
  // C02 review Low-1: every render below uses the NORMALIZED value, never the raw param.
  function applyLanguage(lang) {
    currentLanguage = window.ZainbotLangPersistence.writeStoredLanguage(lang, 'ar');

    const dir = currentLanguage === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.setAttribute('dir', dir);
    document.documentElement.setAttribute('lang', currentLanguage);
    langToggleBtn.textContent = currentLanguage === 'ar' ? 'EN' : 'AR';

    // Translate all elements with data-i18n
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (translations[currentLanguage] && translations[currentLanguage][key]) {
        el.innerHTML = translations[currentLanguage][key];
      }
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
      const key = element.getAttribute('data-i18n-placeholder');
      if (translations[currentLanguage] && translations[currentLanguage][key]) element.placeholder = translations[currentLanguage][key];
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((element) => {
      const key = element.getAttribute('data-i18n-aria');
      if (translations[currentLanguage] && translations[currentLanguage][key]) element.setAttribute('aria-label', translations[currentLanguage][key]);
    });

    // Re-render tabular contents or messages since they are translated dynamically
    renderFaqs();
    if (typeof renderGeneralInstructions === 'function') renderGeneralInstructions();
    renderOrders();
    renderBookings();
    renderOrdersAndBookingsCountBadges();
    renderApiKeys();
    renderWebhookLogs();
    renderAdminKeys();
    renderAccountMenu();
    // The two overview values the loader painted once, now in the new language.
    renderOverviewLocalizedStrings();
    paintSelectedPlan();
    if (currentUser) refreshSubscriptionMeta();
    if (channelStatusSnapshot && String(channelStatusSnapshot.botId) === String(currentBot?._id)) renderChannelStatuses(channelStatusSnapshot.states);
    if (window.__zainbotRenderSettingsSummary) window.__zainbotRenderSettingsSummary();
    renderOnboarding();
    renderAgentReviewSummary();
    renderCatalogStatus();
    if (storeModule) storeModule.refreshLanguage(currentLanguage);
    // Registry renderers (agents, recipients, admin table, inbox list) re-render
    // from in-memory state only: no fetch, no selectChat history load, and
    // filters/pagination/selection/drafts survive the switch.
    window.ZainBotDashboardI18n.refreshLanguageRenderers();
  }

  // Render registry wiring. Function declarations hoist, so these resolve to the
  // live definitions below — notably the paginated/DOM-based renderAdminUsers,
  // NOT the superseded legacy table renderer. Re-registering an id replaces it,
  // so switches never accumulate callbacks.
  window.ZainBotDashboardI18n.registerLanguageRenderer('agents', renderAgents);
  window.ZainBotDashboardI18n.registerLanguageRenderer('notification-recipients', renderNotificationRecipients);
  window.ZainBotDashboardI18n.registerLanguageRenderer('admin-users', renderAdminUsers);
  window.ZainBotDashboardI18n.registerLanguageRenderer('chat-list', renderChatList);
  // D03: feedback primitive re-renders its tracked states/notifications from
  // the C03 adapter on language switch — no refetch, no state loss. Single
  // line so line-sliced wiring harnesses can execute it standalone.
  window.ZainBotDashboardI18n.registerLanguageRenderer('feedback', function () { if (window.ZainBotFeedback) window.ZainBotFeedback.refreshLanguage(window.ZainBotDashboardI18n.t); });

  // Store setup page (public storefront). Self-contained module: dashboard-store.js
  async function enterStoreTab() {
    // Point 22: the store suite is a separate chunk. Awaiting it here means the
    // module's globals exist before anything calls them, and a failed load
    // shows the store's own load error instead of a blank panel.
    const lazy = window.ZainBotLazy;
    if (lazy && typeof lazy.loadFeature === 'function') {
      try {
        await lazy.loadFeature('store');
      } catch (error) {
        console.error('store_chunk_load_failed', error);
        notifyDashboard('error', 'store_chunk_load_error');
        return;
      }
    }
    if (!window.ZainBotStore || typeof window.ZainBotStore.create !== 'function') return;
    if (!storeModule) storeModule = window.ZainBotStore.create({ request: dashboardRequest });
    storeModule.open({ bot: currentBot, lang: currentLanguage });
  }

  // Tab switching handler
  function switchTab(tabId, opts) {
    if (tabId !== 'page-overview') onboardingReturn = null;
    activeTab = tabId;

    // Update active tab class in menu
    document.querySelectorAll('.menu-item').forEach(item => {
      const isActive = item.getAttribute('data-target') === tabId;
      item.classList.toggle('active', isActive);
      if (isActive) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });

    // Display appropriate content area
    document.querySelectorAll('.db-page').forEach(page => {
      page.classList.toggle('active', page.getAttribute('id') === tabId);
    });

    // E04: user navigation moves focus to the page heading. Background
    // refresh call sites omit the flag, so data reloads never steal focus.
    if (opts && opts.focusHeading) focusPageHeading(tabId);

    if (tabId !== 'page-inbox' && typeof stopCopilotPolling === 'function') {
      stopCopilotPolling();
    }

    // Load data specific to this page
    if (tabId === 'page-overview') {
      loadOverviewData();
    } else if (tabId === 'page-agents') {
      loadAgents();
    } else if (tabId === 'page-idea-council') {
      enterCouncilTab();
    } else if (tabId === 'page-assistant') {
      enterAssistantTab();
    } else if (tabId === 'page-inbox') {
      const inboxList = document.getElementById('chatListContainer');
      if (inboxList && !inboxList.dataset.windowBound) {
        inboxList.dataset.windowBound = '1';
        inboxList.addEventListener('scroll', onInboxScroll, { passive: true });
      }
      loadInboxData();
    } else if (tabId === 'page-training') {
      loadTrainingData();
    } else if (tabId === 'page-channels') {
      loadChannelsData();
    } else if (tabId === 'page-orders') {
      loadOrdersData();
    } else if (tabId === 'page-store') {
      enterStoreTab();
    } else if (tabId === 'page-settings') {
      enterSettingsTab();
    } else if (tabId === 'page-admin') {
      loadAdminUsers();
      loadAdminKeys();
    }
  }

  // E04: move focus to the page heading on USER navigation only. Pages
  // without a heading (page-inbox today — C-track copy owns a future
  // heading) fall back to the page section itself.
  function focusPageHeading(tabId) {
    const page = document.getElementById(tabId);
    if (!page) return;
    const target = page.querySelector('h1, h2') || page;
    try {
      if (typeof target.hasAttribute === 'function' && !target.hasAttribute('tabindex')) {
        target.setAttribute('tabindex', '-1');
      }
      if (typeof target.focus === 'function') target.focus();
    } catch (err) { /* focus is best-effort */ }
  }

  // Initialize Language Toggle Event
  if (langToggleBtn) {
    langToggleBtn.addEventListener('click', () => {
      const nextLang = currentLanguage === 'en' ? 'ar' : 'en';
      applyLanguage(nextLang);
    });
  }

  // Cross-tab sync: adopt language changes from other tabs. The resolver never
  // writes, and echoes carry an unchanged value so receiving tabs resolve null.
  window.addEventListener('storage', (event) => {
    const next = window.ZainbotLangPersistence.resolveExternalLanguage(event, currentLanguage, 'ar');
    if (next) applyLanguage(next);
  });

  function setMobileMenuOpen(open, restoreToggleFocus = false) {
    if (!sidebar || !menuMobileToggle) return;

    const shouldOpen = Boolean(open) && mobileSidebarMedia.matches;
    setDrawerVisual(shouldOpen);

    // E04: the open drawer traps focus and isolates the background via the
    // shared lifecycle (E01); close releases both. All close paths funnel
    // through here, so no stuck scrim, scroll-lock, or inert remains.
    try {
      const a11y = window.ZainBotA11y;
      if (shouldOpen) {
        if (a11y && typeof a11y.openDialog === 'function') {
          a11y.openDialog(sidebar, {
            opener: document.activeElement && document.activeElement.nodeType === 1
              ? document.activeElement
              : undefined,
            background: document.querySelector('.db-main'),
            onClose: () => setDrawerVisual(false),
          });
        }
      } else if (a11y && typeof a11y.closeDialog === 'function') {
        a11y.closeDialog(sidebar);
      }
    } catch (err) {
      console.error(err);
    } finally {
      if (!shouldOpen) setDrawerVisual(false);
    }

    if (restoreToggleFocus) menuMobileToggle.focus();
  }

  // E04: drawer visuals only (class/aria/scroll-lock). Kept separate from
  // the lifecycle above so onClose and every close path converge here and
  // the helper-missing fallback behaves identically.
  function setDrawerVisual(shouldOpen) {
    if (!sidebar || !menuMobileToggle) return;
    sidebar.classList.toggle('mobile-open', shouldOpen);
    document.body.classList.toggle('sidebar-open', shouldOpen);
    menuMobileToggle.setAttribute('aria-expanded', String(shouldOpen));

    if (mobileSidebarMedia.matches) {
      sidebar.setAttribute('aria-hidden', String(!shouldOpen));
    } else {
      sidebar.removeAttribute('aria-hidden');
    }

    if (sidebarScrim) {
      sidebarScrim.classList.toggle('active', shouldOpen);
      sidebarScrim.setAttribute('aria-hidden', String(!shouldOpen));
    }
  }

  // The overview's follow-up buttons open their screen exactly like the sidebar does,
  // focus included, so the merchant lands on the page that owns the work.
  document.querySelectorAll('[data-followup-link]').forEach((button) => {
    button.addEventListener('click', () => {
      switchTab(button.getAttribute('data-followup-link'), { focusHeading: true });
    });
  });

  // Sidebar navigation click
  document.querySelectorAll('.menu-item').forEach(item => {
    item.addEventListener('click', () => {
      const target = item.getAttribute('data-target');
      switchTab(target);
      setMobileMenuOpen(false);
      // E04 fix round 1 (coordinator decision): selection-commit ends on
      // the page heading — asserted AFTER the close restores the opener
      // (single heading focus; no double move). Cancel/Escape/scrim paths
      // keep standard restore-to-opener and never call focusPageHeading.
      focusPageHeading(target);
    });
  });

  // Mobile menu toggle
  if (menuMobileToggle && sidebar) {
    menuMobileToggle.addEventListener('click', () => {
      setMobileMenuOpen(!sidebar.classList.contains('mobile-open'));
    });
  }

  if (sidebarScrim) {
    sidebarScrim.addEventListener('click', () => {
      setMobileMenuOpen(false, true);
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && sidebar?.classList.contains('mobile-open')) {
      setMobileMenuOpen(false, true);
    }
  });

  const handleSidebarBreakpointChange = () => setMobileMenuOpen(false);
  if (typeof mobileSidebarMedia.addEventListener === 'function') {
    mobileSidebarMedia.addEventListener('change', handleSidebarBreakpointChange);
  } else {
    mobileSidebarMedia.addListener(handleSidebarBreakpointChange);
  }
  setMobileMenuOpen(false);

  // User Auth and Load Details
  // D04a: bootstrap. Login redirect happens ONLY for a missing token or a
  // 401 (via the request core's session callback). Network/500 failures show
  // a recoverable error with manual retry — the session is kept.
  let bootstrapBusy = false;
  function showBootstrapError() {
    document.getElementById('bootstrapError')?.removeAttribute('hidden');
  }
  function hideBootstrapError() {
    document.getElementById('bootstrapError')?.setAttribute('hidden', '');
  }
  async function checkAuthAndLoad() {
    applyLanguage(currentLanguage);
    const token = getToken();
    if (!token) {
      window.location.href = '/login';
      return;
    }
    if (bootstrapBusy) return;
    bootstrapBusy = true;
    hideBootstrapError();

    try {
      // Fetch user profile info
      const res = await dashboardRequest('/api/users/profile');
      if (res && res.success) {
        currentUser = res.data;
        
        // Show username
        headerUsername.textContent = currentUser.username;
        headerUserAvatar.textContent = currentUser.username.slice(0, 1).toUpperCase();
        renderAccountMenu();
        renderImpersonationBanner();

        // Show AI failover panel for superadmins
        if (currentUser.role === 'superadmin') {
          const adminMenu = document.getElementById('menu-admin');
          if (adminMenu) {
            adminMenu.style.display = 'flex';
            // E04: hidden admin stays out of the tab order (display:none);
            // never leave a stray tabindex behind when revealing it.
            adminMenu.removeAttribute('tabindex');
            adminMenu.style.borderTop = '1px solid var(--glass-border)';
            adminMenu.style.marginTop = '12px';
            adminMenu.style.paddingTop = '16px';
          }
        }

        // Fetch bots list to pick active bot
        await loadBots();
      } else {
        showBootstrapError();
      }
    } catch (e) {
      console.error(e);
      // A 401 already redirected via the session callback; anything else is
      // recoverable with a manual retry.
      if (!e || e.status !== 401) showBootstrapError();
    } finally {
      bootstrapBusy = false;
    }
  }
  document.getElementById('bootstrapRetryBtn')?.addEventListener('click', () => checkAuthAndLoad());

  async function loadBots() {
    try {
      const res = await apiFetch('/api/bots');
      if (!res?.success && !Array.isArray(res)) throw new Error('Bots unavailable');
      const bots = (res && res.success) ? res.data : (Array.isArray(res) ? res : []);
      workspaceBots = bots;
      const preferredBotId = localStorage.getItem('zainbot_active_bot_id');
      // Legacy persistent cross-tenant consent is retired: selecting another
      // tenant's bot is an intentional, current-session choice only
      // (sessionStorage), never a sticky flag surviving across sessions.
      localStorage.removeItem('zainbot_active_bot_explicit');
      const sessionBotId = sessionStorage.getItem('zainbot_active_bot_session');
      // A direct superadmin sees every tenant's bots (newest first). Selection
      // contract: (1) this session's explicit pick, (2) the stored pick when
      // it is the caller's OWN bot, (3) the caller's own bot, (4) nothing — a
      // superadmin with no own bot gets an explicit selection state, never a
      // silent anchor on another tenant's bot.
      const isOwn = (bot) => String(bot?.userId?._id || bot?.userId || '') === String(currentUser?._id || '');
      const preferredBot = bots.find((bot) => String(bot._id) === preferredBotId) || null;
      const sessionBot = bots.find((bot) => String(bot._id) === sessionBotId) || null;
      currentBot = sessionBot
        || (preferredBot && isOwn(preferredBot) ? preferredBot : null)
        || bots.find(isOwn)
        || null;
      if (onboardingReturn && !onboardingReturnMatches(onboardingReturn)) onboardingReturn = null;
      updateCrossTenantMarker();
      if (currentBot) {
        const picker = document.getElementById('workspaceTenantPicker');
        if (picker) picker.hidden = true;
        const loadedBotId = String(currentBot._id);
        // Inject data-bot-id inside chat snippet
        const widgetSnippetCode = document.getElementById('widgetSnippetCode');
        if (widgetSnippetCode) {
          widgetSnippetCode.textContent = `<script src="${window.location.origin}/widget.js" data-bot-id="${currentBot._id}"></script>`;
        }
        
        // Preload direct chat page link
        chatPageLink(loadedBotId).then(url => {
          if (url && String(currentBot?._id) === loadedBotId) {
            const directCardLink = document.getElementById('btnDirectWebChat');
            if (directCardLink) directCardLink.href = url;
            const openBtn = document.getElementById('openChatPageBtn');
            if (openBtn) openBtn.href = url;
            const liveLinkEl = document.getElementById('chatPageLiveLink');
            if (liveLinkEl) { liveLinkEl.href = url; liveLinkEl.textContent = url; }
          }
        }).catch(err => console.warn('Could not preload chat page link:', err));

        // Load the initial overview only. Refreshing the agent page must not
        // switch the user away from the page they chose.
        if (activeTab === 'page-overview') switchTab('page-overview');
      } else if (bots.length > 0) {
        // No own bot and no explicit session pick: show the explicit admin
        // selection state instead of silently choosing a tenant.
        renderTenantPicker(bots);
        if (activeTab === 'page-overview') switchTab('page-overview');
      } else {
        console.warn('No bots found for this user.');
        if (activeTab === 'page-overview') loadOnboarding();
      }
    } catch (err) {
      console.error('Error loading bots:', err);
      onboardingSnapshot = { status: 'error' };
      renderOnboarding();
    }
  }

  // 1. OVERVIEW DATA LOADER
  const chatLinks = new Map();
  function chatPageLink(botId, options = {}) {
    const id = String(botId);
    if (!chatLinks.has(id)) {
      const request = apiFetch(`/api/chat-page/bot/${encodeURIComponent(id)}`).then(async res => {
        if (res?.success && res.linkId) return `${window.location.origin}/chat/${encodeURIComponent(res.linkId)}`;
        // The read endpoint never creates a page (404 for a new agent), and the background
        // preload must not either. Only an explicit "open chat" click (options.create) creates
        // the page; POST returns the existing page when there is one, so no duplicates.
        if (!options.create) throw new Error('Chat page unavailable');
        const created = await apiFetch('/api/chat-page/', { method: 'POST', body: JSON.stringify({ botId: id }) });
        const createdLinkId = created && created.link ? String(created.link).split('/').filter(Boolean).pop() : '';
        if (!createdLinkId) throw new Error('Chat page unavailable');
        return `${window.location.origin}/chat/${encodeURIComponent(createdLinkId)}`;
      }).catch(err => { chatLinks.delete(id); throw err; });
      chatLinks.set(id, request);
    }
    return chatLinks.get(id);
  }

  let onboardingSnapshot = null;
  let onboardingRun = 0;
  let onboardingReturn = null;
  const guide = document.getElementById('onboardingGuide');
  async function loadOnboardingFaqs(botId) {
    const rules = [];
    let page = 1;
    do {
      const res = await apiFetch(`/api/rules?botId=${encodeURIComponent(botId)}&type=qa&limit=100&page=${page}`);
      if (!res?.success || !Array.isArray(res.data)) throw new Error('FAQ progress unavailable');
      rules.push(...res.data);
      if (window.ZainBotOnboarding.progress(null, rules, []).trained || page >= (res.totalPages || 1)) break;
      page++;
    } while (true);
    return rules;
  }
  // Which guide card leads next, and whether the guide is finished.
  // Pure display decision: it reads the snapshot only and never changes it.
  function onboardingNextStep(snapshot, canRetry) {
    const none = { card: null, state: 'none' };
    if (!snapshot || canRetry) return none;
    if (snapshot.status === 'empty') return { card: 'personalized', state: 'next' };
    if (snapshot.status !== 'ready') return none;
    for (const key of ['personalized', 'trained', 'tested']) {
      if (!snapshot.steps || !snapshot.steps[key]) return { card: key, state: 'next' };
    }
    return { card: null, state: 'done' };
  }

  function renderOnboarding() {
    if (!guide) return;
    const t = translations[currentLanguage] || translations.en;
    const snapshot = onboardingSnapshot;
    const retry = document.getElementById('onboardRetry');
    const canRetry = Boolean(retry && snapshot?.status === 'error' && currentBot?._id && String(snapshot.botId) === String(currentBot._id));
    const errorText = (canRetry && t.onboard_read_failed) || t.onboard_unavailable;
    const noReply = Boolean(snapshot?.status === 'ready' && snapshot.afterTest && !snapshot.steps.tested && t.onboard_no_reply_yet);
    if (retry) retry.hidden = !canRetry;
    document.getElementById('onboardingProgress').textContent = snapshot?.status === 'ready'
      ? ((snapshot.steps.tested && !snapshot.steps.connected && t.onboard_first_reply_complete) || t.onboard_progress).replace('{count}', Object.values(snapshot.steps).filter(Boolean).length)
      : snapshot?.status === 'empty' ? t.onboard_no_bot : snapshot?.status === 'error' ? errorText : t.onboard_checking;
    const next = onboardingNextStep(snapshot, canRetry);
    const allDone = next.state === 'done';
    const feedback = document.getElementById('onboardingFeedback');
    feedback.hidden = (snapshot?.status === 'ready' && !noReply && !allDone) || !snapshot;
    feedback.textContent = snapshot?.status === 'empty' ? t.onboard_no_bot : snapshot?.status === 'error' ? errorText : allDone ? (t.onboard_all_done || '') : noReply ? t.onboard_no_reply_yet : '';
    const personalize = document.getElementById('onboardPersonalize');
    personalize.textContent = snapshot?.status === 'empty' ? t.onboard_create : t.onboard_personalize_action;
    document.getElementById('onboardTrain').disabled = !currentBot;
    document.getElementById('onboardTest').disabled = !currentBot;
    document.getElementById('onboardConnect').disabled = !currentBot;
    for (const key of ['personalized', 'trained', 'tested', 'connected']) {
      const step = guide.querySelector(`[data-step="${key}"]`);
      const done = snapshot?.status === 'ready' && snapshot.steps[key];
      step.dataset.state = done ? 'done' : 'pending';
      step.querySelector('.onboarding-status').textContent = snapshot?.status === 'ready' ? (done ? t.onboard_done : key === 'connected' ? (t.onboard_optional || t.onboard_todo) : t.onboard_todo) : '';
      // Recommendation styling is reset on every render, for every state and
      // language, so a stale highlight can never survive a snapshot change.
      const recommended = next.card === key;
      step.dataset.recommended = recommended ? 'true' : 'false';
      const badge = step.querySelector('.onboarding-next');
      if (badge) {
        badge.hidden = !recommended;
        badge.textContent = recommended ? (t.onboard_next_step || '') : '';
      }
      const action = step.querySelector('.btn');
      if (action) {
        action.classList.toggle('btn-primary', recommended);
        action.classList.toggle('btn-secondary', !recommended);
      }
    }
  }

  // Live channel state for the checklist. Facebook/Instagram completion is the
  // linked page or account itself; WhatsApp needs the session to say connected.
  function onboardingChannels(bot, whatsappSession) {
    const connections = (bot && bot.connections) || {};
    const live = whatsappSession && whatsappSession.success ? whatsappSession.data : null;
    return {
      whatsapp: live && typeof live.status === 'string'
        ? live.status === 'connected'
        : connections.whatsapp === true,
      facebook: connections.facebook === true,
      instagram: connections.instagram === true
    };
  }

  // Funnel telemetry: best effort and silent. It never blocks or breaks the
  // dashboard, and it carries step names only - nothing about a merchant's
  // customers. The server upserts on (user, bot, step), so repeats are free.
  const recordedOnboardingSteps = new Set();
  function recordOnboardingSteps(botId, steps) {
    if (!botId || typeof fetch !== 'function') return;
    let token = null;
    try { token = getToken(); } catch (_) { token = null; }
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    for (const step of ['personalized', 'trained', 'tested', 'connected']) {
      if (!steps[step]) continue;
      const key = `${botId}:${step}`;
      if (recordedOnboardingSteps.has(key)) continue;
      recordedOnboardingSteps.add(key);
      try {
        fetch('/api/onboarding-events', {
          method: 'POST',
          headers,
          body: JSON.stringify({ botId, step }),
          keepalive: true
        }).catch(() => {});
      } catch (_) { /* a dashboard must not depend on analytics */ }
    }
  }

  async function loadOnboarding(afterTest = false) {
    if (!guide) return;
    const run = ++onboardingRun;
    const botId = currentBot?._id;
    onboardingSnapshot = botId ? null : { status: 'empty' };
    renderOnboarding();
    if (!botId) return;
    try {
      const [botRes, faqRes, waRes] = await Promise.all([
        apiFetch(`/api/bots/${encodeURIComponent(botId)}`),
        loadOnboardingFaqs(botId),
        // Live WhatsApp state: a stored flag alone can be stale (a QR was
        // requested and never completed). A failed call falls back to it.
        apiFetch(`/api/whatsapp/session?botId=${encodeURIComponent(botId)}`).catch(() => null)
      ]);
      if (!botRes?.success) throw new Error('Progress unavailable');
      const rules = faqRes;
      const channels = onboardingChannels(botRes.data, waRes);
      // The conversation feed is needed only after a saved FAQ exists.
      const trained = window.ZainBotOnboarding.progress(botRes.data, rules, [], channels).trained;
      const convRes = trained ? await apiFetch(`/api/messages/conversations?botId=${encodeURIComponent(botId)}&channel=web&hasTwoSided=true&limit=1`) : null;
      if (trained && (!convRes?.success || !Array.isArray(convRes.data))) throw new Error('Conversation progress unavailable');
      if (run !== onboardingRun || String(currentBot?._id) !== String(botId)) return;
      const steps = window.ZainBotOnboarding.progress(botRes.data, rules, convRes?.data || [], channels);
      onboardingSnapshot = { status: 'ready', steps, botId, afterTest };
      recordOnboardingSteps(botId, steps);
      // Once completed, keep the guide available as a compact summary on return visits.
      if (Object.values(steps).every(Boolean) && guide.dataset.completedBot !== String(botId)) {
        guide.open = false;
        guide.dataset.completedBot = String(botId);
      }
      renderOnboarding();
    } catch (err) {
      if (run !== onboardingRun || String(currentBot?._id) !== String(botId)) return;
      onboardingSnapshot = { status: 'error', botId, afterTest };
      renderOnboarding();
      console.warn('Could not load onboarding progress:', err);
    }
  }

  // B7: only an explicit first-reply test arms one return refresh.
  function onboardingReturnMatches(marker) {
    return activeTab === 'page-overview' && currentBot?._id && String(currentBot._id) === marker.botId;
  }
  function markOnboardingAway() {
    const marker = onboardingReturn;
    if (!marker?.opened) return;
    if (marker.preview?.closed && !marker.away) { onboardingReturn = null; return; }
    marker.away = true;
  }
  function refreshOnboardingAfterTest() {
    const marker = onboardingReturn;
    if (!marker) return;
    if (!onboardingReturnMatches(marker) || (marker.preview?.closed && !marker.away)) { onboardingReturn = null; return; }
    if (!marker.opened || !marker.away || document.hidden || !document.hasFocus()) return;
    onboardingReturn = null;
    loadOnboarding(true);
  }
  window.addEventListener('blur', markOnboardingAway);
  window.addEventListener('focus', refreshOnboardingAfterTest);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) markOnboardingAway();
    else refreshOnboardingAfterTest();
  });
  // Same-tab popup fallback: bfcache retains the marker. A fresh page instead
  // already runs its normal overview load; no extra persisted refresh marker.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refreshOnboardingAfterTest();
  });
  document.getElementById('onboardRetry')?.addEventListener('click', () => {
    const snapshot = onboardingSnapshot;
    if (activeTab !== 'page-overview' || !currentBot?._id || snapshot?.status !== 'error'
        || String(snapshot.botId) !== String(currentBot._id)) return;
    loadOnboarding(Boolean(snapshot.afterTest));
  });

  document.getElementById('onboardConnect')?.addEventListener('click', () => {
    switchTab('page-channels', { focusHeading: true });
  });
  document.getElementById('onboardPersonalize')?.addEventListener('click', () => {
    const bot = currentBot;
    switchTab('page-agents', { focusHeading: true });
    openAgentModal(bot);
  });
  document.getElementById('onboardTrain')?.addEventListener('click', () => {
    switchTab('page-training', { focusHeading: true });
    document.getElementById('addFaqBtn')?.click();
  });
  document.getElementById('onboardTest')?.addEventListener('click', async () => {
    if (!currentBot?._id || activeTab !== 'page-overview') return;
    const previous = onboardingReturn;
    const marker = { botId: String(currentBot._id), opened: false, away: false, preview: null };
    onboardingReturn = marker;
    if (previous && !previous.opened) previous.preview?.close();
    let preview = null;
    try {
      preview = window.open('', '_blank');
      marker.preview = preview;
      if (preview) preview.opener = null;
      const url = await chatPageLink(marker.botId, { create: true });
      if (onboardingReturn !== marker || !onboardingReturnMatches(marker)) {
        preview?.close();
        return;
      }
      if (!url || preview?.closed) throw new Error('Chat page unavailable');
      marker.opened = true;
      // Do not consume a return from the blank popup before chat is loaded.
      marker.away = !preview || document.hidden || !document.hasFocus();
      if (preview) preview.location.href = url;
      else window.location.href = url;
    } catch (err) {
      preview?.close();
      if (onboardingReturn !== marker) return;
      onboardingReturn = null;
      if (!onboardingReturnMatches(marker)) return;
      const feedback = document.getElementById('onboardingFeedback');
      feedback.hidden = false;
      feedback.textContent = (translations[currentLanguage] || translations.en).onboard_chat_unavailable;
    }
  });

  // D04b: overview. A per-call generation plus a bot-id guard drops stale
  // replies (slow bot A never paints over selected bot B). Failed stats are
  // never written — previous values (or the initial "—") stay, with an error
  // announcement instead of fake zero stats.
  const OVERVIEW_STAT_IDS = ['statConversations', 'statMessages', 'statConnectedChannels', 'statTrainingRules'];
  function setOverviewStatsLoading(isLoading, includeChannels) {
    const grid = document.querySelector('#page-overview .stats-grid');
    if (grid) {
      grid.setAttribute('aria-busy', isLoading ? 'true' : 'false');
      const existingStatus = grid.querySelector('.skeleton-stats-sr');
      if (isLoading) {
        if (!existingStatus) {
          const statusEl = document.createElement('span');
          statusEl.className = 'sr-only skeleton-stats-sr';
          statusEl.setAttribute('role', 'status');
          statusEl.setAttribute('aria-live', 'polite');
          statusEl.textContent = dashboardT('feedback_loading');
          grid.appendChild(statusEl);
        }
      } else if (existingStatus) {
        existingStatus.remove();
      }
    }
    if (!isLoading) return;
    const ids = includeChannels ? OVERVIEW_STAT_IDS : ['statConversations', 'statMessages', 'statTrainingRules'];
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (!el.querySelector('.skeleton-stat-value')) {
        el.dataset.prevStatValue = el.textContent || '—';
      }
      el.innerHTML = renderStatSkeletonValue();
    });
  }
  function clearOverviewStatSnapshots() {
    OVERVIEW_STAT_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.dataset) delete el.dataset.prevStatValue;
    });
    setOverviewStatsLoading(false);
  }
  function restoreOverviewStatSnapshots() {
    OVERVIEW_STAT_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.querySelector('.skeleton-stat-value')) {
        el.textContent = el.dataset.prevStatValue || '—';
      }
      if (el.dataset) delete el.dataset.prevStatValue;
    });
    setOverviewStatsLoading(false);
  }

  // The overview's two word-bearing values (#overviewAutoReply and
  // #billingQuotaText) are written once by loadOverviewData(). Neither carries
  // data-i18n, so the language pass never touches them and a switch leaves them
  // in the language they were painted in. They are re-rendered here from the
  // last value the load actually displayed: same numbers, new language, no
  // request. A placeholder (nothing loaded yet, a failed load, no bot) has no
  // snapshot and is never overwritten.
  let overviewLocalizedSnapshot = null;
  function renderOverviewLocalizedStrings() {
    const snapshot = overviewLocalizedSnapshot;
    if (!snapshot) return;
    if (String(currentBot?._id) !== snapshot.botId) return;
    const text = translations[currentLanguage] || translations.en;
    const autoReplyEl = document.getElementById('overviewAutoReply');
    if (autoReplyEl) {
      autoReplyEl.textContent = text[snapshot.autoReplyEnabled === false ? 'status_disabled' : 'status_enabled'];
    }
    const quotaEl = document.getElementById('billingQuotaText');
    if (quotaEl) {
      quotaEl.textContent = snapshot.quotaUnlimited
        ? `${snapshot.quotaUsed} / ${text.quota_unlimited}`
        : `${snapshot.quotaUsed} / ${snapshot.quotaMax}`;
    }
  }

  let overviewRun = 0;
  async function loadOverviewData() {
    loadOnboarding();
    if (!currentBot) return;
    const run = ++overviewRun;
    const botId = String(currentBot._id);
    // A snapshot from another bot describes values that bot owned; drop it
    // instead of repainting it in a new language for the bot now selected.
    if (overviewLocalizedSnapshot && overviewLocalizedSnapshot.botId !== botId) overviewLocalizedSnapshot = null;
    setOverviewStatsLoading(true, String(channelStatusSnapshot?.botId) !== botId);

    try {
      // Fetch stats
      const res = await dashboardRequest(`/api/analytics/summary?botId=${currentBot._id}`);
      if (run !== overviewRun || String(currentBot?._id) !== botId) return;
      if (!(res && res.success)) throw new Error('Overview stats unavailable');
      const stats = res.data;
      document.getElementById('statConversations').textContent = stats.conversationsCount || 0;
      document.getElementById('statMessages').textContent = stats.messagesCount || 0;
      document.getElementById('statTrainingRules').textContent = stats.activeRules || 0;
      document.getElementById('overviewOrders').textContent = stats.chatOrdersCount || 0;

      await refreshChannelStatuses(currentBot);
      if (run !== overviewRun || String(currentBot?._id) !== botId) return;
      clearOverviewStatSnapshots();
      document.getElementById('overviewActiveBot').textContent = currentBot.name || '—';
      document.getElementById('overviewAutoReply').textContent = (translations[currentLanguage] || translations.en)[currentBot.autoReplyEnabled === false ? 'status_disabled' : 'status_enabled'];

      // Load billing data
      document.getElementById('overviewPlanName').textContent = currentUser.subscriptionTier ? currentUser.subscriptionTier.toUpperCase() : 'FREE';
      
      const quotaMax = quotaLimitForTier(currentUser.subscriptionTier);

      const used = currentUser.monthlyMessagesUsed || 0;
      const pct = Math.min(100, Math.round((used / quotaMax) * 100));

      document.getElementById('billingQuotaText').textContent = currentUser.subscriptionTier === 'unlimited' ? `${used} / ${(translations[currentLanguage] || translations.en).quota_unlimited}` : `${used} / ${quotaMax}`;
      // What was just displayed, so a language switch re-renders these two from
      // the same state instead of calling the loader again.
      overviewLocalizedSnapshot = {
        botId,
        autoReplyEnabled: currentBot.autoReplyEnabled,
        quotaUnlimited: currentUser.subscriptionTier === 'unlimited',
        quotaUsed: used,
        quotaMax,
      };
      document.getElementById('billingQuotaFill').style.width = pct + '%';
      renderAccountMenu();

      // Real recorded AI usage for this tenant (metrics only; failure to
      // load must never break the overview).
      try {
        const usage = await dashboardRequest('/api/ai-usage/summary?days=30');
        if (run === overviewRun && usage && usage.success) {
          const block = document.getElementById('aiUsageBlock');
          if (block) {
            block.hidden = false;
            document.getElementById('aiUsageRequests').textContent = usage.totals?.requests ?? 0;
            document.getElementById('aiUsageTokens').textContent = usage.totals?.totalTokens ?? 0;
            const modelsEl = document.getElementById('aiUsageModels');
            if (modelsEl) {
              modelsEl.textContent = (usage.byModel || [])
                .slice(0, 4)
                .map((m) => `${m.modelId} (${m.provider}): ${m.requests}`)
                .join(' · ');
            }
          }
        }
      } catch (usageErr) {
        console.error('ai_usage_overview_failed', usageErr);
      }
    } catch (e) {
      console.error(e);
      if (run !== overviewRun || String(currentBot?._id) !== botId) return;
      restoreOverviewStatSnapshots();
      notifyDashboard('error', 'overview_stats_failed');
    }
  }

  // 2. OMNICHANNEL INBOX LOADER
  // D04c: generation-guarded chat reads (a slow bot-A reply never paints over
  // selected bot B). A failed response never renders as empty — it renders a
  // persistent error with a READ-only retry. With no bot, selection resets
  // and the composer disables instead of stranding a dead draft.
  let inboxRun = 0;
  // Point 5: the feed arrives in pages. The cursor is opaque to us; hasMore
  // tells the list whether to offer another page.
  const INBOX_PAGE_SIZE = 30;
  let inboxCursor = null;
  let inboxHasMore = false;
  let inboxLoadingMore = false;
  let selectChatRun = 0;
  function setComposerEnabled(on) {
    const input = document.getElementById('chatReplyInput');
    const send = document.getElementById('chatSendBtn');
    const toggle = document.getElementById('autoReplyToggle');
    if (input) input.disabled = !on;
    if (send) send.disabled = !on;
    if (toggle) toggle.disabled = !on;
  }
  function resetInboxForNoBot() {
    selectChatRun++;
    selectedConversationId = null;
    conversations = [];
    inboxCursor = null;
    inboxHasMore = false;
    inboxLoadingMore = false;
    copilotDraftsByConvId.clear();
    stopCopilotPolling();
    updatePendingDraftsBadges();
    hideCopilotDraftCard();
    const chatListContainer = document.getElementById('chatListContainer');
    if (chatListContainer && window.ZainBotFeedback) {
      window.ZainBotFeedback.renderState(chatListContainer, { phase: 'no-bot', key: 'inbox_no_bot' }, { t: dashboardT });
    }
    const msgContainer = document.getElementById('chatMessagesContainer');
    if (msgContainer) msgContainer.innerHTML = '';
    const t = translations[currentLanguage] || translations.en;
    const nameEl = document.getElementById('chatActiveUser');
    if (nameEl) nameEl.textContent = t.inbox_select_chat;
    setComposerEnabled(false);
  }
  async function loadInboxData() {
    const run = ++inboxRun;
    const t = translations[currentLanguage] || translations.en;
    const chatListContainer = document.getElementById('chatListContainer');
    if (!currentBot) {
      resetInboxForNoBot();
      return;
    }
    const botId = String(currentBot._id);
    if (chatListContainer) {
      chatListContainer.setAttribute('aria-busy', 'true');
      chatListContainer.innerHTML = renderLoadingSkeletonContainer(
        renderConversationSkeletonRows(5),
        dashboardT('inbox_loading')
      );
    }

    try {
      const res = await dashboardRequest(`/api/messages/conversations?botId=${currentBot._id}&limit=${INBOX_PAGE_SIZE}`);
      if (run !== inboxRun || String(currentBot?._id) !== botId) return;
      if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
        conversations = res.data;
        inboxCursor = res.nextCursor || null;
        inboxHasMore = Boolean(res.hasMore) && Boolean(inboxCursor);
        syncCopilotDraftsFromConversations();
        renderChatList();
        if (selectedConversationId) {
          const active = conversations.find((c) => String(c._id) === String(selectedConversationId));
          if (active) renderCopilotDraftCard(active);
        }
        startCopilotPolling();
      } else if (res && res.success) {
        selectChatRun++;
        conversations = [];
        inboxCursor = null;
        inboxHasMore = false;
        selectedConversationId = null;
        copilotDraftsByConvId.clear();
        updatePendingDraftsBadges();
        hideCopilotDraftCard();
        setComposerEnabled(false);
        startCopilotPolling();
        if (window.ZainBotFeedback) {
          window.ZainBotFeedback.renderState(chatListContainer, { phase: 'empty', key: 'inbox_empty' }, { t: dashboardT });
        } else {
          chatListContainer.setAttribute('aria-busy', 'false');
          chatListContainer.innerHTML = `<div style="padding:20px; text-align:center; color:var(--text-muted);">${t.inbox_empty}</div>`;
        }
      } else {
        throw new Error('Inbox unavailable');
      }
    } catch (e) {
      console.error(e);
      if (run !== inboxRun || String(currentBot?._id) !== botId) return;
      if (window.ZainBotFeedback) {
        window.ZainBotFeedback.renderState(chatListContainer, { phase: 'error', key: 'inbox_load_error' }, { t: dashboardT, onRetry: () => loadInboxData() });
      } else {
        chatListContainer.setAttribute('aria-busy', 'false');
        chatListContainer.innerHTML = `<div style="padding:20px; text-align:center; color:var(--red);">${t.inbox_load_error}</div>`;
      }
    }
  }

  // Point 26: the pieces a single-row patch has to be able to rebuild, kept in
  // one place so a patched row and a rendered row cannot drift apart.
  function lastMessagePreview(chat) {
    const lastMsgObj = (chat.messages && chat.messages.length > 0)
      ? (chat.messages[chat.messages.length - 1])
      : (chat.lastMessage || null);
    return lastMsgObj ? (lastMsgObj.content || lastMsgObj.text || lastMsgObj.message || '') : '';
  }

  function draftBadgeHtml(chat) {
    if (!copilotDraftsByConvId.has(String(chat._id))) return '';
    const t = translations[currentLanguage] || translations.en;
    return `<span class="badge copilot-draft-pill" style="font-size:10px; margin-inline-start:6px; background:rgba(6,182,212,0.22); color:var(--cyan); border:1px solid rgba(6,182,212,0.45); padding:2px 6px;">${escapeHtml(t.copilot_draft_badge)}</span>`;
  }

  function categoryBadgeHtml(chat) {
    if (!chat.category) return '';
    return `<span class="badge" style="font-size:10px; margin-inline-start:6px; background:rgba(6,182,212,0.15); color:var(--cyan); border:1px solid rgba(6,182,212,0.3); padding:2px 6px;">${escapeHtml(chat.category)}</span>`;
  }

  function chatRowElement(convId) {
    const list = document.getElementById('chatListContainer');
    if (!list || convId === undefined || convId === null) return null;
    const rows = list.querySelectorAll('.chat-item');
    for (const row of rows) {
      if (row.dataset && row.dataset.convId === String(convId)) return row;
    }
    return null;
  }

  // Update one row in place: active state, preview, draft and category badges.
  // Returns false when the row is not in the DOM, so the caller falls back to a
  // full render instead of silently showing stale data.
  // Point 23: the window is recomputed from the scroll position, never cached.
  function inboxRowHeight() {
    const list = document.getElementById('chatListContainer');
    const row = list ? list.querySelector('.chat-item') : null;
    const measured = row && row.offsetHeight ? row.offsetHeight : 0;
    const win = window.ZainBotInboxWindow;
    const fallback = win && win.DEFAULTS ? win.DEFAULTS.rowHeight : 72;
    return measured > 0 ? measured : fallback;
  }

  // Point 23 windowing is DISABLED: on the live build the scroll position was
  // reset to zero by the re-render that follows a scroll, so the list snapped
  // back to the first screenful and could not be scrolled at all. Rendering the
  // whole list is the known-good behaviour until the scroll position is
  // preserved across a re-render and the gate is re-run.
  const INBOX_WINDOWING_ENABLED = false;

  function inboxWindow() {
    const win = window.ZainBotInboxWindow;
    const list = document.getElementById('chatListContainer');
    if (!INBOX_WINDOWING_ENABLED || !win || typeof win.computeWindow !== 'function' || !list) {
      return { start: 0, end: conversations.length, padTop: 0, padBottom: 0, windowSize: conversations.length };
    }
    return win.computeWindow({
      total: conversations.length,
      rowHeight: inboxRowHeight(),
      viewportHeight: list.clientHeight || 0,
      scrollTop: list.scrollTop || 0,
    });
  }

  function inboxSpacer(id, height) {
    const spacer = document.createElement('div');
    spacer.id = id;
    spacer.setAttribute('aria-hidden', 'true');
    spacer.style.cssText = `height:${Math.max(0, Math.round(height))}px; flex:0 0 auto;`;
    return spacer;
  }

  let inboxScrollFrame = null;
  let inboxWindowKey = null;

  function onInboxScroll() {
    if (inboxScrollFrame !== null) return;
    const schedule = window.requestAnimationFrame || ((cb) => setTimeout(cb, 16));
    inboxScrollFrame = schedule(() => {
      inboxScrollFrame = null;
      const next = inboxWindow();
      const key = `${next.start}:${next.end}:${conversations.length}`;
      // Re-render only when the visible slice actually changed, so a small
      // scroll does not rebuild the list on every frame.
      if (key !== inboxWindowKey) renderChatList();
    });
  }

  function patchChatRow(chat) {
    if (!chat || chat._id === undefined || chat._id === null) return false;
    const row = chatRowElement(chat._id);
    if (!row) return false;
    row.classList.toggle('active', String(selectedConversationId) === String(chat._id));
    const preview = row.querySelector('.chat-item-preview');
    if (preview) preview.textContent = lastMessagePreview(chat);
    const badges = row.querySelector('.chat-item-badges');
    if (badges) badges.innerHTML = draftBadgeHtml(chat) + categoryBadgeHtml(chat);
    return true;
  }

  function renderChatList() {
    const chatListContainer = document.getElementById('chatListContainer');
    // A windowed re-render replaces the rows, so a focused row would lose the
    // keyboard. Remember which conversation had focus and give it back.
    const focused = document.activeElement && document.activeElement.closest
      ? document.activeElement.closest('[data-conv-id]')
      : null;
    const focusedConvId = focused ? focused.dataset.convId : null;
    chatListContainer.setAttribute('aria-busy', 'false');
    chatListContainer.innerHTML = '';
    const t = translations[currentLanguage] || translations.en;

    const sortedConversations = [...conversations].sort((a, b) => {
      const aHas = copilotDraftsByConvId.has(String(a._id)) ? 1 : 0;
      const bHas = copilotDraftsByConvId.has(String(b._id)) ? 1 : 0;
      return bHas - aHas;
    });

    // Point 23: only the rows in view exist in the DOM. There is no cache of
    // rendered rows: a row that scrolls out and back is rebuilt from
    // `conversations`, which is the same model patchChatRow reads, so it cannot
    // come back stale.
    const windowed = inboxWindow();
    inboxWindowKey = `${windowed.start}:${windowed.end}:${conversations.length}`;
    if (windowed.padTop > 0) chatListContainer.appendChild(inboxSpacer('inboxTopSpacer', windowed.padTop));
    const visible = sortedConversations.slice(windowed.start, windowed.end);

    visible.forEach(chat => {
      const item = document.createElement('div');
      item.className = `chat-item ${selectedConversationId === chat._id ? 'active' : ''}`;
      // Point 26: the row carries its conversation id so a single change can be
      // patched in place instead of re-rendering the whole list.
      item.dataset.convId = String(chat._id);
      
      const lastMsg = lastMessagePreview(chat);
      let channelIcon = 'fa-globe';
      let channelColor = 'var(--cyan)';
      
      if (chat.channel === 'whatsapp') { channelIcon = 'fa-brands fa-whatsapp'; channelColor = 'var(--green)'; }
      else if (chat.channel === 'instagram') { channelIcon = 'fa-brands fa-instagram'; channelColor = 'var(--purple-light)'; }
      else if (chat.channel === 'facebook') { channelIcon = 'fa-brands fa-facebook-messenger'; channelColor = 'var(--blue)'; }
      else if (chat.channel === 'telegram') { channelIcon = 'fa-brands fa-telegram'; channelColor = 'var(--blue)'; }

      const draftBadge = draftBadgeHtml(chat);
      const categoryBadge = categoryBadgeHtml(chat);

      item.innerHTML = `
        <div class="chat-item-avatar">
          ${(chat.username || t.inbox_default_name).slice(0, 1).toUpperCase()}
          <span class="chat-channel-badge" style="background:${channelColor};"><i class="${channelIcon}"></i></span>
        </div>
        <div class="chat-item-details" style="flex:1; min-width:0;">
          <div class="chat-item-name" style="display:flex; justify-content:space-between; align-items:center; gap:4px;">
            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(chat.username || t.inbox_default_name)}</span>
            <span class="chat-item-badges" style="display:inline-flex; align-items:center; flex-shrink:0;">${draftBadge}${categoryBadge}</span>
          </div>
          <div class="chat-item-preview">${escapeHtml(lastMsg)}</div>
        </div>
      `;

      item.addEventListener('click', () => {
        selectChat(chat);
      });

      chatListContainer.appendChild(item);
    });

    if (focusedConvId) {
      const again = chatListContainer.querySelector(`[data-conv-id="${focusedConvId}"]`);
      if (again && typeof again.focus === 'function') again.focus({ preventScroll: true });
    }

    if (windowed.padBottom > 0) chatListContainer.appendChild(inboxSpacer('inboxBottomSpacer', windowed.padBottom));

    if (inboxHasMore) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'btn btn-secondary btn-sm';
      more.id = 'inboxLoadMoreBtn';
      more.style.cssText = 'display:block; width:calc(100% - 24px); margin:8px 12px 16px;';
      more.textContent = inboxLoadingMore ? t.inbox_loading_more : t.inbox_load_more;
      more.disabled = inboxLoadingMore;
      more.addEventListener('click', () => { loadMoreConversations(); });
      chatListContainer.appendChild(more);
    }

    updatePendingDraftsBadges();
  }

  // Point 5: fetch the next page and append it. Rows already held are skipped by
  // id, so a conversation that moved to the top between pages cannot appear twice.
  async function loadMoreConversations() {
    if (inboxLoadingMore || !inboxHasMore || !inboxCursor || !currentBot) return;
    const run = inboxRun;
    const botId = String(currentBot._id);
    inboxLoadingMore = true;
    renderChatList();
    try {
      const res = await dashboardRequest(
        `/api/messages/conversations?botId=${currentBot._id}&limit=${INBOX_PAGE_SIZE}&cursor=${encodeURIComponent(inboxCursor)}`
      );
      if (run !== inboxRun || String(currentBot?._id) !== botId) return;
      if (!res || !res.success || !Array.isArray(res.data)) throw new Error('Inbox page unavailable');
      const known = new Set(conversations.map((c) => String(c._id)));
      const fresh = res.data.filter((c) => !known.has(String(c._id)));
      conversations = conversations.concat(fresh);
      inboxCursor = res.nextCursor || null;
      inboxHasMore = Boolean(res.hasMore) && Boolean(inboxCursor);
      syncCopilotDraftsFromConversations();
    } catch (e) {
      console.error('inbox_load_more_failed', e);
      notifyDashboard('error', 'inbox_load_error');
    } finally {
      inboxLoadingMore = false;
      if (run === inboxRun && String(currentBot?._id) === botId) renderChatList();
    }
  }

  function renderChatMessages(messages) {
    const msgContainer = document.getElementById('chatMessagesContainer');
    if (!msgContainer) return;
    msgContainer.setAttribute('aria-busy', 'false');
    msgContainer.innerHTML = '';

    (messages || []).forEach(msg => {
      const isUser = msg.role === 'user' || msg.sender === 'user';
      const textContent = msg.content || msg.text || msg.message || '';

      const bubbleRow = document.createElement('div');
      bubbleRow.style.display = 'flex';
      bubbleRow.style.justifyContent = isUser ? 'flex-end' : 'flex-start';
      bubbleRow.style.marginBottom = '12px';

      const bubble = document.createElement('div');
      bubble.style.padding = '10px 16px';
      bubble.style.borderRadius = isUser ? '12px 12px 0 12px' : '12px 12px 12px 0';
      bubble.style.background = isUser ? 'var(--gradient)' : 'rgba(255,255,255,0.04)';
      bubble.style.border = isUser ? 'none' : '1px solid var(--glass-border)';
      bubble.style.maxWidth = '70%';
      bubble.style.fontSize = '14px';
      bubble.textContent = textContent;

      bubbleRow.appendChild(bubble);
      msgContainer.appendChild(bubbleRow);
    });

    msgContainer.scrollTop = msgContainer.scrollHeight;
  }

  async function selectChat(chat) {
    const run = ++selectChatRun;
    const previousId = selectedConversationId;
    selectedConversationId = chat._id;
    // Point 26: the active highlight is a two-row change, not a list change.
    if (!patchChatRow(chat)) {
      renderChatList();
    } else if (previousId && String(previousId) !== String(chat._id)) {
      const previous = conversations.find((c) => String(c._id) === String(previousId));
      if (previous) patchChatRow(previous);
    }

    const t = translations[currentLanguage] || translations.en;
    document.getElementById('chatActiveUser').removeAttribute('data-i18n');
    document.getElementById('chatActiveChannel').removeAttribute('data-i18n');
    document.getElementById('chatActiveUser').textContent = chat.username || t.inbox_default_name;
    document.getElementById('chatActiveChannel').textContent = chat.channel ? chat.channel.toUpperCase() : t.inbox_default_channel;

    // Enable inputs
    document.getElementById('chatReplyInput').removeAttribute('disabled');
    document.getElementById('chatSendBtn').removeAttribute('disabled');
    const autoReplyToggle = document.getElementById('autoReplyToggle');
    autoReplyToggle.removeAttribute('disabled');
    // Off for a real handoff and for a thread the handoff cap parked, because
    // in both cases the bot is not replying. Flipping it back on releases the
    // cap on the server and the bot replies again.
    autoReplyToggle.checked = chat.isHumanHandling !== true && !chat.handoffCappedAt;

    copilotEditMode = false;
    copilotEditingDraftId = null;
    renderCopilotDraftCard(chat);

    const msgContainer = document.getElementById('chatMessagesContainer');
    if (Array.isArray(chat.messages)) {
      renderChatMessages(chat.messages);
      return;
    }

    const botId = String(chat.botId || currentBot?._id || '');
    const chatId = String(chat._id);
    if (!botId || !chat.userId || (chat.messageCount === 0 && !chat.lastMessage)) {
      chat.messages = [];
      renderChatMessages([]);
      return;
    }

    if (msgContainer) {
      msgContainer.setAttribute('aria-busy', 'true');
      msgContainer.innerHTML = renderLoadingSkeletonContainer(
        renderThreadSkeletonBubbles(4),
        dashboardT('inbox_loading')
      );
    }

    try {
      const threadRes = await dashboardRequest(
        `/api/conversations/${encodeURIComponent(botId)}/${encodeURIComponent(chat.userId)}`
      );
      if (run !== selectChatRun || String(selectedConversationId) !== chatId || String(currentBot?._id) !== botId) {
        return;
      }
      const list = Array.isArray(threadRes) ? threadRes : (Array.isArray(threadRes?.data) ? threadRes.data : []);
      const matched = list.find((c) => String(c._id) === chatId)
        || list.find((c) => c.channel === chat.channel)
        || list[0];
      const loadedMessages = Array.isArray(matched?.messages) ? matched.messages : [];
      chat.messages = loadedMessages;
      if (loadedMessages.length > 0) {
        chat.lastMessage = loadedMessages[loadedMessages.length - 1];
        chat.messageCount = loadedMessages.length;
      }
      renderChatMessages(loadedMessages);
    } catch (err) {
      console.error('Failed to load conversation thread:', err);
      if (run !== selectChatRun || String(selectedConversationId) !== chatId || String(currentBot?._id) !== botId) {
        return;
      }
      if (msgContainer) {
        if (window.ZainBotFeedback) {
          window.ZainBotFeedback.renderState(
            msgContainer,
            { phase: 'error', key: 'inbox_load_error' },
            { t: dashboardT, onRetry: () => selectChat(chat) }
          );
        } else {
          msgContainer.setAttribute('aria-busy', 'false');
          msgContainer.innerHTML = `<div style="padding:20px; text-align:center; color:var(--red);">${escapeHtml(t.inbox_load_error)}</div>`;
        }
      }
    }
  }

  // Handle take-over manual reply
  // D04d: single-flight via runExclusive (Enter+click = ONE POST) with a
  // bot/chat/text snapshot taken at send time. A delayed response never
  // clears a NEW draft and never bubbles into another conversation.
  // delivered:false is surfaced distinctly; failures notify once with an
  // outcome-unknown-safe message and NEVER auto-resend.
  const chatReplyInput = document.getElementById('chatReplyInput');
  const chatSendBtn = document.getElementById('chatSendBtn');

  function appendReplyBubble(text, showNotSentNote, t) {
    const msgContainer = document.getElementById('chatMessagesContainer');
    const bubbleRow = document.createElement('div');
    bubbleRow.style.display = 'flex';
    bubbleRow.style.justifyContent = 'flex-start';
    bubbleRow.style.marginBottom = '12px';

    const bubble = document.createElement('div');
    bubble.style.padding = '10px 16px';
    bubble.style.borderRadius = '12px 12px 12px 0';
    bubble.style.background = 'rgba(255,255,255,0.04)';
    bubble.style.border = '1px solid var(--glass-border)';
    bubble.style.maxWidth = '70%';
    bubble.style.fontSize = '14px';
    bubble.textContent = text;

    bubbleRow.appendChild(bubble);
    msgContainer.appendChild(bubbleRow);
    if (showNotSentNote) {
      const note = document.createElement('div');
      note.style.cssText = 'font-size:11px; color:var(--text-muted); margin:-6px 0 12px 4px;';
      note.textContent = t.inbox_reply_saved_not_sent;
      msgContainer.appendChild(note);
    }
    msgContainer.scrollTop = msgContainer.scrollHeight;
  }

  async function postManualReply(snapshot) {
    const t = translations[currentLanguage] || translations.en;
    const res = await dashboardRequest('/api/messages/reply', {
      method: 'POST',
      body: JSON.stringify({
        conversationId: snapshot.chatId,
        content: snapshot.text
      })
    }, { operation: 'mutation' });

    if (!res || !res.success) {
      notifyDashboard('error', 'inbox_reply_failed');
      throw new Error('Manual reply failed');
    }

    // Record into the SNAPSHOT conversation, never the currently selected one.
    const target = conversations.find(c => String(c._id) === snapshot.chatId);
    if (target) {
      const replyMsg = { role: 'assistant', sender: 'bot', content: snapshot.text, text: snapshot.text, manual: true, timestamp: new Date().toISOString() };
      if (Array.isArray(target.messages)) {
        target.messages.push(replyMsg);
      }
      target.lastMessage = replyMsg;
      target.messageCount = (Number.isFinite(target.messageCount) ? target.messageCount : 0) + 1;
    }
    if (String(selectedConversationId) === snapshot.chatId) {
      // Clear only the sent text: a NEW draft typed meanwhile is kept.
      if (chatReplyInput.value.trim() === snapshot.text) chatReplyInput.value = '';
      appendReplyBubble(snapshot.text, res.delivered === false, t);
      renderChatList();
    } else if (target) {
      renderChatList();
    }
  }

  async function sendManualReply() {
    const text = chatReplyInput.value.trim();
    const chatId = selectedConversationId ? String(selectedConversationId) : '';
    const botId = currentBot ? String(currentBot._id) : '';
    if (!text || !chatId || !botId) return;
    const snapshot = { botId, chatId, text };
    const key = `manual-reply:${botId}:${chatId}`;
    const core = window.ZainBotRequest;
    const run = core && typeof core.runExclusive === 'function'
      ? (k, op) => core.runExclusive(k, op)
      : (k, op) => op();
    const feedback = window.ZainBotFeedback;
    const guarded = feedback && typeof feedback.withPending === 'function'
      ? () => feedback.withPending(key, [chatSendBtn], () => postManualReply(snapshot))
      : () => postManualReply(snapshot);
    try {
      await run(key, guarded);
    } catch (e) {
      console.error(e);
    }
  }

  if (chatSendBtn) {
    chatSendBtn.addEventListener('click', sendManualReply);
  }
  if (chatReplyInput) {
    chatReplyInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') sendManualReply();
    });
  }

  // Human handoff toggle: turning auto-reply off hands the chat to a human
  const autoReplyToggleEl = document.getElementById('autoReplyToggle');
  if (autoReplyToggleEl) {
    autoReplyToggleEl.addEventListener('change', async () => {
      if (!selectedConversationId) return;
      try {
        const nextIsHuman = !autoReplyToggleEl.checked;
        await apiFetch(`/api/messages/conversations/${selectedConversationId}/handoff`, {
          method: 'PATCH',
          body: JSON.stringify({ isHumanHandling: nextIsHuman })
        });
        const target = conversations.find((c) => String(c._id) === String(selectedConversationId));
        if (target) target.isHumanHandling = nextIsHuman;
      } catch (e) {
        console.error(e);
      }
    });
  }

  // ===== Copilot Pending Drafts (Inbox One-Tap Approval + Visibility-Aware Polling) =====
  const COPILOT_POLL_INTERVAL_MS = 12000;
  const copilotDraftsByConvId = new Map();
  let copilotPollTimer = null;
  let copilotEditMode = false;
  let copilotEditingDraftId = null;

  function isInboxTabActive() {
    const page = document.getElementById('page-inbox');
    return Boolean(page && page.classList.contains('active'));
  }

  function updatePendingDraftsBadges() {
    const count = copilotDraftsByConvId.size;
    const t = translations[currentLanguage] || translations.en;
    const menuBadge = document.getElementById('inboxPendingDraftsBadge');
    if (menuBadge) {
      menuBadge.textContent = String(count);
      menuBadge.style.display = count > 0 ? 'inline-flex' : 'none';
    }
    const headerBadge = document.getElementById('inboxPendingCountBadge');
    if (headerBadge) {
      headerBadge.textContent = count > 0 ? `${count} ${t.copilot_pending_count}` : '';
      headerBadge.style.display = count > 0 ? 'inline-flex' : 'none';
    }
  }

  function syncCopilotDraftsFromConversations() {
    copilotDraftsByConvId.clear();
    conversations.forEach((chat) => {
      if (chat && chat.pendingDraft && chat.pendingDraft._id) {
        copilotDraftsByConvId.set(String(chat._id), chat.pendingDraft);
      }
    });
    updatePendingDraftsBadges();
  }

  function hideCopilotDraftCard() {
    const card = document.getElementById('copilotDraftCard');
    if (card) card.style.display = 'none';
    copilotEditMode = false;
    copilotEditingDraftId = null;
  }

  function setCopilotCardEditMode(editing, draft) {
    copilotEditMode = Boolean(editing);
    copilotEditingDraftId = editing && draft ? String(draft._id) : null;
    const previewEl = document.getElementById('copilotDraftPreview');
    const editWrap = document.getElementById('copilotDraftEditWrap');
    const textarea = document.getElementById('copilotEditTextarea');
    const sendBtn = document.getElementById('copilotSendBtn');
    const editBtn = document.getElementById('copilotEditBtn');
    const confirmEditBtn = document.getElementById('copilotConfirmEditBtn');
    const cancelEditBtn = document.getElementById('copilotCancelEditBtn');
    const regenBtn = document.getElementById('copilotRegenerateBtn');

    if (previewEl) previewEl.style.display = editing ? 'none' : 'block';
    if (editWrap) editWrap.style.display = editing ? 'block' : 'none';
    if (editing && textarea && draft) {
      textarea.value = draft.suggestedReply || '';
      textarea.focus();
    }
    if (sendBtn) sendBtn.style.display = editing ? 'none' : 'inline-flex';
    if (editBtn) editBtn.style.display = editing ? 'none' : 'inline-flex';
    if (confirmEditBtn) confirmEditBtn.style.display = editing ? 'inline-flex' : 'none';
    if (cancelEditBtn) cancelEditBtn.style.display = editing ? 'inline-flex' : 'none';
    if (regenBtn) regenBtn.style.display = editing ? 'none' : 'inline-flex';
  }

  function renderCopilotDraftCard(chat) {
    const card = document.getElementById('copilotDraftCard');
    if (!card) return;
    const targetChat = chat || conversations.find((c) => String(c._id) === String(selectedConversationId));
    if (!targetChat) {
      hideCopilotDraftCard();
      return;
    }
    const draft = copilotDraftsByConvId.get(String(targetChat._id));
    if (!draft) {
      hideCopilotDraftCard();
      return;
    }

    const t = translations[currentLanguage] || translations.en;
    card.style.display = 'block';
    card.dataset.draftId = String(draft._id);

    const timeEl = document.getElementById('copilotDraftTime');
    if (timeEl && draft.createdAt) {
      try {
        timeEl.textContent = new Date(draft.createdAt).toLocaleTimeString(
          currentLanguage === 'ar' ? 'ar-EG' : 'en-US',
          { hour: '2-digit', minute: '2-digit' }
        );
      } catch (_e) {
        timeEl.textContent = '';
      }
    }

    const snippetEl = document.getElementById('copilotDraftSnippet');
    if (snippetEl) {
      if (draft.customerMessageSnippet) {
        snippetEl.textContent = `${t.copilot_customer_asked} ${draft.customerMessageSnippet}`;
        snippetEl.style.display = 'block';
      } else {
        snippetEl.style.display = 'none';
      }
    }

    const previewEl = document.getElementById('copilotDraftPreview');
    if (previewEl) {
      previewEl.textContent = draft.suggestedReply || '';
    }

    // Preserve active editing session if polling refreshed the same draft
    if (copilotEditMode && copilotEditingDraftId === String(draft._id)) {
      return;
    }
    setCopilotCardEditMode(false, draft);
  }

  async function refreshCopilotDrafts({ silent = true } = {}) {
    if (!currentBot || document.hidden || !isInboxTabActive()) return;
    const botId = String(currentBot._id);
    try {
      const res = await dashboardRequest(`/api/copilot/drafts?botId=${encodeURIComponent(botId)}`);
      if (!res || !res.success || !Array.isArray(res.drafts) || String(currentBot?._id) !== botId) return;
      const nextMap = new Map();
      res.drafts.forEach((draft) => {
        const convKey = String(draft.conversationId);
        if (!nextMap.has(convKey)) nextMap.set(convKey, draft);
      });
      // Point 26: this runs on a timer, so it must not rebuild the list every
      // time. Rows whose draft state did not change are left alone. A row that
      // gained or lost a draft changes the list order (drafts sort first), and
      // that is the one case that still needs a full render.
      const hadDraft = new Map(conversations.map((c) => [String(c._id), copilotDraftsByConvId.has(String(c._id))]));
      copilotDraftsByConvId.clear();
      nextMap.forEach((draft, key) => copilotDraftsByConvId.set(key, draft));
      let orderChanged = false;
      conversations.forEach((chat) => {
        const key = String(chat._id);
        const d = copilotDraftsByConvId.get(key) || null;
        chat.pendingDraft = d;
        chat.hasPendingDraft = Boolean(d);
        if (hadDraft.get(key) !== Boolean(d)) orderChanged = true;
      });
      if (orderChanged) {
        renderChatList();
      } else {
        conversations.forEach((chat) => { patchChatRow(chat); });
      }
      if (selectedConversationId) {
        const active = conversations.find((c) => String(c._id) === String(selectedConversationId));
        if (active) renderCopilotDraftCard(active);
      }
    } catch (err) {
      if (!silent) console.error('copilot_drafts_poll_error', err);
    }
  }

  function stopCopilotPolling() {
    if (copilotPollTimer) {
      clearInterval(copilotPollTimer);
      copilotPollTimer = null;
    }
  }

  function startCopilotPolling() {
    stopCopilotPolling();
    if (!currentBot || !isInboxTabActive() || document.hidden) return;
    copilotPollTimer = setInterval(() => {
      if (document.hidden || !isInboxTabActive()) {
        stopCopilotPolling();
        return;
      }
      refreshCopilotDrafts({ silent: true });
    }, COPILOT_POLL_INTERVAL_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopCopilotPolling();
    } else if (isInboxTabActive() && currentBot) {
      refreshCopilotDrafts({ silent: true });
      startCopilotPolling();
    }
  });

  function getActiveCopilotDraft() {
    if (!selectedConversationId) return null;
    return copilotDraftsByConvId.get(String(selectedConversationId)) || null;
  }

  async function runCopilotDraftAction(actionKey, buttons, fn) {
    const core = window.ZainBotRequest;
    const run = core && typeof core.runExclusive === 'function'
      ? (k, op) => core.runExclusive(k, op)
      : (_k, op) => op();
    const feedback = window.ZainBotFeedback;
    const guarded = feedback && typeof feedback.withPending === 'function'
      ? () => feedback.withPending(actionKey, buttons.filter(Boolean), fn)
      : fn;
    return run(actionKey, guarded);
  }

  function handleCopilotAfterSend(chatId, sentText, delivered, isEdited) {
    const t = translations[currentLanguage] || translations.en;
    copilotDraftsByConvId.delete(String(chatId));
    const target = conversations.find((c) => String(c._id) === String(chatId));
    if (target) {
      const sentMsg = { role: 'assistant', sender: 'bot', content: sentText, text: sentText, timestamp: new Date().toISOString() };
      target.pendingDraft = null;
      target.hasPendingDraft = false;
      if (Array.isArray(target.messages)) {
        target.messages.push(sentMsg);
      }
      target.lastMessage = sentMsg;
      target.messageCount = (Number.isFinite(target.messageCount) ? target.messageCount : 0) + 1;
    }
    if (String(selectedConversationId) === String(chatId)) {
      hideCopilotDraftCard();
      appendReplyBubble(sentText, delivered === false, t);
    }
    renderChatList();
    notifyDashboard('success', isEdited ? 'copilot_edited_sent_success' : 'copilot_sent_success');
  }

  function handleCopilotErrorResponse(res) {
    if (res && (res.code === 'CHANNELS_DISABLED' || res.error === 'CHANNELS_DISABLED')) {
      notifyDashboard('error', 'copilot_channels_disabled');
      return;
    }
    notifyDashboard('error', 'copilot_action_failed');
  }

  const copilotSendBtn = document.getElementById('copilotSendBtn');
  const copilotEditBtn = document.getElementById('copilotEditBtn');
  const copilotConfirmEditBtn = document.getElementById('copilotConfirmEditBtn');
  const copilotCancelEditBtn = document.getElementById('copilotCancelEditBtn');
  const copilotDiscardBtn = document.getElementById('copilotDiscardBtn');
  const copilotRegenerateBtn = document.getElementById('copilotRegenerateBtn');

  if (copilotSendBtn) {
    copilotSendBtn.addEventListener('click', async () => {
      const draft = getActiveCopilotDraft();
      const chatId = selectedConversationId ? String(selectedConversationId) : '';
      if (!draft || !chatId) return;
      try {
        await runCopilotDraftAction(`copilot-send:${draft._id}`, [copilotSendBtn, copilotEditBtn, copilotDiscardBtn, copilotRegenerateBtn], async () => {
          const res = await dashboardRequest(`/api/copilot/drafts/${draft._id}/send`, {
            method: 'POST',
            body: JSON.stringify({ mode: 'approve' }),
          }, { operation: 'mutation' });
          if (!res || !res.success) {
            handleCopilotErrorResponse(res);
            return;
          }
          handleCopilotAfterSend(chatId, draft.suggestedReply, res.delivered, false);
        });
      } catch (err) {
        console.error('copilot_send_failed', err);
        handleCopilotErrorResponse(err?.data || err);
      }
    });
  }

  if (copilotEditBtn) {
    copilotEditBtn.addEventListener('click', () => {
      const draft = getActiveCopilotDraft();
      if (!draft) return;
      setCopilotCardEditMode(true, draft);
    });
  }

  if (copilotCancelEditBtn) {
    copilotCancelEditBtn.addEventListener('click', () => {
      const draft = getActiveCopilotDraft();
      setCopilotCardEditMode(false, draft);
    });
  }

  if (copilotConfirmEditBtn) {
    copilotConfirmEditBtn.addEventListener('click', async () => {
      const draft = getActiveCopilotDraft();
      const chatId = selectedConversationId ? String(selectedConversationId) : '';
      const textarea = document.getElementById('copilotEditTextarea');
      const editedText = textarea ? textarea.value.trim() : '';
      if (!draft || !chatId || !editedText) return;
      try {
        await runCopilotDraftAction(`copilot-edit:${draft._id}`, [copilotConfirmEditBtn, copilotCancelEditBtn, copilotDiscardBtn], async () => {
          const res = await dashboardRequest(`/api/copilot/drafts/${draft._id}/edit-and-send`, {
            method: 'POST',
            body: JSON.stringify({ editedReply: editedText }),
          }, { operation: 'mutation' });
          if (!res || !res.success) {
            handleCopilotErrorResponse(res);
            return;
          }
          handleCopilotAfterSend(chatId, editedText, res.delivered, true);
        });
      } catch (err) {
        console.error('copilot_edit_send_failed', err);
        handleCopilotErrorResponse(err?.data || err);
      }
    });
  }

  if (copilotDiscardBtn) {
    copilotDiscardBtn.addEventListener('click', async () => {
      const draft = getActiveCopilotDraft();
      const chatId = selectedConversationId ? String(selectedConversationId) : '';
      if (!draft || !chatId) return;
      try {
        await runCopilotDraftAction(`copilot-discard:${draft._id}`, [copilotDiscardBtn, copilotSendBtn, copilotEditBtn, copilotConfirmEditBtn, copilotRegenerateBtn], async () => {
          const res = await dashboardRequest(`/api/copilot/drafts/${draft._id}/discard`, {
            method: 'POST',
          }, { operation: 'mutation' });
          if (!res || !res.success) {
            handleCopilotErrorResponse(res);
            return;
          }
          copilotDraftsByConvId.delete(chatId);
          const target = conversations.find((c) => String(c._id) === chatId);
          if (target) {
            target.pendingDraft = null;
            target.hasPendingDraft = false;
          }
          if (String(selectedConversationId) === chatId) {
            hideCopilotDraftCard();
          }
          renderChatList();
          notifyDashboard('success', 'copilot_discarded_success');
        });
      } catch (err) {
        console.error('copilot_discard_failed', err);
        handleCopilotErrorResponse(err?.data || err);
      }
    });
  }

  if (copilotRegenerateBtn) {
    copilotRegenerateBtn.addEventListener('click', async () => {
      const draft = getActiveCopilotDraft();
      const chatId = selectedConversationId ? String(selectedConversationId) : '';
      if (!draft || !chatId) return;
      try {
        await runCopilotDraftAction(`copilot-regen:${draft._id}`, [copilotRegenerateBtn, copilotSendBtn, copilotEditBtn, copilotDiscardBtn], async () => {
          const res = await dashboardRequest(`/api/copilot/drafts/${draft._id}/regenerate`, {
            method: 'POST',
          }, { operation: 'mutation' });
          if (!res || !res.success || !res.draft) {
            handleCopilotErrorResponse(res);
            return;
          }
          copilotDraftsByConvId.set(chatId, res.draft);
          const target = conversations.find((c) => String(c._id) === chatId);
          if (target) {
            target.pendingDraft = res.draft;
            target.hasPendingDraft = true;
          }
          if (String(selectedConversationId) === chatId) {
            copilotEditMode = false;
            copilotEditingDraftId = null;
            renderCopilotDraftCard(target);
          }
          renderChatList();
          notifyDashboard('success', 'copilot_regenerated_success');
        });
      } catch (err) {
        console.error('copilot_regenerate_failed', err);
        handleCopilotErrorResponse(err?.data || err);
      }
    });
  }

  // 3. AI TRAINING CENTER LOADER
  let faqs = [];
  let generalInstructions = [];

  async function loadTrainingData() {
    if (!currentBot) return;

    try {
      // Get bot guidelines
      const res = await dashboardRequest(`/api/bots/${currentBot._id}`);
      if (res && res.success) {
        document.getElementById('botWelcomeMessage').value = res.data.welcomeMessage || '';
        document.getElementById('botCustomPrompt').value = res.data.customInstructions || '';
      }

      // Get FAQs (type qa only)
      const faqRes = await dashboardRequest(`/api/rules?botId=${currentBot._id}&type=qa`);
      if (faqRes && faqRes.success) {
        faqs = faqRes.data;
        renderFaqs();
      } else if (faqRes && Array.isArray(faqRes.rules)) {
        // fallback for bare {rules} shape
        faqs = faqRes.rules;
        renderFaqs();
      }

      // Get general agent instructions (legacy "عامة" rules — bot identity)
      const instrRes = await dashboardRequest(`/api/rules?botId=${currentBot._id}&type=general`);
      if (instrRes && instrRes.success) {
        generalInstructions = instrRes.data;
        renderGeneralInstructions();
      } else if (instrRes && Array.isArray(instrRes.rules)) {
        generalInstructions = instrRes.rules;
        renderGeneralInstructions();
      } else if (instrRes && Array.isArray(instrRes)) {
        generalInstructions = instrRes;
        renderGeneralInstructions();
      }
    } catch (e) {
      console.error(e);
      // Reads keep previously loaded data; the failure announces instead of
      // wiping the lists into a misleading empty state.
      notifyDashboard('error', 'training_load_failed');
    }
  }

  function renderFaqs() {
    const faqListContainer = document.getElementById('faqListContainer');
    if (!faqListContainer) return;
    faqListContainer.innerHTML = '';

    if (faqs.length === 0) {
      const emptyState = document.createElement('div');
      emptyState.style.cssText = 'text-align:center; padding:20px; color:var(--text-muted);';
      emptyState.textContent = (translations[currentLanguage] || translations.en).training_empty_faqs;
      faqListContainer.appendChild(emptyState);
      return;
    }

    faqs.forEach(rule => {
      const card = document.createElement('div');
      card.className = 'glass-card';
      card.style.padding = '14px 18px';
      card.style.display = 'flex';
      card.style.justifyContent = 'space-between';
      card.style.alignItems = 'center';

      card.innerHTML = `
        <div style="flex:1; overflow:hidden;">
          <h4 style="font-size:14px; margin-bottom:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">Q: ${rule.content?.question || ''}</h4>
          <p style="font-size:12px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">A: ${rule.content?.answer || ''}</p>
        </div>
        <div style="display:flex; gap:10px;">
          <button class="btn btn-secondary btn-sm" onclick="editFaq('${rule._id}')" style="padding:6px 10px;"><i class="fas fa-edit"></i></button>
          <button class="btn btn-secondary btn-sm" onclick="deleteFaq('${rule._id}')" style="padding:6px 10px; border-color:rgba(239, 68, 68, 0.3); color:var(--red);"><i class="fas fa-trash"></i></button>
        </div>
      `;

      faqListContainer.appendChild(card);
    });
  }

  function renderGeneralInstructions() {
    const container = document.getElementById('instructionListContainer');
    if (!container) return;
    container.innerHTML = '';

    if (generalInstructions.length === 0) {
      const emptyState = document.createElement('div');
      emptyState.style.cssText = 'text-align:center; padding:20px; color:var(--text-muted);';
      emptyState.textContent = (translations[currentLanguage] || translations.en).training_empty_general;
      container.appendChild(emptyState);
      return;
    }

    generalInstructions.forEach(rule => {
      const card = document.createElement('div');
      card.className = 'glass-card';
      card.style.padding = '14px 18px';
      card.style.display = 'flex';
      card.style.justifyContent = 'space-between';
      card.style.alignItems = 'center';
      const raw = typeof rule.content === 'string' ? rule.content : (rule.content?.value || '');
      const preview = raw.length > 120 ? raw.slice(0, 120) + '…' : raw;

      card.innerHTML = `
        <div style="flex:1; overflow:hidden;">
          <p style="font-size:13px; color:var(--text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${preview.replace(/</g,'&lt;')}</p>
        </div>
        <div style="display:flex; gap:10px; flex-shrink:0; margin-inline-start:12px;">
          <button class="btn btn-secondary btn-sm" onclick="editInstruction('${rule._id}')" style="padding:6px 10px;"><i class="fas fa-edit"></i></button>
          <button class="btn btn-secondary btn-sm" onclick="deleteInstruction('${rule._id}')" style="padding:6px 10px; border-color:rgba(239, 68, 68, 0.3); color:var(--red);"><i class="fas fa-trash"></i></button>
        </div>
      `;
      container.appendChild(card);
    });
  }

  // General instruction modal wiring
  const instructionForm = document.getElementById('instructionForm');
  const instructionModal = document.getElementById('instructionModal');

  // E02a: instructionModal runs on the shared focus lifecycle
  // (window.ZainBotA11y, §7.3). The helper owns focus/stack/inert only;
  // `.active` stays the visual switch — removed by onClose and by the
  // explicit fallback in closeInstructionModal. No timers belong here.
  const openInstructionModal = (opener) => {
    if (!instructionModal) return;
    instructionModal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(instructionModal, {
          opener: opener && opener.nodeType === 1 ? opener : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => instructionModal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };
  const closeInstructionModal = () => {
    if (!instructionModal) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(instructionModal);
      }
    } catch (err) {
      console.error(err);
    } finally {
      instructionModal.classList.remove('active');
    }
  };

  document.getElementById('addInstructionBtn')?.addEventListener('click', (event) => {
    document.getElementById('instructionModalTitle').textContent = (translations[currentLanguage] || translations.en).instruction_modal_add;
    document.getElementById('instructionIdInput').value = '';
    document.getElementById('instructionContentInput').value = '';
    openInstructionModal(event?.currentTarget);
  });

  instructionModal?.querySelectorAll('.modal-close-btn').forEach(btn => {
    btn.addEventListener('click', () => closeInstructionModal());
  });

  if (instructionForm) {
    instructionForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const content = document.getElementById('instructionContentInput').value.trim();
      if (!content) return;
      // D09: single-flight save (no duplicate instructions); drafts stay in
      // the open modal on every failure path.
      const core = window.ZainBotRequest;
      const run = core && typeof core.runExclusive === 'function'
        ? (k, op) => core.runExclusive(k, op)
        : (k, op) => op();
      const feedback = window.ZainBotFeedback;
      const submitBtn = instructionForm.querySelector('[type="submit"]');
      const guarded = feedback && typeof feedback.withPending === 'function' && submitBtn
        ? () => feedback.withPending('instruction-save', [submitBtn], () => saveInstruction(content))
        : () => saveInstruction(content);
      try {
        await run('instruction-save', guarded);
      } catch (err) {
        console.error(err);
      }

      async function saveInstruction(body) {
        const instrId = document.getElementById('instructionIdInput').value;
        const url = instrId ? `/api/rules/${instrId}` : '/api/rules';
        const method = instrId ? 'PUT' : 'POST';
        try {
          const payload = instrId ? { content: body } : { botId: currentBot._id, type: 'general', content: body };
          const res = await dashboardRequest(url, { method, body: JSON.stringify(payload) }, { operation: 'mutation' });
          if (res && res.success) {
            closeInstructionModal();
            loadTrainingData();
          } else {
            alert((translations[currentLanguage] || translations.en).instruction_save_failed);
          }
        } catch (err) {
          console.error(err);
          alert((translations[currentLanguage] || translations.en).instruction_save_failed);
        }
      }
    });
  }

  window.editInstruction = function(id) {
    const rule = generalInstructions.find(r => r._id === id);
    if (!rule) return;
    const raw = typeof rule.content === 'string' ? rule.content : (rule.content?.value || '');
    document.getElementById('instructionModalTitle').textContent = (translations[currentLanguage] || translations.en).instruction_modal_edit;
    document.getElementById('instructionIdInput').value = rule._id;
    document.getElementById('instructionContentInput').value = raw;
    openInstructionModal(document.activeElement);
  };

  window.deleteInstruction = async function(id) {
    if (!confirm((translations[currentLanguage] || translations.en).instruction_delete_confirm)) return;
    try {
      await withEntityLock(`training-rule:${id}`, id, async () => {
        const res = await dashboardRequest(`/api/rules/${id}`, { method: 'DELETE' }, { operation: 'mutation' });
        if (res && res.success) {
          loadTrainingData();
        } else {
          alert((translations[currentLanguage] || translations.en).instruction_save_failed);
        }
      });
    } catch (e) {
      console.error(e);
      alert((translations[currentLanguage] || translations.en).instruction_save_failed);
    }
  };

  // FAQ Forms submission
  const faqForm = document.getElementById('faqForm');
  const faqModal = document.getElementById('faqModal');

  // E02b: faqModal runs on the shared focus lifecycle
  // (window.ZainBotA11y, §7.3), same pattern as E02a. The helper owns
  // focus/stack/inert only; `.active` stays the visual switch — removed by
  // onClose and by the explicit fallback in closeFaqModal. FAQ owns no
  // timers or polling, so onClose has nothing else to clean up.
  const openFaqModal = (opener) => {
    if (!faqModal) return;
    faqModal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(faqModal, {
          opener: opener && opener.nodeType === 1 ? opener : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => faqModal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };
  const closeFaqModal = () => {
    if (!faqModal) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(faqModal);
      }
    } catch (err) {
      console.error(err);
    } finally {
      faqModal.classList.remove('active');
    }
  };

  if (faqForm) {
    faqForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const question = document.getElementById('faqQuestionInput').value.trim();
      const answer = document.getElementById('faqAnswerInput').value.trim();
      const faqId = document.getElementById('faqIdInput').value;

      // D09: single-flight save (no duplicate FAQs); drafts stay in the open
      // modal on every failure path.
      const core = window.ZainBotRequest;
      const run = core && typeof core.runExclusive === 'function'
        ? (k, op) => core.runExclusive(k, op)
        : (k, op) => op();
      const feedback = window.ZainBotFeedback;
      const submitBtn = faqForm.querySelector('[type="submit"]');
      const guarded = feedback && typeof feedback.withPending === 'function' && submitBtn
        ? () => feedback.withPending('faq-save', [submitBtn], () => saveFaq(question, answer, faqId))
        : () => saveFaq(question, answer, faqId);
      try {
        await run('faq-save', guarded);
      } catch (err) {
        console.error(err);
      }

      async function saveFaq(q, a, id) {
        const url = id ? `/api/rules/${id}` : '/api/rules';
        const method = id ? 'PUT' : 'POST';
        try {
          const res = await dashboardRequest(url, {
            method,
            body: JSON.stringify({
              botId: currentBot._id,
              type: 'qa',
              content: { question: q, answer: a }
            })
          }, { operation: 'mutation' });

          if (res && res.success) {
            closeFaqModal();
            loadTrainingData();
          } else {
            alert((translations[currentLanguage] || translations.en).faq_save_failed);
          }
        } catch (err) {
          console.error(err);
          alert((translations[currentLanguage] || translations.en).faq_save_failed);
        }
      }
    });
  }

  // Guidelines form
  const promptTrainingForm = document.getElementById('promptTrainingForm');
  if (promptTrainingForm) {
    promptTrainingForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const welcomeMessage = document.getElementById('botWelcomeMessage').value.trim();
      const customInstructions = document.getElementById('botCustomPrompt').value.trim();

      // D09: single-flight save; inputs are untouched on failure.
      const core = window.ZainBotRequest;
      const run = core && typeof core.runExclusive === 'function'
        ? (k, op) => core.runExclusive(k, op)
        : (k, op) => op();
      const feedback = window.ZainBotFeedback;
      const submitBtn = promptTrainingForm.querySelector('[type="submit"]');
      const guarded = feedback && typeof feedback.withPending === 'function' && submitBtn
        ? () => feedback.withPending('guidelines-save', [submitBtn], () => saveGuidelines(welcomeMessage, customInstructions))
        : () => saveGuidelines(welcomeMessage, customInstructions);
      try {
        await run('guidelines-save', guarded);
      } catch (err) {
        console.error(err);
      }

      async function saveGuidelines(welcome, instructions) {
        try {
          const res = await dashboardRequest(`/api/bots/${currentBot._id}`, {
            method: 'PUT',
            body: JSON.stringify({
              welcomeMessage: welcome,
              customInstructions: instructions
            })
          }, { operation: 'mutation' });
          if (res && res.success) {
            alert((translations[currentLanguage] || translations.en).training_guidelines_saved);
          } else {
            alert((translations[currentLanguage] || translations.en).training_guidelines_failed);
          }
        } catch (err) {
          console.error(err);
          alert((translations[currentLanguage] || translations.en).training_guidelines_failed);
        }
      }
    });
  }

  // 4. CONNECTIONS LOADER
  let channelStatusSnapshot = null;

  // Only the WhatsApp session and Telegram account link have status endpoints.
  // Meta page IDs are configuration, not evidence of a live connection.
  function deriveChannelStates(bot, whatsapp, telegram, activity) {
    if (bot.isActive === false) return Object.fromEntries(
      ['whatsapp', 'facebook', 'instagram', 'telegram'].map(channel => [channel, 'inactive'])
    );
    const connections = bot.connections || {};
    const hasActivity = (channel) => Boolean(activity && activity[channel] && activity[channel].verified);
    const states = {
      whatsapp: whatsapp == null ? 'unavailable'
        : whatsapp.status === 'connected' ? (hasActivity('whatsapp') ? 'wa_verified' : 'wa_connected')
          : whatsapp.status === 'disconnected' && !connections.whatsapp && !hasActivity('whatsapp') ? 'not_setup' : 'wa_attention',
      facebook: connections.facebook ? (hasActivity('facebook') ? 'fb_verified' : 'unverified') : 'not_setup',
      instagram: connections.instagram ? (hasActivity('instagram') ? 'ig_verified' : 'unverified') : 'not_setup',
      telegram: telegram == null ? 'unavailable' : telegram.linked ? 'tg_linked' : 'not_setup'
    };
    if (bot.autoReplyEnabled === false) {
      for (const channel of ['whatsapp', 'facebook', 'instagram']) {
        if (states[channel] !== 'not_setup' && states[channel] !== 'unavailable') states[channel] = 'paused';
      }
    }
    return states;
  }

  function renderChannelStatuses(states) {
    const copy = translations[currentLanguage] || translations.en;
    for (const [channel, state] of Object.entries(states)) {
      const card = document.getElementById(`channel-card-${channel}`);
      if (!card) continue;
      card.classList.toggle('connected', ['wa_connected', 'wa_verified', 'tg_linked', 'fb_verified', 'ig_verified'].includes(state));
      card.classList.toggle('available', !['wa_connected', 'wa_verified', 'tg_linked', 'fb_verified', 'ig_verified'].includes(state));
      const label = card.querySelector('.channel-status');
      if (label) label.textContent = copy[`chan_status_${state}`];
    }
    const count = document.getElementById('statConnectedChannels');
    if (count) count.textContent = ['whatsapp', 'telegram'].filter(channel =>
      ['wa_connected', 'wa_verified', 'tg_linked'].includes(states[channel])
    ).length;
    const waRelinkBanner = document.getElementById('waRelinkBanner');
    if (waRelinkBanner) waRelinkBanner.hidden = states.whatsapp !== 'wa_attention';
  }

  async function refreshChannelStatuses(bot) {
    const botId = String(bot._id);
    if (String(channelStatusSnapshot?.botId) !== botId) {
      const count = document.getElementById('statConnectedChannels');
      if (count) count.innerHTML = renderStatSkeletonValue();
      for (const channel of ['whatsapp', 'facebook', 'instagram', 'telegram']) {
        const label = document.querySelector(`#channel-card-${channel} .channel-status`);
        if (label) label.textContent = (translations[currentLanguage] || translations.en).chan_status_checking;
      }
    }
    const [wa, tg, act] = await Promise.allSettled([
      apiFetch(`/api/whatsapp/session?botId=${encodeURIComponent(botId)}`),
      apiFetch(`/api/telegram/status?botId=${encodeURIComponent(botId)}`),
      apiFetch(`/api/bots/${encodeURIComponent(botId)}/channel-activity`)
    ]);
    if (String(currentBot?._id) !== botId) return;
    const whatsapp = wa.status === 'fulfilled' && wa.value?.success ? wa.value.data : null;
    const telegram = tg.status === 'fulfilled' && typeof tg.value?.linked === 'boolean' ? tg.value : null;
    const activity = act.status === 'fulfilled' && act.value?.success ? act.value.data : null;
    const states = deriveChannelStates(bot, whatsapp, telegram, activity);
    channelStatusSnapshot = { botId, states };
    renderChannelStatuses(states);
  }

  async function loadChannelsData() {
    loadCatalogStatus();
    if (!currentBot) return;
    const botId = String(currentBot._id);
    try {
      const res = await apiFetch(`/api/bots/${encodeURIComponent(botId)}`);
      if (String(currentBot?._id) !== botId) return;
      if (!res?.success) throw new Error('Bot status unavailable');
      await refreshChannelStatuses(res.data);
    } catch (e) {
      console.error(e);
      if (String(currentBot?._id) === botId) {
        const states = Object.fromEntries(['whatsapp', 'facebook', 'instagram', 'telegram'].map(channel => [channel, 'unavailable']));
        channelStatusSnapshot = { botId, states };
        renderChannelStatuses(states);
      }
    }
  }

  // WhatsApp disconnect UX: banner relink reuses the existing QR modal flow only.
  document.getElementById('waRelinkBtn')?.addEventListener('click', () => {
    if (typeof window.configureChannel === 'function') window.configureChannel('whatsapp');
  });

  const catalogForm = document.getElementById('storeConnectorForm');
  const catalogProvider = document.getElementById('storeProvider');
  const catalogUrl = document.getElementById('storeUrl');
  const catalogCurrency = document.getElementById('storeCurrency');
  const catalogToken = document.getElementById('storeToken');
  const catalogKey = document.getElementById('storeConsumerKey');
  const catalogSecret = document.getElementById('storeConsumerSecret');
  const catalogSyncButton = document.getElementById('syncStoreCatalog');
  const catalogSaveButton = document.getElementById('saveStoreConnector');
  const catalogStatusEl = document.getElementById('storeConnectorStatus');
  const catalogFeedbackEl = document.getElementById('storeConnectorFeedback');
  let catalogStatus = null;
  let catalogLoadFailed = false;
  let catalogBusy = false;
  let catalogRequest = 0;
  let catalogFeedbackKey = '';
  let catalogFeedbackParams = {};
  const catalogReviewButton = document.getElementById('reviewCatalogInventory');
  const catalogRecoveryPanel = document.getElementById('catalogReconciliationPanel');
  const catalogRecoveryProductsEl = document.getElementById('catalogReconciliationProducts');
  const catalogRecoveryPreviewEl = document.getElementById('catalogReconciliationPreview');
  const catalogRecoveryForm = document.getElementById('catalogReconciliationForm');
  const catalogSellableQuantity = document.getElementById('catalogSellableQuantity');
  const catalogCountConfirmed = document.getElementById('catalogReconcileConfirmed');
  let catalogRecoveryProducts = [];
  let catalogRecoveryPreview = null;


  function canManageCatalog() {
    if (!currentBot?._id || !currentUser?._id) return false;
    return String(currentBot.userId?._id || currentBot.userId) === String(currentUser._id);
  }

  function catalogText(key, params = {}) {
    return (translations[currentLanguage][key] || translations[currentLanguage].store_error_generic)
      .replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''));
  }

  function catalogErrorKey(code) {
    return ({
      INVALID_CONNECTOR_CONFIG: 'store_error_invalid_config', INVALID_ORIGIN: 'store_error_invalid_origin',
      STORE_NOT_LINKED: 'store_error_store_not_linked', OWNER_ONLY: 'store_error_owner_only',
      SYNC_IN_PROGRESS: 'store_error_sync_in_progress', CONNECTOR_NOT_CONFIGURED: 'store_error_not_configured',
      REMOTE_AUTH_FAILED: 'store_error_auth', REMOTE_REQUEST_FAILED: 'store_error_remote',
      REMOTE_TIMEOUT: 'store_error_remote', REMOTE_RESPONSE_TOO_LARGE: 'store_error_remote',
      REMOTE_INVALID_RESPONSE: 'store_error_remote', REMOTE_INVALID_PRODUCT: 'store_error_remote',
      CATALOG_LIMIT_EXCEEDED: 'store_error_limit', EMPTY_CATALOG: 'store_error_empty',
      CATALOG_RECONCILIATION_REQUIRED: 'store_error_reconcile',
      CATALOG_CHAT_WRITES_ACTIVE: 'store_error_chat_busy', CATALOG_OPEN_CHAT_ORDERS: 'store_error_chat_orders', CATALOG_SOURCE_CHANGED: 'store_error_source',
      STALE_CATALOG_SYNC: 'store_error_stale',
      CATALOG_OPEN_ORDERS: 'store_reconcile_blocked', CATALOG_QUANTITY_UNCONFIRMED: 'store_reconcile_blocked',
      CATALOG_SNAPSHOT_CHANGED: 'store_reconcile_refresh',
      CATALOG_RECONCILIATION_CONFLICT: 'store_reconcile_refresh', CATALOG_ALREADY_RECONCILED: 'store_reconcile_refresh',
      INVALID_RECONCILIATION_CONFIRMATION: 'store_reconcile_count',
      UNSAFE_HOST: 'store_error_unsafe', UNSAFE_PAGE: 'store_error_unsafe'
    })[code] || 'store_error_generic';
  }

  function catalogFeedback(key, params = {}) {
    catalogFeedbackKey = key;
    catalogFeedbackParams = params;
    catalogFeedbackEl.textContent = key ? catalogText(key, params) : '';
    document.getElementById('catalogReconciliationFeedback').textContent = catalogFeedbackEl.textContent;
  }

  function renderCatalogStatus() {
    if (!catalogForm) return;
    const woo = catalogProvider.value === 'woocommerce';
    document.getElementById('shopifyCredentials').hidden = woo;
    document.getElementById('shopifyCredentials').style.display = woo ? 'none' : 'grid';
    document.getElementById('wooCredentials').hidden = !woo;
    document.getElementById('wooCredentials').style.display = woo ? 'grid' : 'none';
    catalogToken.required = !woo;
    catalogKey.required = catalogSecret.required = woo;
    document.getElementById('storeUrlHelp').textContent = catalogText(woo ? 'store_woo_url_help' : 'store_shopify_url_help');
    catalogUrl.placeholder = catalogText(woo ? 'store_woo_url_placeholder' : 'store_url_placeholder');
    catalogForm.querySelectorAll('input, select').forEach(el => { el.disabled = catalogBusy || !canManageCatalog(); });
    catalogSaveButton.disabled = catalogBusy || !canManageCatalog();
    catalogSyncButton.disabled = catalogBusy || !canManageCatalog() || !catalogStatus?.configured || catalogStatus.state === 'running';
    if (!currentBot?._id) catalogStatusEl.textContent = catalogText('store_no_bot');
    else if (!canManageCatalog()) catalogStatusEl.textContent = catalogText('store_error_owner_only');
    else if (!catalogStatus) catalogStatusEl.textContent = catalogText(catalogLoadFailed ? 'store_load_error' : 'store_status_loading');
    else {
      const stateKey = catalogStatus.configured ? `store_status_${catalogStatus.state}` : 'store_status_unconfigured';
      const parts = [catalogText(stateKey)];
      if (catalogStatus.configured) {
        if (catalogStatus.origin) parts.push(catalogStatus.origin);
        if (catalogStatus.lastSucceededAt) {
          const time = new Date(catalogStatus.lastSucceededAt);
          if (!Number.isNaN(time.getTime())) parts.push(catalogText('store_status_details', {
            count: formatNumber(Number(catalogStatus.lastImportedCount) || 0),
            time: formatDate(time, { dateStyle: 'medium', timeStyle: 'short' })
          }));
        } else parts.push(catalogText('store_status_no_sync'));
        if (catalogStatus.lastError) parts.push(catalogText(catalogErrorKey(catalogStatus.lastError)));
      }
      catalogStatusEl.textContent = parts.join(' · ');
    }
    catalogFeedbackEl.textContent = catalogFeedbackKey ? catalogText(catalogFeedbackKey, catalogFeedbackParams) : '';
    renderCatalogRecovery();
  }

  async function catalogRequestJson(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` }
    });
    if (response.status === 401) {
      clearSessionKeys();
      window.location.href = '/login';
      throw new Error('unauthorized');
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'CONNECTOR_REQUEST_FAILED');
    return data;
  }

  function catalogEndpoint(botId, provider) {
    return `/api/catalog-connectors/bots/${encodeURIComponent(botId)}/${encodeURIComponent(provider)}`;
  }

  async function loadCatalogStatus() {
    closeCatalogRecovery();
    catalogBusy = false;
    const request = ++catalogRequest;
    catalogStatus = null;
    catalogLoadFailed = false;
    catalogFeedback('', {});
    renderCatalogStatus();
    if (!canManageCatalog()) return;
    const botId = String(currentBot._id);
    const provider = catalogProvider.value;
    try {
      const status = await catalogRequestJson(catalogEndpoint(botId, provider));
      if (request !== catalogRequest || String(currentBot?._id) !== botId || catalogProvider.value !== provider) return;
      catalogStatus = status;
      catalogUrl.value = status.origin || '';
      catalogCurrency.value = status.currency || 'EGP';
    } catch (error) {
      if (request !== catalogRequest) return;
      catalogLoadFailed = true;
      catalogFeedback(error.message === 'unauthorized' ? '' : error.message === 'STORE_NOT_LINKED' || error.message === 'OWNER_ONLY'
        ? catalogErrorKey(error.message) : '');
    }
    if (request === catalogRequest) renderCatalogStatus();
  }

  catalogProvider?.addEventListener('change', () => {
    const provider = catalogProvider.value;
    catalogForm.reset();
    catalogProvider.value = provider;
    catalogToken.value = catalogKey.value = catalogSecret.value = '';
    loadCatalogStatus();
  });
  catalogForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (catalogBusy || !canManageCatalog()) return;
    const botId = String(currentBot._id);
    const provider = catalogProvider.value;
    const request = ++catalogRequest;
    catalogBusy = true;
    catalogFeedback('store_saving');
    renderCatalogStatus();
    const body = { origin: catalogUrl.value.trim(), currency: catalogCurrency.value };
    if (provider === 'shopify') body.token = catalogToken.value;
    else { body.consumerKey = catalogKey.value; body.consumerSecret = catalogSecret.value; }
    const payload = JSON.stringify(body);
    delete body.token;
    delete body.consumerKey;
    delete body.consumerSecret;
    // Never retain credentials after issuing the request, including failed requests.
    catalogToken.value = catalogKey.value = catalogSecret.value = '';
    try {
      const status = await catalogRequestJson(catalogEndpoint(botId, provider), { method: 'PUT', body: payload });
      if (request !== catalogRequest || String(currentBot?._id) !== botId || catalogProvider.value !== provider) return;
      catalogStatus = status;
      catalogUrl.value = status.origin || '';
      catalogFeedback('store_saved');
    } catch (error) {
      if (request === catalogRequest) catalogFeedback(catalogErrorKey(error.message));
    } finally {
      if (request === catalogRequest) catalogBusy = false;
      if (request === catalogRequest) renderCatalogStatus();
    }
  });
  catalogSyncButton?.addEventListener('click', async () => {
    if (catalogBusy || !catalogStatus?.configured || catalogStatus.state === 'running' || !canManageCatalog()) return;
    const botId = String(currentBot._id);
    const provider = catalogProvider.value;
    const request = ++catalogRequest;
    catalogBusy = true;
    catalogFeedback('store_syncing');
    renderCatalogStatus();
    try {
      const result = await catalogRequestJson(`${catalogEndpoint(botId, provider)}/sync`, { method: 'POST' });
      if (request === catalogRequest && String(currentBot?._id) === botId && catalogProvider.value === provider) {
        catalogFeedback('store_synced', { count: result.importedCount });
      }
    } catch (error) {
      if (request === catalogRequest) catalogFeedback(catalogErrorKey(error.message));
    } finally {
      if (request === catalogRequest) catalogBusy = false;
      if (request === catalogRequest) await loadCatalogStatusAfterSync(botId, provider, request);
    }
  });

  async function loadCatalogStatusAfterSync(botId, provider, request) {
    try {
      const status = await catalogRequestJson(catalogEndpoint(botId, provider));
      if (request === catalogRequest && String(currentBot?._id) === botId && catalogProvider.value === provider) catalogStatus = status;
    } catch { /* Keep the outcome visible if refreshing status fails. */ }
    if (request === catalogRequest) renderCatalogStatus();
  }

  function closeCatalogRecovery() {
    catalogRecoveryPanel.hidden = true;
    catalogRecoveryProducts = [];
    catalogRecoveryProductsEl.replaceChildren();
    catalogRecoveryPreview = null;
    catalogRecoveryForm.reset();
    catalogRecoveryForm.hidden = true;
    catalogRecoveryPreviewEl.textContent = '';
  }

  function renderCatalogRecovery() {
    catalogReviewButton.disabled = catalogBusy || !canManageCatalog() || !catalogStatus?.configured || catalogStatus.state === 'running';
    const preview = catalogRecoveryPreview;
    catalogRecoveryForm.hidden = !preview;
    if (preview) {
      catalogRecoveryPreviewEl.textContent = catalogText('store_reconcile_preview', {
        local: preview.localProductName, remote: preview.remoteProductName, origin: preview.origin,
        id: preview.sourceId, quantity: preview.remoteQuantity === null ? catalogText('store_reconcile_unknown') : preview.remoteQuantity,
      });
      catalogSellableQuantity.max = String(preview.remoteQuantity ?? 0);
    }
    const disabled = catalogBusy || !canManageCatalog() || !preview?.canReconcile;
    catalogSellableQuantity.disabled = catalogCountConfirmed.disabled = disabled;
    const quantity = Number(catalogSellableQuantity.value);
    document.getElementById('confirmCatalogInventory').disabled = disabled || !catalogCountConfirmed.checked ||
      catalogSellableQuantity.value.trim() === '' || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > preview?.remoteQuantity;
    catalogRecoveryProductsEl.querySelectorAll('button').forEach(button => { button.disabled = catalogBusy || !canManageCatalog(); });
    document.getElementById('catalogReconciliationFeedback').textContent = catalogFeedbackKey ? catalogText(catalogFeedbackKey, catalogFeedbackParams) : '';
  }

  function catalogRecoveryCurrent(request, botId, provider) {
    return request === catalogRequest && String(currentBot?._id) === botId && catalogProvider.value === provider && canManageCatalog();
  }

  function renderCatalogRecoveryProducts() {
    catalogRecoveryProductsEl.replaceChildren();
    for (const product of catalogRecoveryProducts) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'btn btn-secondary btn-sm';
      button.style.cssText = 'white-space:normal; overflow-wrap:anywhere; min-width:0; max-width:100%; text-align:start;';
      button.textContent = product.productName;
      button.addEventListener('click', () => previewCatalogRecovery(product._id));
      catalogRecoveryProductsEl.appendChild(button);
    }
  }

  catalogReviewButton?.addEventListener('click', async () => {
    if (catalogBusy || !canManageCatalog() || !catalogStatus?.configured) return;
    const botId = String(currentBot._id), provider = catalogProvider.value, request = ++catalogRequest;
    closeCatalogRecovery(); catalogRecoveryPanel.hidden = false; catalogBusy = true;
    catalogFeedback('store_reconcile_loading'); renderCatalogStatus();
    try {
      const data = await catalogRequestJson(`${catalogEndpoint(botId, provider)}/reconciliation`);
      if (!catalogRecoveryCurrent(request, botId, provider)) return;
      catalogRecoveryProducts = Array.isArray(data.products) ? data.products : [];
      renderCatalogRecoveryProducts(); catalogFeedback(catalogRecoveryProducts.length ? '' : 'store_reconcile_empty');
    } catch (error) { if (catalogRecoveryCurrent(request, botId, provider)) catalogFeedback(catalogErrorKey(error.message)); }
    finally { if (request === catalogRequest) catalogBusy = false; if (catalogRecoveryCurrent(request, botId, provider)) renderCatalogStatus(); }
  });

  async function previewCatalogRecovery(productId) {
    if (catalogBusy || !canManageCatalog()) return;
    const botId = String(currentBot._id), provider = catalogProvider.value, request = ++catalogRequest;
    catalogRecoveryPreview = null; catalogRecoveryForm.reset(); catalogBusy = true;
    catalogFeedback('store_reconcile_loading'); renderCatalogStatus();
    try {
      const data = await catalogRequestJson(`${catalogEndpoint(botId, provider)}/reconcile/${encodeURIComponent(productId)}`);
      if (!catalogRecoveryCurrent(request, botId, provider)) return;
      catalogRecoveryPreview = data;
      catalogFeedback(data.canReconcile ? '' : 'store_reconcile_blocked');
    } catch (error) { if (catalogRecoveryCurrent(request, botId, provider)) catalogFeedback(catalogErrorKey(error.message)); }
    finally { if (request === catalogRequest) catalogBusy = false; if (catalogRecoveryCurrent(request, botId, provider)) renderCatalogStatus(); }
  }

  catalogSellableQuantity?.addEventListener('input', renderCatalogRecovery);
  catalogCountConfirmed?.addEventListener('change', renderCatalogRecovery);
  catalogRecoveryForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const preview = catalogRecoveryPreview, quantity = Number(catalogSellableQuantity.value);
    if (catalogBusy || !canManageCatalog() || !preview?.canReconcile) return;
    if (!catalogCountConfirmed.checked || catalogSellableQuantity.value.trim() === '' || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > preview.remoteQuantity) {
      catalogFeedback('store_reconcile_count'); return;
    }
    const botId = String(currentBot._id), provider = catalogProvider.value, request = ++catalogRequest;
    catalogBusy = true; catalogFeedback('store_reconcile_saving'); renderCatalogStatus();
    try {
      const result = await catalogRequestJson(`${catalogEndpoint(botId, provider)}/reconcile/${encodeURIComponent(preview.productId)}`, {
        method: 'POST', body: JSON.stringify({ confirm: true, expectedSourceKey: preview.sourceKey,
          expectedRemoteQuantity: preview.remoteQuantity, sellableQuantity: quantity }),
      });
      if (!catalogRecoveryCurrent(request, botId, provider)) return;
      if (result.state !== 'reconciled') throw new Error('RECONCILIATION_FAILED');
      catalogRecoveryProducts = catalogRecoveryProducts.filter(p => String(p._id) !== String(preview.productId));
      renderCatalogRecoveryProducts(); catalogRecoveryPreview = null; catalogRecoveryForm.reset();
      catalogRecoveryPreviewEl.textContent = ''; catalogFeedback('store_reconcile_saved', { quantity: result.sellableQuantity });
    } catch (error) {
      if (catalogRecoveryCurrent(request, botId, provider)) {
        catalogCountConfirmed.checked = false;
        if (catalogRecoveryPreview) catalogRecoveryPreview.canReconcile = false;
        catalogFeedback(catalogErrorKey(error.message));
      }
    } finally {
      if (request === catalogRequest) catalogBusy = false;
      if (catalogRecoveryCurrent(request, botId, provider)) await loadCatalogStatusAfterSync(botId, provider, request);
    }
  });

  document.getElementById('openCatalogTrainingBtn')?.addEventListener('click', () => switchTab('page-training', { focusHeading: true }));

  // 5. ORDERS & APPOINTMENTS LOADER
  let ordersList = [];
  let bookingsList = [];
  // Display-only state: a failed load keeps its error/retry row, and a list that
  // has no answer yet must not claim to be successfully empty.
  let ordersListFailed = false;
  let bookingsListFailed = false;
  let ordersListLoaded = false;
  let bookingsListLoaded = false;
  let notificationRecipientsList = [];
  // D07b/#54: which of the four states the recipients table is in. The renderer
  // owns the markup for all of them, so a language switch repaints the state
  // that is on screen instead of inferring it from an empty list.
  let notificationRecipientsState = 'idle'; // idle | loading | error | ready

  // D05a/b: the two lists load INDEPENDENTLY — a bookings failure never
  // blocks orders, and each list retries alone. A per-call generation plus a
  // bot-id guard drops stale replies; switching bots clears both lists first
  // so previous-bot data is never kept. A same-bot refresh failure keeps the
  // old data with a stale warning instead of wiping it.
  // Returns true (loaded), false (failed), or 'stale' (superseded: a newer
  // run owns the UI, so callers must not report it as a failure).
  let ordersRun = 0;
  let bookingsRun = 0;
  let ordersBotId = null;
  function ordersListErrorRow(tbody, message, retryFnName, t) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--red); padding:24px;">${message} <button class="btn btn-sm btn-secondary" type="button" onclick="window.${retryFnName}()">${t.feedback_retry}</button></td></tr>`;
  }
  async function loadOrdersList(run, botId) {
    const ordersTableBody = document.getElementById('ordersTableBody');
    try {
      const orderRes = await dashboardRequest(`/api/chat-orders?botId=${botId}`);
      if (run !== ordersRun || String(currentBot?._id) !== botId) return 'stale';
      if (!(orderRes && orderRes.success)) throw new Error('Orders unavailable');
      ordersList = orderRes.data || [];
      ordersListFailed = false;
      ordersListLoaded = true;
      renderOrders();
      updateOrdersAndBookingsKPIs();
      return true;
    } catch (e) {
      console.error('loadOrdersList_error', e);
      if (run !== ordersRun || String(currentBot?._id) !== botId) return 'stale';
      const t = translations[currentLanguage] || translations.en;
      if (ordersTableBody) {
        if (ordersList.length > 0) {
          ordersListFailed = false;
          notifyDashboard('error', 'orders_refresh_failed');
        } else {
          ordersListFailed = true;
          ordersListErrorRow(ordersTableBody, t.orders_load_error, 'retryOrdersList', t);
        }
      }
      return false;
    }
  }
  async function loadBookingsList(run, botId) {
    const bookingsTableBody = document.getElementById('bookingsTableBody');
    try {
      const bookingRes = await dashboardRequest(`/api/bookings?botId=${botId}`);
      if (run !== bookingsRun || String(currentBot?._id) !== botId) return 'stale';
      if (!(bookingRes && bookingRes.success)) throw new Error('Bookings unavailable');
      bookingsList = bookingRes.data || [];
      bookingsListFailed = false;
      bookingsListLoaded = true;
      renderBookings();
      updateOrdersAndBookingsKPIs();
      return true;
    } catch (e) {
      console.error('loadBookingsList_error', e);
      if (run !== bookingsRun || String(currentBot?._id) !== botId) return 'stale';
      const t = translations[currentLanguage] || translations.en;
      if (bookingsTableBody) {
        if (bookingsList.length > 0) {
          bookingsListFailed = false;
          notifyDashboard('error', 'bookings_refresh_failed');
        } else {
          bookingsListFailed = true;
          ordersListErrorRow(bookingsTableBody, t.bookings_load_error, 'retryBookingsList', t);
        }
      }
      return false;
    }
  }
  window.retryOrdersList = function() {
    if (!currentBot) return Promise.resolve(false);
    const run = ++ordersRun;
    const botId = String(currentBot._id);
    return loadOrdersList(run, botId);
  };
  window.retryBookingsList = function() {
    if (!currentBot) return Promise.resolve(false);
    const run = ++bookingsRun;
    const botId = String(currentBot._id);
    return loadBookingsList(run, botId);
  };
  async function loadOrdersData() {
    if (!currentBot) {
      ordersList = [];
      bookingsList = [];
      ordersBotId = null;
      ordersListFailed = false;
      bookingsListFailed = false;
      ordersListLoaded = false;
      bookingsListLoaded = false;
      updateOrdersAndBookingsKPIs();
      renderOrders();
      renderBookings();
      return { orders: false, bookings: false };
    }
    const botId = String(currentBot._id);
    // One token per list: a retry of one list never supersedes the other's
    // in-flight reply.
    const ordersToken = ++ordersRun;
    const bookingsToken = ++bookingsRun;
    if (ordersBotId !== botId) {
      ordersBotId = botId;
      ordersList = [];
      bookingsList = [];
      ordersListFailed = false;
      bookingsListFailed = false;
      ordersListLoaded = false;
      bookingsListLoaded = false;
      updateOrdersAndBookingsKPIs();
      renderOrders();
      renderBookings();
    }
    const [ordersRes, bookingsRes] = await Promise.all([
      loadOrdersList(ordersToken, botId),
      loadBookingsList(bookingsToken, botId)
    ]);
    updateOrdersAndBookingsKPIs();
    return {
      orders: ordersRes === 'stale' ? null : ordersRes,
      bookings: bookingsRes === 'stale' ? null : bookingsRes,
    };
  }

  function updateOrdersAndBookingsKPIs() {
    const totalOrders = ordersList.length;
    const pendingOrders = ordersList.filter(o => o.status === 'pending' || o.status === 'processing').length;
    const totalBookings = bookingsList.length;
    const confirmedBookings = bookingsList.filter(b => b.status === 'confirmed').length;

    const elOrdersTotal = document.getElementById('statOrdersTotal');
    if (elOrdersTotal) elOrdersTotal.textContent = totalOrders;
    const elOrdersPending = document.getElementById('statOrdersPending');
    if (elOrdersPending) elOrdersPending.textContent = pendingOrders;
    const elBookingsTotal = document.getElementById('statBookingsTotal');
    if (elBookingsTotal) elBookingsTotal.textContent = totalBookings;
    const elBookingsConfirmed = document.getElementById('statBookingsConfirmed');
    if (elBookingsConfirmed) elBookingsConfirmed.textContent = confirmedBookings;

    renderOrdersAndBookingsCountBadges();
  }

  function renderOrdersAndBookingsCountBadges() {
    const t = translations[currentLanguage] || translations.en;
    const totalOrders = ordersList.length;
    const totalBookings = bookingsList.length;
    const elOrderBadge = document.getElementById('ordersCountBadge');
    if (elOrderBadge) elOrderBadge.textContent = `${totalOrders} ${t.orders_count_unit}`;
    const elBookingBadge = document.getElementById('bookingsCountBadge');
    if (elBookingBadge) elBookingBadge.textContent = `${totalBookings} ${t.bookings_count_unit}`;
  }

  function getFilteredOrders() {
    const search = (document.getElementById('ordersSearchInput')?.value || '').toLowerCase().trim();
    const status = document.getElementById('ordersStatusFilter')?.value || '';
    return ordersList.filter(order => {
      if (status && order.status !== status) return false;
      if (search) {
        const name = (order.customerName || '').toLowerCase();
        const phone = (order.customerPhone || '').toLowerCase();
        const address = (order.customerAddress || '').toLowerCase();
        return name.includes(search) || phone.includes(search) || address.includes(search);
      }
      return true;
    });
  }

  function getFilteredBookings() {
    const search = (document.getElementById('ordersSearchInput')?.value || '').toLowerCase().trim();
    const status = document.getElementById('ordersStatusFilter')?.value || '';
    return bookingsList.filter(b => {
      if (status && b.status !== status) return false;
      if (search) {
        const name = (b.customerName || '').toLowerCase();
        const phone = (b.customerPhone || '').toLowerCase();
        const service = (b.serviceType || '').toLowerCase();
        return name.includes(search) || phone.includes(search) || service.includes(search);
      }
      return true;
    });
  }

  function renderOrders() {
    const ordersTableBody = document.getElementById('ordersTableBody');
    if (!ordersTableBody) return;
    const t = translations[currentLanguage] || translations.en;

    // A failed load keeps an error row (re-rendered so a language switch is translated).
    if (ordersListFailed && ordersList.length === 0) {
      ordersListErrorRow(ordersTableBody, t.orders_load_error, 'retryOrdersList', t);
      return;
    }
    // No answer yet: never claim a successful empty list.
    if (!ordersListLoaded) {
      ordersTableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:24px;">${currentBot ? t.orders_loading : t.feedback_no_bot}</td></tr>`;
      return;
    }
    ordersTableBody.innerHTML = '';

    const filtered = getFilteredOrders();
    if (filtered.length === 0) {
      const emptyKey = ordersList.length > 0 ? 'orders_no_match' : 'orders_empty';
      ordersTableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:24px;">${t[emptyKey]}</td></tr>`;
      return;
    }

    filtered.forEach(order => {
      const row = document.createElement('tr');
      const itemsStr = order.items && order.items.length ? order.items.map(it => `${it.title} (x${it.quantity})`).join(', ') : (order.notes || '-');
      
      let badgeClass = 'badge-warning';
      if (order.status === 'confirmed' || order.status === 'delivered') badgeClass = 'badge-success';
      if (order.status === 'cancelled') badgeClass = 'badge-danger';
      if (order.status === 'shipped') badgeClass = 'badge-info';

      const statusLabel = t[`status_${order.status}`] || order.status;

      row.innerHTML = `
        <td style="font-family:monospace; font-weight:600;">
          #${order._id.slice(-6).toUpperCase()}
          ${order.isStoreOrder ? '<span class="badge" style="font-size:10px; margin-inline-start:4px; background:rgba(139,92,246,0.2); color:var(--purple-light);">Store</span>' : '<span class="badge" style="font-size:10px; margin-inline-start:4px; background:rgba(6,182,212,0.15); color:var(--cyan);">Chat</span>'}
        </td>
        <td><strong>${escapeHtml(order.customerName || 'Customer')}</strong></td>
        <td>${escapeHtml(order.customerPhone || 'N/A')}</td>
        <td style="max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(itemsStr)}</td>
        <td><strong><bdi>${order.totalAmount ? formatNumber(order.totalAmount) + ' EGP' : '-'}</bdi></strong></td>
        <td><span class="badge ${badgeClass}">${statusLabel}</span></td>
        <td style="text-align:center;">
          <div style="display:inline-flex; gap:6px; flex-wrap:wrap; justify-content:center;">
            ${order.status === 'pending' ? `<button class="btn btn-sm btn-primary" onclick="window.changeOrderStatus('${order._id}', 'confirmed')" title="${t.action_confirm}"><i class="fas fa-check"></i></button>` : ''}
            ${order.status === 'confirmed' ? `<button class="btn btn-sm btn-info" onclick="window.changeOrderStatus('${order._id}', 'shipped')" title="${t.action_ship}"><i class="fas fa-shipping-fast"></i></button>` : ''}
            ${order.status === 'shipped' ? `<button class="btn btn-sm btn-success" onclick="window.changeOrderStatus('${order._id}', 'delivered')" title="${t.action_deliver}"><i class="fas fa-box-check"></i></button>` : ''}
            <button class="btn btn-sm btn-secondary" onclick="window.openOrderModal('${order._id}')" title="${t.action_edit}"><i class="fas fa-edit"></i></button>
            <button class="btn btn-sm btn-danger" onclick="window.deleteOrder('${order._id}')" title="${t.action_delete}"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      `;
      ordersTableBody.appendChild(row);
    });
  }

  function renderBookings() {
    const bookingsTableBody = document.getElementById('bookingsTableBody');
    if (!bookingsTableBody) return;
    const t = translations[currentLanguage] || translations.en;

    if (bookingsListFailed && bookingsList.length === 0) {
      ordersListErrorRow(bookingsTableBody, t.bookings_load_error, 'retryBookingsList', t);
      return;
    }
    if (!bookingsListLoaded) {
      bookingsTableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:24px;">${currentBot ? t.bookings_loading : t.feedback_no_bot}</td></tr>`;
      return;
    }
    bookingsTableBody.innerHTML = '';

    const filtered = getFilteredBookings();
    if (filtered.length === 0) {
      const emptyKey = bookingsList.length > 0 ? 'bookings_no_match' : 'bookings_empty';
      bookingsTableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:24px;">${t[emptyKey]}</td></tr>`;
      return;
    }

    filtered.forEach(booking => {
      const row = document.createElement('tr');
      let badgeClass = 'badge-warning';
      if (booking.status === 'confirmed') badgeClass = 'badge-success';
      if (booking.status === 'completed') badgeClass = 'badge-info';
      if (booking.status === 'rescheduled') badgeClass = 'badge-purple';
      if (booking.status === 'cancelled') badgeClass = 'badge-danger';

      const dateStr = booking.bookingDate ? formatDate(booking.bookingDate, {
        month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit'
      }) : 'N/A';

      const statusLabel = t[`status_${booking.status}`] || booking.status;

      row.innerHTML = `
        <td style="font-family:monospace; font-weight:600;">#${booking._id.slice(-6).toUpperCase()}</td>
        <td><strong>${escapeHtml(booking.customerName || 'Customer')}</strong></td>
        <td>${escapeHtml(booking.customerPhone || 'N/A')}</td>
        <td><span class="badge" style="background:rgba(6, 182, 212, 0.15); color:var(--cyan); border:1px solid rgba(6,182,212,0.3);">${escapeHtml(booking.serviceType || 'موعد / استشارة')}</span></td>
        <td><i class="fas fa-calendar-day" style="color:var(--text-muted); margin-inline-end:4px;"></i> ${dateStr}</td>
        <td><span class="badge ${badgeClass}">${statusLabel}</span></td>
        <td style="text-align:center;">
          <div style="display:inline-flex; gap:6px; flex-wrap:wrap; justify-content:center;">
            ${booking.status === 'pending' ? `<button class="btn btn-sm btn-primary" onclick="window.changeBookingStatus('${booking._id}', 'confirmed')" title="${t.action_confirm}"><i class="fas fa-check"></i></button>` : ''}
            ${booking.status === 'confirmed' ? `<button class="btn btn-sm btn-info" onclick="window.changeBookingStatus('${booking._id}', 'completed')" title="${t.action_complete}"><i class="fas fa-check-double"></i></button>` : ''}
            <button class="btn btn-sm btn-secondary" onclick="window.openBookingModal('${booking._id}')" title="${t.action_edit}"><i class="fas fa-edit"></i></button>
            <button class="btn btn-sm btn-danger" onclick="window.deleteBooking('${booking._id}')" title="${t.action_delete}"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      `;
      bookingsTableBody.appendChild(row);
    });
  }

  // D05c: shared per-row entity lock for status + delete. Both actions on
  // the same row share one lock key, so the second attempt attaches to the
  // in-flight request instead of sending a duplicate mutation. Conflicting
  // row controls disable for the flight and restore their original states.
  // The disable/restore runs INSIDE the exclusive operation (single
  // execution), so concurrent attachers can never wedge the controls.
  function rowActionButtons(id) {
    return Array.from(document.querySelectorAll(`button[onclick*="${id}"]`));
  }
  async function withEntityLock(key, id, operation) {
    const core = window.ZainBotRequest;
    const run = core && typeof core.runExclusive === 'function'
      ? (k, op) => core.runExclusive(k, op)
      : (k, op) => op();
    return run(key, async () => {
      const buttons = rowActionButtons(id);
      const previous = buttons.map((b) => b.disabled);
      buttons.forEach((b) => { b.disabled = true; });
      try {
        return await operation();
      } finally {
        buttons.forEach((b, i) => { b.disabled = previous[i]; });
      }
    });
  }

  // Quick Action Handlers for Bookings
  window.changeBookingStatus = async function(bookingId, status) {
    try {
      await withEntityLock(`booking:${bookingId}`, bookingId, async () => {
        const res = await dashboardRequest(`/api/bookings/${bookingId}`, {
          method: 'PUT',
          body: JSON.stringify({ status })
        });
        if (res && res.success) {
          await loadOrdersData();
        }
      });
    } catch (e) {
      console.error(e);
    }
  };

  window.deleteBooking = async function(bookingId) {
    const t = translations[currentLanguage] || translations.en;
    if (!confirm(t.delete_booking_confirm)) return;
    try {
      await withEntityLock(`booking:${bookingId}`, bookingId, async () => {
        const res = await dashboardRequest(`/api/bookings/${bookingId}`, { method: 'DELETE' });
        if (res && res.success) {
          await loadOrdersData();
        }
      });
    } catch (e) {
      console.error(e);
    }
  };

  // E02c: bookingModal runs on the shared focus lifecycle
  // (window.ZainBotA11y, §7.3), same pattern as E02a/E02b. The helper owns
  // focus/stack/inert only; `.active` stays the visual switch — removed by
  // onClose and by the explicit fallback in closeBookingModal. Booking owns
  // no QR/polling; date handling stays exactly as D05 owns it.
  const closeBookingModal = () => {
    const bookingModalEl = document.getElementById('bookingModal');
    if (!bookingModalEl) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(bookingModalEl);
      }
    } catch (err) {
      console.error(err);
    } finally {
      bookingModalEl.classList.remove('active');
    }
  };

  window.openBookingModal = function(bookingId = null) {
    const modal = document.getElementById('bookingModal');
    if (!modal) return;
    const form = document.getElementById('bookingForm');
    form.reset();

    const t = translations[currentLanguage] || translations.en;
    document.getElementById('bookingIdInput').value = bookingId || '';
    document.getElementById('bookingModalTitle').innerHTML = `<i class="fas fa-calendar-alt"></i> ${bookingId ? t.booking_modal_title : t.btn_new_booking}`;

    if (bookingId) {
      const booking = bookingsList.find(b => b._id === bookingId);
      if (booking) {
        document.getElementById('bookingCustomerName').value = booking.customerName || '';
        document.getElementById('bookingCustomerPhone').value = booking.customerPhone || '';
        document.getElementById('bookingServiceType').value = booking.serviceType || '';
        document.getElementById('bookingStatusSelect').value = booking.status || 'pending';
        document.getElementById('bookingDuration').value = booking.slotDurationMinutes || 30;
        document.getElementById('bookingNotes').value = booking.notes || '';
        if (booking.bookingDate) {
          const d = new Date(booking.bookingDate);
          d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
          document.getElementById('bookingDateTime').value = d.toISOString().slice(0, 16);
        }
      }
    } else {
      const now = new Date();
      now.setHours(now.getHours() + 1, 0, 0, 0);
      now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
      document.getElementById('bookingDateTime').value = now.toISOString().slice(0, 16);
    }
    modal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(modal, {
          opener: document.activeElement && document.activeElement.nodeType === 1
            ? document.activeElement
            : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => modal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Quick Action Handlers for Orders
  // Server exposes PUT (raw updated document, no success wrapper) and DELETE
  // ({ message }, no success wrapper): both shapes are handled locally here.
  window.changeOrderStatus = async function(orderId, status) {
    const t = translations[currentLanguage] || translations.en;
    const row = ordersList.find(o => String(o._id) === String(orderId));
    if (row && row.isStoreOrder) {
      alert(t.store_order_readonly);
      return;
    }
    try {
      await withEntityLock(`order:${orderId}`, orderId, async () => {
        const res = await dashboardRequest(`/api/chat-orders/${orderId}`, {
          method: 'PUT',
          body: JSON.stringify({ status })
        });
        if (res && (res.success || res._id)) {
          await loadOrdersData();
        }
      });
    } catch (e) {
      console.error(e);
    }
  };

  window.deleteOrder = async function(orderId) {
    const t = translations[currentLanguage] || translations.en;
    const row = ordersList.find(o => String(o._id) === String(orderId));
    if (row && row.isStoreOrder) {
      alert(t.store_order_readonly);
      return;
    }
    if (!confirm(t.delete_order_confirm)) return;
    try {
      await withEntityLock(`order:${orderId}`, orderId, async () => {
        const res = await dashboardRequest(`/api/chat-orders/${orderId}`, { method: 'DELETE' });
        if (res && (res.success || res.message)) {
          await loadOrdersData();
        }
      });
    } catch (e) {
      console.error(e);
    }
  };

  // E02d: chatOrderModal runs on the shared focus lifecycle
  // (window.ZainBotA11y, §7.3), same pattern as E02a/b/c. The helper owns
  // focus/stack/inert only; `.active` stays the visual switch — removed by
  // onClose and by the explicit fallback in closeOrderModal. D01's route
  // contract (PUT shapes, store-row guard, disabled creation path) is
  // untouched; order owns no polling.
  const closeOrderModal = () => {
    const orderModalEl = document.getElementById('chatOrderModal');
    if (!orderModalEl) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(orderModalEl);
      }
    } catch (err) {
      console.error(err);
    } finally {
      orderModalEl.classList.remove('active');
    }
  };

  window.openOrderModal = function(orderId = null) {
    const t = translations[currentLanguage] || translations.en;
    // Manual chat-order creation has no server route: the path stays disabled
    // and reports a translated unsupported-action state instead of inventing
    // a POST that would 404.
    if (!orderId) {
      alert(t.chat_order_create_unsupported);
      return;
    }
    const modal = document.getElementById('chatOrderModal');
    if (!modal) return;
    const order = ordersList.find(o => String(o._id) === String(orderId));
    // Store rows are Order documents, not ChatOrders: block ChatOrder
    // mutations on them locally (the server would 404 the lookup anyway).
    if (order && order.isStoreOrder) {
      alert(t.store_order_readonly);
      return;
    }
    const form = document.getElementById('chatOrderForm');
    form.reset();

    document.getElementById('chatOrderIdInput').value = orderId || '';
    document.getElementById('chatOrderModalTitle').innerHTML = `<i class="fas fa-shopping-cart"></i> ${orderId ? t.chat_order_modal_title : t.btn_new_order}`;

    if (orderId) {
      if (order) {
        document.getElementById('orderCustomerName').value = order.customerName || '';
        document.getElementById('orderCustomerPhone').value = order.customerPhone || '';
        document.getElementById('orderCustomerAddress').value = order.customerAddress || '';
        document.getElementById('orderTotalAmount').value = order.totalAmount || 0;
        document.getElementById('orderStatusSelect').value = order.status || 'pending';
        document.getElementById('orderCustomerNote').value = order.notes || '';
        const itemsStr = order.items ? order.items.map(it => `${it.title} x${it.quantity}`).join(', ') : '';
        document.getElementById('orderItemsSummary').value = itemsStr;
      }
      // The server update route only honors status/note/items/deliveryFee/
      // totalAmount: customer identity fields are display-only in the editor.
      document.getElementById('orderCustomerName').readOnly = true;
      document.getElementById('orderCustomerPhone').readOnly = true;
      document.getElementById('orderCustomerAddress').readOnly = true;
    }
    modal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(modal, {
          opener: document.activeElement && document.activeElement.nodeType === 1
            ? document.activeElement
            : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => modal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Setup Booking Form Submit
  const bookingForm = document.getElementById('bookingForm');
  if (bookingForm) {
    bookingForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('bookingIdInput').value;
      const t = translations[currentLanguage] || translations.en;

      // D05d: validate BEFORE toISOString — an invalid date never sends.
      // Inputs are retained on every failure path below (nothing clears them).
      const dateRaw = document.getElementById('bookingDateTime').value;
      const parsedDate = new Date(dateRaw);
      if (!dateRaw || isNaN(parsedDate.getTime())) {
        alert(t.booking_invalid_date);
        return;
      }

      const payload = {
        botId: currentBot._id,
        customerName: document.getElementById('bookingCustomerName').value.trim(),
        customerPhone: document.getElementById('bookingCustomerPhone').value.trim(),
        serviceType: document.getElementById('bookingServiceType').value.trim() || 'استشارة / موعد',
        bookingDate: parsedDate.toISOString(),
        slotDurationMinutes: parseInt(document.getElementById('bookingDuration').value) || 30,
        status: document.getElementById('bookingStatusSelect').value,
        notes: document.getElementById('bookingNotes').value.trim(),
      };

      try {
        const url = id ? `/api/bookings/${id}` : '/api/bookings';
        const method = id ? 'PUT' : 'POST';
        const res = await dashboardRequest(url, { method, body: JSON.stringify(payload) }, { operation: 'mutation' });

        if (res && res.success) {
          closeBookingModal();
          alert(t.booking_saved_ok);
          // The save outcome is already reported: a refresh failure is a
          // SECOND, separate outcome — never a silent rewrite of the save.
          const refresh = await loadOrdersData();
          if (refresh.orders === false) alert(t.orders_refresh_failed);
          if (refresh.bookings === false) alert(t.bookings_refresh_failed);
        } else {
          alert(res?.message || t.booking_save_failed);
        }
      } catch (err) {
        console.error(err);
        alert(t.booking_save_failed);
      }
    });
  }

  // Setup Order Form Submit (edit-only: no POST /api/chat-orders route exists)
  const chatOrderForm = document.getElementById('chatOrderForm');
  if (chatOrderForm) {
    chatOrderForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('chatOrderIdInput').value;
      const t = translations[currentLanguage] || translations.en;

      if (!id) {
        alert(t.chat_order_create_unsupported);
        return;
      }

      const itemsText = document.getElementById('orderItemsSummary').value.trim();
      const items = itemsText ? [{ title: itemsText, quantity: 1, price: parseFloat(document.getElementById('orderTotalAmount').value) || 0 }] : [];

      const payload = {
        botId: currentBot._id,
        customerName: document.getElementById('orderCustomerName').value.trim(),
        customerPhone: document.getElementById('orderCustomerPhone').value.trim(),
        customerAddress: document.getElementById('orderCustomerAddress').value.trim(),
        items,
        totalAmount: parseFloat(document.getElementById('orderTotalAmount').value) || 0,
        status: document.getElementById('orderStatusSelect').value,
        note: document.getElementById('orderCustomerNote').value.trim(),
      };

      try {
        const res = await dashboardRequest(`/api/chat-orders/${id}`, { method: 'PUT', body: JSON.stringify(payload) }, { operation: 'mutation' });

        if (res && (res.success || res._id)) {
          closeOrderModal();
          alert(t.order_saved_ok);
          // Save and refresh are TWO separate outcomes.
          const refresh = await loadOrdersData();
          if (refresh.orders === false) alert(t.orders_refresh_failed);
          if (refresh.bookings === false) alert(t.bookings_refresh_failed);
        } else {
          alert(res?.message || t.order_save_failed);
        }
      } catch (err) {
        console.error(err);
        alert(t.order_save_failed);
      }
    });
  }

  // Toolbar & Filter Event Listeners
  document.getElementById('createBookingBtn')?.addEventListener('click', () => window.openBookingModal());
  document.getElementById('createOrderBtn')?.addEventListener('click', () => window.openOrderModal());
  // No POST /api/chat-orders route exists: keep the creation path disabled
  // (the click guard above still reports the translated reason if reached).
  const createOrderBtn = document.getElementById('createOrderBtn');
  if (createOrderBtn) {
    createOrderBtn.disabled = true;
    createOrderBtn.title = (translations[currentLanguage] || translations.en).chat_order_create_unsupported || '';
  }
  document.getElementById('refreshOrdersBtn')?.addEventListener('click', () => loadOrdersData());
  // Point 4: typing re-filters the table after a short pause instead of on
  // every keystroke. No request is involved here, so there is nothing to abort.
  const ordersSearchCore = window.ZainBotRequest;
  const applyOrdersSearch = (ordersSearchCore && typeof ordersSearchCore.debounce === 'function')
    ? ordersSearchCore.debounce(() => { renderOrders(); renderBookings(); }, 200)
    : () => { renderOrders(); renderBookings(); };
  document.getElementById('ordersSearchInput')?.addEventListener('input', applyOrdersSearch);
  document.getElementById('ordersStatusFilter')?.addEventListener('change', () => { renderOrders(); renderBookings(); });
  document.getElementById('ordersTypeFilter')?.addEventListener('change', (e) => {
    const val = e.target.value;
    const ordersCard = document.getElementById('ordersCardContainer');
    const bookingsCard = document.getElementById('appointmentsCardContainer');
    if (ordersCard) ordersCard.style.display = (val === 'all' || val === 'orders') ? 'block' : 'none';
    if (bookingsCard) bookingsCard.style.display = (val === 'all' || val === 'bookings') ? 'block' : 'none';
  });

  document.querySelectorAll('.booking-modal-close').forEach(btn => btn.addEventListener('click', () => {
    closeBookingModal();
  }));
  document.querySelectorAll('.order-modal-close').forEach(btn => btn.addEventListener('click', () => {
    closeOrderModal();
  }));
  document.querySelectorAll('.recipient-modal-close').forEach(btn => btn.addEventListener('click', () => {
    closeRecipientModal();
  }));

  // ==================== NOTIFICATION RECIPIENTS SECTION ====================
  // D07b: loading/error/empty states with a manual retry for reads only.
  async function loadNotificationRecipients() {
    const tbody = document.getElementById('notificationRecipientsTableBody');
    if (!tbody) return false;
    if (!currentBot) return false;
    const botId = String(currentBot._id);
    // The state is set before the await and painted by the renderer, so the
    // words come from whatever language is active when they are drawn — not
    // from the one that happened to be active when the request started.
    notificationRecipientsState = 'loading';
    renderNotificationRecipients();
    try {
      const res = await dashboardRequest(`/api/notifications/recipients?botId=${botId}`);
      if (String(currentBot?._id) !== botId) return 'stale';
      if (!(res && res.success)) throw new Error('Recipients unavailable');
      notificationRecipientsList = res.data || [];
      notificationRecipientsState = 'ready';
      renderNotificationRecipients();
      return true;
    } catch (e) {
      console.error('loadNotificationRecipients_error', e);
      if (String(currentBot?._id) !== botId) return 'stale';
      notificationRecipientsState = 'error';
      renderNotificationRecipients();
      return false;
    }
  }
  window.retryRecipientsList = function() {
    return loadNotificationRecipients();
  };

  function renderNotificationRecipients() {
    const tbody = document.getElementById('notificationRecipientsTableBody');
    if (!tbody) return;
    const t = translations[currentLanguage] || translations.en;

    if (notificationRecipientsState === 'loading') {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">${t.recipients_loading}</td></tr>`;
      return;
    }
    if (notificationRecipientsState === 'error') {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--red); padding:20px;">${t.recipients_load_error} <button class="btn btn-sm btn-secondary" type="button" onclick="window.retryRecipientsList()">${t.feedback_retry}</button></td></tr>`;
      return;
    }
    if (notificationRecipientsState === 'idle') {
      // Nothing has been asked for yet: the table starts blank, as it always did.
      tbody.innerHTML = '';
      return;
    }

    tbody.innerHTML = '';
    if (notificationRecipientsList.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">${t.recipients_empty}</td></tr>`;
      return;
    }

    notificationRecipientsList.forEach(rec => {
      const row = document.createElement('tr');
      const channelBadge = rec.channel === 'whatsapp' 
        ? `<span class="badge" style="background:#25D366; color:#000;"><i class="fab fa-whatsapp"></i> WhatsApp</span>`
        : `<span class="badge" style="background:#0088cc; color:#fff;"><i class="fab fa-telegram-plane"></i> Telegram</span>`;
      
      const eventsStr = Array.isArray(rec.events) ? rec.events.map(ev => `<span class="badge badge-secondary" style="font-size:10px; margin:2px;">${t[`ev_${ev}`] || ev}</span>`).join('') : '-';

      row.innerHTML = `
        <td>${channelBadge}</td>
        <td><strong>${escapeHtml(rec.target)}</strong></td>
        <td>${escapeHtml(rec.label || '-')}</td>
        <td>${eventsStr}</td>
        <td><span class="badge ${rec.isActive !== false ? 'badge-success' : 'badge-danger'}">${rec.isActive !== false ? t.admin_active : t.admin_suspended}</span></td>
        <td style="text-align:center;">
          <div style="display:inline-flex; gap:6px; justify-content:center;">
            <button class="btn btn-sm btn-info" onclick="window.testNotificationRecipient('${rec._id}')" title="${t.action_test}"><i class="fas fa-paper-plane"></i></button>
            <button class="btn btn-sm btn-danger" onclick="window.deleteNotificationRecipient('${rec._id}')" title="${t.action_delete}"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      `;
      tbody.appendChild(row);
    });
  }

  // E02e: recipientModal runs on the shared focus lifecycle
  // (window.ZainBotA11y, §7.3), same pattern as E02a/b/c/d. The helper owns
  // focus/stack/inert only; `.active` stays the visual switch — removed by
  // onClose and by the explicit fallback in closeRecipientModal. Create/
  // test/delete flows (D07) are untouched; recipient owns no polling.
  const closeRecipientModal = () => {
    const recipientModalEl = document.getElementById('recipientModal');
    if (!recipientModalEl) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(recipientModalEl);
      }
    } catch (err) {
      console.error(err);
    } finally {
      recipientModalEl.classList.remove('active');
    }
  };

  window.openRecipientModal = function() {
    const modal = document.getElementById('recipientModal');
    if (!modal) return;
    document.getElementById('recipientForm').reset();
    document.getElementById('recipientIdInput').value = '';
    modal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(modal, {
          opener: document.activeElement && document.activeElement.nodeType === 1
            ? document.activeElement
            : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => modal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  // D07c: test + delete share one lock per recipient row (D06 outcome
  // contract: `delivered` means sent; `configured` renders as
  // configured-not-sent, never as sent). A free-plan 403 surfaces its message
  // and never logs out (redirect happens on 401 only).
  window.testNotificationRecipient = async function(id) {
    const t = translations[currentLanguage] || translations.en;
    try {
      await withEntityLock(`recipient:${id}`, id, async () => {
        const res = await dashboardRequest(`/api/notifications/recipients/${id}/test`, { method: 'POST' }, { operation: 'mutation' });
        if (res && res.success && res.outcome === 'delivered') {
          alert(t.recipient_test_sent);
        } else if (res && res.outcome === 'configured') {
          alert(t.recipient_test_configured);
        } else {
          alert(res?.message || t.recipient_test_failed);
        }
      });
    } catch (e) {
      console.error(e);
      alert(t.recipient_test_failed);
    }
  };

  window.deleteNotificationRecipient = async function(id) {
    const t = translations[currentLanguage] || translations.en;
    if (!confirm(t.delete_recipient_confirm)) return;
    try {
      await withEntityLock(`recipient:${id}`, id, async () => {
        const res = await dashboardRequest(`/api/notifications/recipients/${id}`, { method: 'DELETE' }, { operation: 'mutation' });
        if (res && res.success) {
          await loadNotificationRecipients();
        } else {
          alert(res?.message || t.recipient_delete_failed);
        }
      });
    } catch (e) {
      console.error(e);
      alert(t.recipient_delete_failed);
    }
  };

  document.getElementById('addRecipientBtn')?.addEventListener('click', () => window.openRecipientModal());
  const recipientForm = document.getElementById('recipientForm');
  if (recipientForm) {
    recipientForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = translations[currentLanguage] || translations.en;
      const selectedEvents = Array.from(document.querySelectorAll('input[name="recipientEvents"]:checked')).map(el => el.value);

      const payload = {
        botId: currentBot._id,
        channel: document.getElementById('recipientChannelSelect').value,
        target: document.getElementById('recipientTargetInput').value.trim(),
        label: document.getElementById('recipientLabelInput').value.trim(),
        events: selectedEvents,
      };

      // D07b: create guard — one in-flight create (no duplicate channels),
      // submit conflicting control disabled, inputs retained on failure.
      const core = window.ZainBotRequest;
      const run = core && typeof core.runExclusive === 'function'
        ? (k, op) => core.runExclusive(k, op)
        : (k, op) => op();
      const feedback = window.ZainBotFeedback;
      const submitBtn = recipientForm.querySelector('[type="submit"]');
      const guarded = feedback && typeof feedback.withPending === 'function' && submitBtn
        ? () => feedback.withPending('recipient-create', [submitBtn], () => saveRecipient(payload))
        : () => saveRecipient(payload);
      try {
        await run('recipient-create', guarded);
      } catch (err) {
        console.error(err);
      }

      async function saveRecipient(body) {
        try {
          const res = await dashboardRequest('/api/notifications/recipients', {
            method: 'POST',
            body: JSON.stringify(body)
          }, { operation: 'mutation' });

          if (res && res.success) {
            closeRecipientModal();
            alert(t.recipient_saved_ok);
            await loadNotificationRecipients();
          } else {
            // Free-plan 403 and validation errors surface their message here
            // and never log out (redirect happens on 401 only).
            alert(res?.message || t.recipient_save_failed);
          }
        } catch (err) {
          console.error(err);
          alert(t.recipient_save_failed);
        }
      }
    });
  }

  // 5.5 DEDICATED WEB CHAT PAGE CUSTOMIZER & LIVE PREVIEW
  const THEME_PRESETS = {
    cyber_dark: {
      header: '#0F172A',
      outerBackgroundColor: '#0A0F1D',
      containerBackgroundColor: '#0F172A',
      chatAreaBackground: '#0B1329',
      botMessageBackground: '#1E293B',
      botMessageTextColor: '#FFFFFF',
      userMessageBackground: '#06B6D4',
      userMessageTextColor: '#FFFFFF',
      sendButtonColor: '#06B6D4',
      button: '#06B6D4',
      titleColor: '#FFFFFF',
    },
    emerald_clean: {
      header: '#065F46',
      outerBackgroundColor: '#F8FAFC',
      containerBackgroundColor: '#FFFFFF',
      chatAreaBackground: '#F1F5F9',
      botMessageBackground: '#E2E8F0',
      botMessageTextColor: '#0F172A',
      userMessageBackground: '#059669',
      userMessageTextColor: '#FFFFFF',
      sendButtonColor: '#059669',
      button: '#059669',
      titleColor: '#FFFFFF',
    },
    royal_purple: {
      header: '#1E1145',
      outerBackgroundColor: '#0F0728',
      containerBackgroundColor: '#180D38',
      chatAreaBackground: '#130A2A',
      botMessageBackground: '#2A1659',
      botMessageTextColor: '#FFFFFF',
      userMessageBackground: '#8B5CF6',
      userMessageTextColor: '#FFFFFF',
      sendButtonColor: '#8B5CF6',
      button: '#8B5CF6',
      titleColor: '#FFFFFF',
    }
  };

  let currentChatLogoUrl = '';
  let chatLogoFileToUpload = null;

  window.handleChatLogoChange = function(event) {
    const file = event.target.files[0];
    if (!file) return;
    chatLogoFileToUpload = file;
    currentChatLogoUrl = URL.createObjectURL(file);

    const logoImg = document.getElementById('chatPageLogoImg');
    const defaultIcon = document.getElementById('chatPageDefaultLogoIcon');
    const removeBtn = document.getElementById('removeChatLogoBtn');

    if (logoImg) {
      logoImg.src = currentChatLogoUrl;
      logoImg.style.display = 'block';
    }
    if (defaultIcon) defaultIcon.style.display = 'none';
    if (removeBtn) removeBtn.style.display = 'inline-flex';

    window.updateLivePreview();
  };

  window.removeChatLogo = function() {
    chatLogoFileToUpload = null;
    currentChatLogoUrl = '';
    const input = document.getElementById('chatPageLogoInput');
    if (input) input.value = '';

    const logoImg = document.getElementById('chatPageLogoImg');
    const defaultIcon = document.getElementById('chatPageDefaultLogoIcon');
    const removeBtn = document.getElementById('removeChatLogoBtn');

    if (logoImg) {
      logoImg.src = '';
      logoImg.style.display = 'none';
    }
    if (defaultIcon) defaultIcon.style.display = 'block';
    if (removeBtn) removeBtn.style.display = 'none';

    window.updateLivePreview();
  };

  window.applyThemePreset = function(presetKey) {
    const preset = THEME_PRESETS[presetKey];
    if (!preset) return;

    document.querySelectorAll('.theme-preset-card').forEach(card => {
      const isActive = card.getAttribute('data-preset') === presetKey;
      card.classList.toggle('active', isActive);
      card.style.borderColor = isActive ? 'var(--cyan)' : 'var(--glass-border)';
    });

    document.getElementById('chatColorHeader').value = preset.header;
    document.getElementById('chatColorBg').value = preset.outerBackgroundColor;
    document.getElementById('chatColorBotBubble').value = preset.botMessageBackground;
    document.getElementById('chatColorUserBubble').value = preset.userMessageBackground;
    document.getElementById('chatColorButton').value = preset.sendButtonColor;
    document.getElementById('chatColorTitle').value = preset.titleColor;

    window.updateLivePreview();
  };

  window.updateLivePreview = function() {
    const title = document.getElementById('chatPageTitleInput')?.value.trim() || 'ZainBot AI Sales Agent';
    const headerColor = document.getElementById('chatColorHeader')?.value || '#0f172a';
    const bgColor = document.getElementById('chatColorBg')?.value || '#0a0f1d';
    const botBubbleColor = document.getElementById('chatColorBotBubble')?.value || '#1e293b';
    const userBubbleColor = document.getElementById('chatColorUserBubble')?.value || '#06b6d4';
    const buttonColor = document.getElementById('chatColorButton')?.value || '#06b6d4';
    const titleColor = document.getElementById('chatColorTitle')?.value || '#ffffff';
    const questionsText = document.getElementById('chatPageSuggestedQuestions')?.value || '';
    const questionsEnabled = document.getElementById('chatPageSuggestedEnabled')?.checked !== false;
    const imageUploadEnabled = document.getElementById('chatPageImageUploadEnabled')?.checked !== false;

    // Update Header & Avatar
    const previewHeader = document.getElementById('previewHeader');
    if (previewHeader) previewHeader.style.backgroundColor = headerColor;

    const previewLogoImg = document.getElementById('previewLogoImg');
    const previewDefaultIcon = document.getElementById('previewDefaultIcon');
    if (currentChatLogoUrl) {
      if (previewLogoImg) {
        previewLogoImg.src = currentChatLogoUrl;
        previewLogoImg.style.display = 'block';
      }
      if (previewDefaultIcon) previewDefaultIcon.style.display = 'none';
    } else {
      if (previewLogoImg) {
        previewLogoImg.src = '';
        previewLogoImg.style.display = 'none';
      }
      if (previewDefaultIcon) previewDefaultIcon.style.display = 'block';
    }

    const previewTitle = document.getElementById('previewChatTitle');
    if (previewTitle) {
      previewTitle.textContent = title;
      previewTitle.style.color = titleColor;
    }

    // Update Container & Backgrounds
    const previewContainer = document.getElementById('livePreviewContainer');
    if (previewContainer) previewContainer.style.backgroundColor = bgColor;

    const previewChatArea = document.getElementById('previewChatArea');
    if (previewChatArea) previewChatArea.style.backgroundColor = bgColor;

    const previewFooter = document.getElementById('previewInputFooter');
    if (previewFooter) previewFooter.style.backgroundColor = headerColor;

    // Update Bubbles
    const isLightBotBubble = botBubbleColor.toLowerCase() === '#e2e8f0' || botBubbleColor.toLowerCase() === '#ffffff' || botBubbleColor.toLowerCase() === '#f8fafc';
    const botTextColor = isLightBotBubble ? '#0F172A' : '#FFFFFF';

    const b1 = document.getElementById('previewBotBubble1');
    if (b1) {
      b1.style.backgroundColor = botBubbleColor;
      b1.style.color = botTextColor;
    }
    const b2 = document.getElementById('previewBotBubble2');
    if (b2) {
      b2.style.backgroundColor = botBubbleColor;
      b2.style.color = botTextColor;
    }

    const ub = document.getElementById('previewUserBubble');
    if (ub) {
      ub.style.backgroundColor = userBubbleColor;
      ub.style.color = '#FFFFFF';
    }

    // Update Button & Image Toggle
    const sendBtn = document.getElementById('previewSendBtn');
    if (sendBtn) sendBtn.style.backgroundColor = buttonColor;

    const imgBtn = document.getElementById('previewImageBtn');
    if (imgBtn) imgBtn.style.display = imageUploadEnabled ? 'block' : 'none';

    // Update Questions Chips
    const questionsBar = document.getElementById('previewQuestionsBar');
    if (questionsBar) {
      if (questionsEnabled) {
        questionsBar.style.display = 'flex';
        questionsBar.innerHTML = '';
        const questionsList = questionsText.split('\n').map(s => s.trim()).filter(Boolean);
        const fallbackList = ['ما هي المنتجات والعروض المتوفرة؟', 'كيف يمكنني حجز موعد؟'];
        const displayList = questionsList.length > 0 ? questionsList : fallbackList;

        displayList.slice(0, 4).forEach((q, idx) => {
          const chip = document.createElement('div');
          chip.style.cssText = `padding:4px 10px; border-radius:14px; background:rgba(255,255,255,0.06); border:1px solid ${buttonColor}; color:#fff; font-size:10px; white-space:nowrap; cursor:pointer; transition:all 0.2s; animation:questionFadeIn 0.3s ease ${(idx*0.1).toFixed(2)}s forwards;`;
          chip.textContent = q;
          chip.onclick = () => {
            const userB = document.getElementById('previewUserBubble');
            if (userB) userB.textContent = q;
          };
          questionsBar.appendChild(chip);
        });
      } else {
        questionsBar.style.display = 'none';
      }
    }
  };

  // Share controls use the latest successfully loaded modal's existing link.
  // Language is part of the URL only, never a saved bot or channel setting.
  let chatPageShareUrl = null;
  let chatPageShareGeneration = 0;
  function getChatPageShareUrl(res, language = 'ar') {
    if (!res || (!res.link && !res.linkId)) return null;
    const value = res.link || `${window.location.origin}/chat/${encodeURIComponent(res.linkId)}`;
    try {
      const url = new URL(value, window.location.origin);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] !== 'chat' || parts.length !== 2) return null;
      if (language === 'en') url.searchParams.set('lang', 'en');
      else if (url.searchParams.has('lang')) url.searchParams.delete('lang');
      return url.href;
    } catch (_) { return null; }
  }
  function updateChatPageShareControls(res) {
    const ar = getChatPageShareUrl(res, 'ar');
    const en = getChatPageShareUrl(res, 'en');
    chatPageShareUrl = ar && en ? { ar, en } : null;
    for (const id of ['copyChatPageLinkBtn', 'copyChatPageEnglishLinkBtn']) {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = !chatPageShareUrl;
    }
  }

  window.openChatPageModal = async function(bot = null) {
    const targetBot = bot || currentBot;
    const shareGeneration = ++chatPageShareGeneration;
    updateChatPageShareControls(null);
    if (!targetBot?._id) return;

    const modal = document.getElementById('chatPageModal');
    if (!modal) return;

    // E03d pre-fetch opener capture (E03b lesson): the customizer load
    // below awaits the network, and activeElement may move meanwhile —
    // snapshot the opener before the first await.
    const opener = document.activeElement && document.activeElement.nodeType === 1
      ? document.activeElement
      : undefined;

    const createPanel = document.getElementById('chatPageCreatePanel');
    const linkBar = document.getElementById('chatPageLinkBar');
    const chatForm = document.getElementById('chatPageForm');
    const showCreatePanel = (show) => {
      if (createPanel) createPanel.hidden = !show;
      if (linkBar) linkBar.style.display = show ? 'none' : '';
      if (chatForm) chatForm.style.display = show ? 'none' : '';
    };

    try {
      document.getElementById('chatPageBotId').value = targetBot._id;
      const res = await apiFetch(`/api/chat-page/bot/${targetBot._id}`);
      if (shareGeneration !== chatPageShareGeneration) return;
      if (res && (res.success || res.link)) {
        showCreatePanel(false);
        document.getElementById('chatPageId').value = res.chatPageId || '';
        document.getElementById('chatPageBotId').value = targetBot._id;
        document.getElementById('chatPageTitleInput').value = res.title || targetBot.name || 'ZainBot AI Sales Agent';
        document.getElementById('chatPageSlugInput').value = res.linkId || '';

        // Reset and populate Logo
        currentChatLogoUrl = res.logoUrl || '';
        chatLogoFileToUpload = null;
        const logoInput = document.getElementById('chatPageLogoInput');
        if (logoInput) logoInput.value = '';

        const logoImg = document.getElementById('chatPageLogoImg');
        const defaultLogoIcon = document.getElementById('chatPageDefaultLogoIcon');
        const removeLogoBtn = document.getElementById('removeChatLogoBtn');

        if (currentChatLogoUrl) {
          if (logoImg) {
            logoImg.src = currentChatLogoUrl;
            logoImg.style.display = 'block';
          }
          if (defaultLogoIcon) defaultLogoIcon.style.display = 'none';
          if (removeLogoBtn) removeLogoBtn.style.display = 'inline-flex';
        } else {
          if (logoImg) {
            logoImg.src = '';
            logoImg.style.display = 'none';
          }
          if (defaultLogoIcon) defaultLogoIcon.style.display = 'block';
          if (removeLogoBtn) removeLogoBtn.style.display = 'none';
        }

        const colors = res.colors || {};
        document.getElementById('chatColorHeader').value = colors.header || '#0f172a';
        document.getElementById('chatColorBg').value = colors.outerBackgroundColor || '#0a0f1d';
        document.getElementById('chatColorBotBubble').value = colors.botMessageBackground || '#1e293b';
        document.getElementById('chatColorUserBubble').value = colors.userMessageBackground || '#06b6d4';
        document.getElementById('chatColorButton').value = colors.sendButtonColor || '#06b6d4';
        document.getElementById('chatColorTitle').value = res.titleColor || colors.titleColor || '#ffffff';

        const questions = Array.isArray(res.suggestedQuestions) ? res.suggestedQuestions.join('\n') : '';
        document.getElementById('chatPageSuggestedQuestions').value = questions;
        document.getElementById('chatPageSuggestedEnabled').checked = res.suggestedQuestionsEnabled !== false;
        document.getElementById('chatPageImageUploadEnabled').checked = res.imageUploadEnabled !== false;

        const liveLink = res.link || `${window.location.origin}/chat/${res.linkId}`;
        if (shareGeneration === chatPageShareGeneration) updateChatPageShareControls(res);
        const liveLinkEl = document.getElementById('chatPageLiveLink');
        if (liveLinkEl) {
          liveLinkEl.href = liveLink;
          liveLinkEl.textContent = liveLink;
        }
        const openBtn = document.getElementById('openChatPageBtn');
        if (openBtn) openBtn.href = liveLink;

        const directCardLink = document.getElementById('btnDirectWebChat');
        if (directCardLink) directCardLink.href = liveLink;

        const widgetSnippet = `<script src="${window.location.origin}/widget.js" data-bot-id="${targetBot._id}"></script>`;
        document.getElementById('chatPageWidgetCode').value = widgetSnippet;

        // Trigger Live Preview Update
        window.updateLivePreview();
      } else {
        // No page yet: creation is an intentional action, never a read side effect.
        showCreatePanel(true);
      }
    } catch (e) {
      console.error('Error fetching chat page:', e);
    }

    if (shareGeneration === chatPageShareGeneration) openChatPageDialog(opener);
  };

  window.createChatPageForCurrentBot = async function() {
    const botId = document.getElementById('chatPageBotId').value || currentBot?._id;
    if (!botId) return;
    const t = translations[currentLanguage] || translations.en;
    const btn = document.getElementById('createChatPageBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/chat-page/', {
        method: 'POST',
        body: JSON.stringify({ botId })
      });
      if (res && (res.chatPageId || res.link)) {
        const bot = (workspaceBots || []).find((b) => String(b._id) === String(botId)) || currentBot;
        await window.openChatPageModal(bot);
      } else {
        alert(t.chat_page_create_failed);
      }
    } catch (e) {
      console.error('Error creating chat page:', e);
      alert(t.chat_page_create_failed);
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  window.copyChatPageDirectLink = function(language = 'ar') {
    const url = chatPageShareUrl?.[language === 'en' ? 'en' : 'ar'];
    if (!url) return;
    navigator.clipboard.writeText(url).then(() => {
      const t = translations[currentLanguage] || translations.en;
      alert(t.link_copied_ok || 'Link copied to clipboard!');
    });
  };

  window.copyWidgetEmbedCode = function() {
    const input = document.getElementById('chatPageWidgetCode');
    if (!input) return;
    navigator.clipboard.writeText(input.value).then(() => {
      const t = translations[currentLanguage] || translations.en;
      alert(t.code_copied_ok || 'Widget code copied to clipboard!');
    });
  };

  window.openDirectChatPage = async function(bot = null) {
    const targetBot = bot || currentBot;
    if (!targetBot) return;
    try {
      const res = await apiFetch(`/api/chat-page/bot/${targetBot._id}`);
      if (res && (res.link || res.linkId)) {
        const url = res.link || `${window.location.origin}/chat/${res.linkId}`;
        window.open(url, '_blank');
      } else {
        // No page yet: opening is impossible until one is intentionally created.
        window.openChatPageModal(targetBot);
      }
    } catch (e) {
      console.error('Error opening direct chat page:', e);
    }
  };

  // E03d: chatPageModal runs on the shared focus lifecycle (§7.3), same
  // pattern as E03a/b/c. The helper owns focus/stack/inert only; `.active`
  // stays the visual switch — removed by onClose and by the explicit
  // fallback in closeChatPageDialog. Customizer population, preview,
  // payload and layout hooks are untouched and move no focus, so a late
  // load/save response never refocuses a closed dialog (close on a
  // non-open dialog is a no-op). No layout/CSS changes (B03 owns sizing).
  const openChatPageDialog = (opener) => {
    const chatPageModalEl = document.getElementById('chatPageModal');
    if (!chatPageModalEl) return;
    chatPageModalEl.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(chatPageModalEl, {
          opener: opener && opener.nodeType === 1 ? opener : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => chatPageModalEl.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };
  const closeChatPageDialog = () => {
    const chatPageModalEl = document.getElementById('chatPageModal');
    if (!chatPageModalEl) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(chatPageModalEl);
      }
    } catch (err) {
      console.error(err);
    } finally {
      chatPageModalEl.classList.remove('active');
    }
  };

  document.querySelectorAll('.chat-page-modal-close').forEach(btn => {
    btn.addEventListener('click', () => {
      closeChatPageDialog();
    });
  });

  const chatModalEl = document.getElementById('chatPageModal');
  if (chatModalEl) {
    chatModalEl.addEventListener('click', (e) => {
      if (e.target === chatModalEl) {
        closeChatPageDialog();
      }
    });
  }

  const chatPageForm = document.getElementById('chatPageForm');
  if (chatPageForm) {
    chatPageForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = translations[currentLanguage] || translations.en;
      const chatPageId = document.getElementById('chatPageId').value;
      if (!chatPageId) return;

      let finalLogoUrl = currentChatLogoUrl;
      if (chatLogoFileToUpload) {
        try {
          const formData = new FormData();
          formData.append('image', chatLogoFileToUpload);
          const token = getToken();
          if (!token) throw new Error('AUTH_REQUIRED');
          const response = await fetch('/api/upload', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          });
          if (!response.ok) throw new Error('LOGO_UPLOAD_FAILED');
          const uploadRes = await response.json();
          if (!uploadRes || typeof uploadRes.imageUrl !== 'string' || !uploadRes.imageUrl.trim()) {
            throw new Error('LOGO_UPLOAD_FAILED');
          }
          finalLogoUrl = uploadRes.imageUrl;
        } catch (uploadErr) {
          console.warn('Logo upload failed; settings were not saved:', uploadErr);
          alert(t.chat_logo_upload_failed);
          return;
        }
      }

      const chosenBg = document.getElementById('chatColorBg')?.value || '#0a0f1d';
      const questionsText = document.getElementById('chatPageSuggestedQuestions')?.value || '';
      const questionsList = questionsText.split('\n').map(s => s.trim()).filter(Boolean);

      const payload = {
        title: document.getElementById('chatPageTitleInput').value.trim(),
        titleColor: document.getElementById('chatColorTitle').value,
        linkId: document.getElementById('chatPageSlugInput').value.trim(),
        logoUrl: finalLogoUrl,
        colors: {
          header: document.getElementById('chatColorHeader').value,
          outerBackgroundColor: chosenBg,
          containerBackgroundColor: chosenBg,
          chatAreaBackground: chosenBg,
          botMessageBackground: document.getElementById('chatColorBotBubble').value,
          botMessageTextColor: '#ffffff',
          userMessageBackground: document.getElementById('chatColorUserBubble').value,
          userMessageTextColor: '#ffffff',
          sendButtonColor: document.getElementById('chatColorButton').value,
          button: document.getElementById('chatColorButton').value,
          titleColor: document.getElementById('chatColorTitle').value,
        },
        suggestedQuestions: questionsList,
        suggestedQuestionsEnabled: document.getElementById('chatPageSuggestedEnabled').checked,
        imageUploadEnabled: document.getElementById('chatPageImageUploadEnabled').checked,
      };

      try {
        const res = await apiFetch(`/api/chat-page/${chatPageId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });

        if (res && res.success) {
          // Invalidate client caches
          try {
            if (window.clearPageCache) window.clearPageCache('publicChatPage');
            localStorage.removeItem('publicChatPage_' + payload.linkId);
            localStorage.removeItem('publicChatPage_' + chatPageId);
          } catch (cErr) {}

          alert(t.chat_page_saved_ok || 'Chat page settings saved successfully!');
          closeChatPageDialog();
          if (res.link) {
            const liveLinkEl = document.getElementById('chatPageLiveLink');
            if (liveLinkEl) { liveLinkEl.href = res.link; liveLinkEl.textContent = res.link; }
            const directCardLink = document.getElementById('btnDirectWebChat');
            if (directCardLink) directCardLink.href = res.link;
          }
        } else {
          alert(res?.message || 'Failed to save chat page settings');
        }
      } catch (err) {
        console.error(err);
      }
    });
  }

  // 6. DEVELOPER SETTINGS & WEBHOOKS
  let devApiKeys = [];
  let webhookLogs = [];

  // D07a: settings resources load INDEPENDENTLY — each section has its own
  // try/catch, so an early failure never blocks recipients/logs. Every
  // section returns true (loaded), false (failed), or 'stale' (superseded).
  let settingsRun = 0;
  async function loadSettingsApiKeys() {
    try {
      const keysRes = await dashboardRequest('/api/integrations/keys');
      if (!(keysRes && keysRes.success)) throw new Error('Keys unavailable');
      devApiKeys = keysRes.data;
      renderApiKeys();
      return true;
    } catch (e) {
      console.error('loadSettingsApiKeys_error', e);
      return false;
    }
  }
  async function loadSettingsWebhookConfig(botId) {
    try {
      const whRes = await dashboardRequest(`/api/integrations/webhooks?botId=${botId}`);
      if (whRes && whRes.success && whRes.data) {
        const config = whRes.data;
        document.getElementById('webhookUrlInput').value = config.url || '';
        document.getElementById('webhookSecretInput').value = config.secret || '';

        // Toggles checkbox events
        const checkboxes = document.getElementsByName('webhookEvents');
        checkboxes.forEach(chk => {
          chk.checked = config.events ? config.events.includes(chk.value) : false;
        });
      }
      return true;
    } catch (e) {
      console.error('loadSettingsWebhookConfig_error', e);
      return false;
    }
  }
  async function loadSettingsWebhookLogs(botId) {
    try {
      const logsRes = await dashboardRequest(`/api/integrations/webhooks/logs?botId=${botId}`);
      if (!(logsRes && logsRes.success)) throw new Error('Webhook logs unavailable');
      webhookLogs = logsRes.data;
      renderWebhookLogs();
      return true;
    } catch (e) {
      console.error('loadSettingsWebhookLogs_error', e);
      return false;
    }
  }
  async function loadSettingsData() {
    if (!currentBot) return;
    const botId = String(currentBot._id);
    const run = ++settingsRun;

    await loadSettingsApiKeys();
    if (run !== settingsRun || String(currentBot?._id) !== botId) return;
    await loadSettingsWebhookConfig(botId);
    if (run !== settingsRun || String(currentBot?._id) !== botId) return;
    await loadSettingsWebhookLogs(botId);
    if (run !== settingsRun || String(currentBot?._id) !== botId) return;

    // Local bot-direct paints (no fetch).
    const backupKeysSec = document.getElementById('backupKeysSection');
    if (backupKeysSec) {
      const isGrowth = currentUser && currentUser.subscriptionTier && currentUser.subscriptionTier.startsWith('growth');
      backupKeysSec.style.display = isGrowth ? 'block' : 'none';
    }

    document.getElementById('backupProvider').value = currentBot.backupProvider || 'openai';
    document.getElementById('backupApiKey').value = currentBot.backupApiKey || '';
    document.getElementById('backupModel').value = currentBot.backupModel || '';
    document.getElementById('backupBaseUrl').value = currentBot.backupBaseUrl || '';

    // Load the model selector for this account's entitlements
    await loadPrimaryModelSelect();

    // Load multi-channel notification recipients
    await loadNotificationRecipients();
  }

  function modelOptionValue(provider, modelId) {
    return `${provider}::${modelId}`;
  }

  async function loadPrimaryModelSelect() {
    const select = document.getElementById('primaryModelSelect');
    if (!select || !currentBot) return;

    try {
      const res = await apiFetch('/api/ai/available-models');
      if (!res || !res.success) return;
      const { allowAuto, models } = res.data;
      const t = translations[currentLanguage] || translations.en;

      select.innerHTML = '';
      if (allowAuto !== false) {
        const autoOption = document.createElement('option');
        autoOption.value = '';
        autoOption.setAttribute('data-i18n', 'model_select_auto');
        autoOption.textContent = t.model_select_auto;
        select.appendChild(autoOption);
      }
      (models || []).forEach((model) => {
        const option = document.createElement('option');
        option.value = modelOptionValue(model.provider, model.modelId);
        option.textContent = `${model.displayName} (${model.provider})`;
        select.appendChild(option);
      });

      // Preselect the bot's saved manual model when it is still offered.
      const savedProvider = String(currentBot.userProvider || '').toLowerCase();
      const savedModel = String(currentBot.userModel || '');
      const savedValue = savedModel
        ? modelOptionValue(savedProvider === 'gemini' ? 'google' : savedProvider, savedModel)
        : '';
      if (savedValue && [...select.options].some((opt) => opt.value === savedValue)) {
        select.value = savedValue;
      } else if (![...select.options].some((opt) => opt.value === '')) {
        // Auto not allowed and saved model unavailable: default to first entry
        if (select.options.length > 0) select.selectedIndex = 0;
      }
    } catch (e) {
      console.error(e);
    }
  }

  const savePrimaryModelBtn = document.getElementById('savePrimaryModelBtn');
  savePrimaryModelBtn?.addEventListener('click', async () => {
    if (!currentBot) return;
    const t = translations[currentLanguage] || translations.en;
    const select = document.getElementById('primaryModelSelect');
    const msgEl = document.getElementById('modelSaveMsg');
    const showMsg = (text, ok) => {
      if (!msgEl) return;
      msgEl.textContent = text;
      msgEl.style.color = ok ? 'var(--green)' : 'var(--red)';
    };

    if (!select) return;
    const [provider, modelId] = String(select.value).split('::');

    try {
      savePrimaryModelBtn.disabled = true;
      const res = await apiFetch(`/api/bots/${currentBot._id}`, {
        method: 'PUT',
        body: JSON.stringify({
          userProvider: provider || 'openai',
          userModel: modelId || ''
        })
      });
      savePrimaryModelBtn.disabled = false;

      if (res && res.success) {
        currentBot.userProvider = provider || '';
        currentBot.userModel = modelId || '';
        showMsg(t.model_saved_ok, true);
      } else if (res && res.error === 'AI_MODEL_NOT_ENTITLED') {
        showMsg(t.model_save_failed, false);
      } else {
        showMsg(t.model_save_failed, false);
      }
    } catch (e) {
      savePrimaryModelBtn.disabled = false;
      console.error(e);
      showMsg(t.model_save_failed, false);
    }
  });

  function renderApiKeys() {
    const apiKeysContainer = document.getElementById('apiKeysContainer');
    if (!apiKeysContainer) return;
    apiKeysContainer.innerHTML = '';

    if (devApiKeys.length === 0) {
      apiKeysContainer.innerHTML = `<div style="text-align:center; padding:16px; color:var(--text-muted);">${(translations[currentLanguage] || translations.en).api_keys_empty}</div>`;
      return;
    }

    devApiKeys.forEach(key => {
      const card = document.createElement('div');
      card.className = 'glass-card';
      card.style.padding = '12px 16px';
      card.style.marginBottom = '8px';
      card.style.display = 'flex';
      card.style.justifyContent = 'space-between';
      card.style.alignItems = 'center';

      card.innerHTML = `
        <div>
          <h4 style="font-size:13px; font-weight:600; margin-bottom:2px;">${key.name}</h4>
          <span style="font-size:11px; color:var(--text-muted);">${(translations[currentLanguage] || translations.en).created_label}: ${formatDate(key.createdAt, { year: 'numeric', month: 'short', day: 'numeric' })}</span>
        </div>
        <button class="btn btn-secondary btn-sm" onclick="revokeApiKey('${key._id}')" style="padding:6px 10px; border-color:rgba(239, 68, 68, 0.3); color:var(--red);"><i class="fas fa-trash"></i></button>
      `;
      apiKeysContainer.appendChild(card);
    });
  }

  function renderWebhookLogs() {
    const tableBody = document.getElementById('webhookLogsTableBody');
    if (!tableBody) return;
    tableBody.innerHTML = '';

    if (webhookLogs.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">${(translations[currentLanguage] || translations.en).webhook_history_empty}</td></tr>`;
      return;
    }

    webhookLogs.forEach(log => {
      const row = document.createElement('tr');
      const badge = log.success ? 'badge-success' : 'badge-danger';
      const t = translations[currentLanguage] || translations.en;
      const statusText = log.responseStatus ? log.responseStatus : t.webhook_status_timeout;

      row.innerHTML = `
        <td>${formatDate(log.timestamp)}</td>
        <td><code>${log.event}</code></td>
        <td>${log.url}</td>
        <td><span class="badge ${badge}">${statusText}</span></td>
        <td><button class="btn btn-secondary btn-sm" onclick="retryWebhook('${log._id}')" style="padding:4px 8px;"><i class="fas fa-redo"></i> ${t.webhook_retry_action}</button></td>
      `;
      tableBody.appendChild(row);
    });
  }

  // Generate Dev Key Event
  const generateKeyBtn = document.getElementById('generateKeyBtn');
  if (generateKeyBtn) {
    generateKeyBtn.addEventListener('click', async () => {
      const t = translations[currentLanguage] || translations.en;
      const name = prompt(t.apikey_name_prompt);
      if (!name) return;

      try {
        const res = await apiFetch('/api/integrations/keys', {
          method: 'POST',
          body: JSON.stringify({ name })
        });
        if (res && res.success) {
          alert(t.apikey_created_alert.split('{key}').join(res.data.key));
          loadSettingsData();
        }
      } catch (err) {
        console.error(err);
      }
    });
  }

  // Save webhook config
  const webhookConfigForm = document.getElementById('webhookConfigForm');
  if (webhookConfigForm) {
    webhookConfigForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = document.getElementById('webhookUrlInput').value.trim();
      const checkBoxes = document.getElementsByName('webhookEvents');
      const events = [];
      checkBoxes.forEach(chk => {
        if (chk.checked) events.push(chk.value);
      });

      try {
        const res = await apiFetch('/api/integrations/webhooks', {
          method: 'POST',
          body: JSON.stringify({
            botId: currentBot._id,
            url,
            events
          })
        });
        if (res && res.success) {
          document.getElementById('webhookSecretInput').value = res.data.secret;
          alert((translations[currentLanguage] || translations.en).webhook_saved_ok);
          loadSettingsData();
        }
      } catch (err) {
        console.error(err);
      }
    });
  }

  // Backup keys settings save
  const backupKeysForm = document.getElementById('backupKeysForm');
  if (backupKeysForm) {
    backupKeysForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const backupProvider = document.getElementById('backupProvider').value;
      const backupApiKey = document.getElementById('backupApiKey').value.trim();
      const backupModel = document.getElementById('backupModel').value.trim();
      const backupBaseUrl = document.getElementById('backupBaseUrl').value.trim();

      try {
        const res = await apiFetch(`/api/bots/${currentBot._id}`, {
          method: 'PUT',
          body: JSON.stringify({
            backupProvider,
            backupApiKey,
            backupModel,
            backupBaseUrl
          })
        });

        if (res && res.success) {
          alert((translations[currentLanguage] || translations.en).backup_saved_ok);
        }
      } catch (e) {
        console.error(e);
      }
    });
  }

  // 7. SUPER ADMIN CONTROL CENTER & USERS MANAGEMENT
  let adminUsersList = [];
  let adminKeys = [];

  // C03: SUPERSEDED legacy pair (kept without cleanup per plan). Function hoisting
  // means the paginated loader + DOM-based renderer below are the live ones that
  // every caller — and the language render registry — actually invoke.
  async function loadAdminUsers() {
    try {
      const res = await apiFetch('/api/users?populate=bots');
      adminUsersList = Array.isArray(res) ? res : (res && res.data ? res.data : []);
      renderAdminUsers();
    } catch (e) {
      console.error('Error loading admin users:', e);
    }
  }

  function renderAdminUsers() {
    const tbody = document.getElementById('adminUsersTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const isAr = currentLanguage === 'ar';

    if (adminUsersList.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="padding:24px; text-align:center; color:var(--text-muted);">${isAr ? 'لا يوجد مستخدمين مسجلين حالياً.' : 'No users registered yet.'}</td></tr>`;
      return;
    }

    adminUsersList.forEach((u) => {
      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid var(--glass-border)';

      const roleBadge = u.role === 'superadmin'
        ? `<span class="badge" style="background:var(--orange); color:#000; font-weight:700;">${isAr ? 'مدير عام (SuperAdmin)' : 'Super Admin'}</span>`
        : `<span class="badge" style="background:var(--blue); color:#fff;">${isAr ? 'تاجر / مستخدم' : 'Merchant / User'}</span>`;

      const statusBadge = u.status === 'suspended'
        ? `<span class="badge badge-danger">${isAr ? 'موقوف' : 'Suspended'}</span>`
        : `<span class="badge badge-success">${isAr ? 'نشط' : 'Active'}</span>`;

      const botsCount = Array.isArray(u.bots) ? u.bots.length : 0;
      const botUnitText = isAr ? 'بوت' : 'Bot(s)';

      const suspendText = u.status === 'suspended' 
        ? (isAr ? '<i class="fas fa-check"></i> تفعيل' : '<i class="fas fa-check"></i> Activate')
        : (isAr ? '<i class="fas fa-ban" style="color:var(--red);"></i> تعليق' : '<i class="fas fa-ban" style="color:var(--red);"></i> Suspend');

      const impersonateText = isAr ? '<i class="fas fa-user-secret"></i> دخول كـ' : '<i class="fas fa-user-secret"></i> Login As';

      tr.innerHTML = `
        <td style="padding:12px; font-weight:600;">${u.username}</td>
        <td style="padding:12px; font-size:12px; color:var(--cyan);">${u.email}</td>
        <td style="padding:12px;">${roleBadge}</td>
        <td style="padding:12px; font-size:12px;">${u.subscriptionTier || 'free'}</td>
        <td style="padding:12px;">${statusBadge}</td>
        <td style="padding:12px; font-size:12px;">${botsCount} ${botUnitText}</td>
        <td style="padding:12px; text-align:center;">
          <button class="btn btn-secondary btn-sm" onclick="toggleUserStatus('${u._id}', '${u.status === 'suspended' ? 'active' : 'suspended'}')" style="padding:4px 8px; font-size:11px; margin-left:4px;">
            ${suspendText}
          </button>
          <button class="btn btn-secondary btn-sm" onclick="impersonateUser('${u._id}')" style="padding:4px 8px; font-size:11px; border-color:var(--orange); color:var(--orange);">
            ${impersonateText}
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  }

  window.toggleUserStatus = async function(userId, newStatus) {
    const t = translations[currentLanguage] || translations.en;
    if (!confirm(t.admin_legacy_status_confirm.replace('{status}', newStatus === 'active' ? t.admin_active : t.admin_suspended))) return;
    try {
      await apiFetch(`/api/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus })
      });
      loadAdminUsers();
    } catch (e) {
      alert(t.admin_legacy_status_failed);
    }
  };

  window.impersonateUser = async function(userId) {
    const t = translations[currentLanguage] || translations.en;
    if (!confirm(t.admin_legacy_impersonate_confirm)) return;
    try {
      const res = await apiFetch('/api/admin/impersonation/sessions', {
        method: 'POST',
        body: JSON.stringify({ subjectUserId: userId })
      });
      if (res && res.token) {
        if (window.saveAuthSession) window.saveAuthSession({ token: res.token });
        else localStorage.setItem('token', res.token);
        alert(t.admin_legacy_impersonate_ok);
        window.location.reload();
      } else {
        alert(res?.message || t.admin_legacy_impersonate_failed);
      }
    } catch (e) {
      alert(t.admin_legacy_auth_error);
    }
  };

  // Real admin controls replace the legacy table renderer above. They use DOM
  // nodes for user data so a username or email can never become HTML markup.
  const adminUsersPageState = { page: 1, pages: 1, total: 0, limit: 25 };
  const adminUserModal = document.getElementById('adminUserModal');
  // E03b: adminUserModal runs on the shared focus lifecycle (§7.3), same
  // pattern as E03a. The helper owns focus/stack/inert only; `.active`
  // stays the visual switch — removed by onClose and by the explicit
  // fallback in closeAdminUserDialog. Role/tier/status population, payloads
  // and the post-save reload are untouched and move no focus, so a late
  // edit-fetch or save response never refocuses a closed dialog (close on
  // a non-open dialog is a no-op).
  const openAdminUserDialog = () => {
    if (!adminUserModal) return;
    adminUserModal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(adminUserModal, {
          opener: document.activeElement && document.activeElement.nodeType === 1
            ? document.activeElement
            : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => adminUserModal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };
  const closeAdminUserDialog = () => {
    if (!adminUserModal) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(adminUserModal);
      }
    } catch (err) {
      console.error(err);
    } finally {
      adminUserModal.classList.remove('active');
    }
  };
  const impersonationModal = document.getElementById('impersonationModal');

  function adminCell(row, value, style = '') {
    const cell = document.createElement('td');
    cell.style.cssText = `padding:12px;${style}`;
    cell.textContent = value || '—';
    row.appendChild(cell);
  }

  function quotaLimitForTier(tier) {
    return ({ growth_1k: 1000, growth_10k: 10000, growth_50k: 50000, unlimited: 999999 })[tier] || 250;
  }

  function renderAccountMenu() {
    if (!currentUser) return;
    const text = translations[currentLanguage] || translations.en;
    const used = Number(currentUser.monthlyMessagesUsed) || 0;
    const unlimited = currentUser.subscriptionTier === 'unlimited';
    const remaining = unlimited ? text.quota_unlimited : Math.max(0, quotaLimitForTier(currentUser.subscriptionTier) - used);
    document.getElementById('accountMenuName').textContent = currentUser.username || '—';
    document.getElementById('accountMenuEmail').textContent = currentUser.email || '—';
    document.getElementById('accountMenuQuota').textContent = unlimited ? remaining : `${remaining} / ${quotaLimitForTier(currentUser.subscriptionTier)}`;
  }

  function clientAgentLimit(tier) {
    return ({ free: 1, growth_1k: 5, growth_10k: 15, growth_50k: 50, unlimited: Infinity })[tier] || 1;
  }

  // Cross-tenant admin context: true when the selected bot belongs to another
  // account (only possible for a direct superadmin's all-tenants list).
  function isForeignBot(bot) {
    if (!bot?._id || !currentUser?._id) return false;
    return String(bot.userId?._id || bot.userId || '') !== String(currentUser._id);
  }

  function updateCrossTenantMarker() {
    const badge = document.getElementById('overviewCrossTenantBadge');
    if (!badge) return;
    const foreign = isForeignBot(currentBot);
    badge.hidden = !foreign;
    if (foreign) {
      const owner = currentBot?.userId;
      const ownerLabel = (owner && (owner.username || owner.email)) || '';
      const t = translations[currentLanguage] || translations.en;
      badge.textContent = ownerLabel
        ? `${t.workspace_cross_tenant_badge}: ${ownerLabel}`
        : t.workspace_cross_tenant_badge;
    }
  }

  // Explicit admin selection state: the visible tenants are listed and the
  // admin intentionally picks one; the choice holds for this session only.
  function renderTenantPicker(bots) {
    const panel = document.getElementById('workspaceTenantPicker');
    const list = document.getElementById('workspaceTenantPickerList');
    if (!panel || !list) return;
    panel.hidden = false;
    list.replaceChildren();
    bots.forEach((bot) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      const owner = bot.userId;
      const ownerLabel = (owner && (owner.username || owner.email)) || '';
      btn.textContent = ownerLabel ? `${bot.name} — ${ownerLabel}` : String(bot.name);
      btn.addEventListener('click', () => refreshActiveBot(bot));
      list.appendChild(btn);
    });
  }

  function refreshActiveBot(bot) {
    currentBot = bot;
    if (onboardingReturn && !onboardingReturnMatches(onboardingReturn)) onboardingReturn = null;
    updateCrossTenantMarker();
    if (isForeignBot(bot)) {
      // Cross-tenant admin selection: intentional and session-scoped only.
      localStorage.removeItem('zainbot_active_bot_id');
    } else {
      localStorage.setItem('zainbot_active_bot_id', String(bot._id));
    }
    sessionStorage.setItem('zainbot_active_bot_session', String(bot._id));
    const picker = document.getElementById('workspaceTenantPicker');
    if (picker) picker.hidden = true;
    const widgetSnippetCode = document.getElementById('widgetSnippetCode');
    if (widgetSnippetCode) widgetSnippetCode.textContent = `<script src="${window.location.origin}/widget.js" data-bot-id="${bot._id}"></script>`;
    loadAgents();
  }

  function renderAgents() {
    const list = document.getElementById('agentsList');
    const entitlement = document.getElementById('agentsEntitlement');
    if (!list || !entitlement) return;
    const t = translations[currentLanguage] || translations.en;
    const tier = currentUser?.subscriptionTier || 'free';
    const limit = clientAgentLimit(tier);
    entitlement.textContent = `${workspaceBots.length} / ${limit === Infinity ? '∞' : limit} ${t.agents_entitlement_unit} ${tier}`;
    list.replaceChildren();
    workspaceBots.forEach((bot) => {
      const card = document.createElement('article');
      card.className = 'glass-card';
      card.style.padding = '18px';
      const title = document.createElement('h3');
      title.textContent = bot.name;
      title.style.marginBottom = '6px';
      const meta = document.createElement('p');
      const botMode = bot.replyMode || (bot.autoReplyEnabled === false ? 'manual' : 'auto');
      const botModeLabel = botMode === 'copilot'
        ? t.reply_mode_copilot
        : (botMode === 'manual' ? t.reply_mode_manual : t.reply_mode_auto);
      const role = String(bot.agentType || 'customer_support');
      const roleKey = role === 'customer_support' ? 'agent_role_support'
        : role === 'sales' ? 'agent_role_sales'
        : role === 'lead_qualification' ? 'agent_role_leads'
        : role === 'custom' ? 'agent_role_custom' : '';
      const roleLabel = (roleKey && t[roleKey]) || role.replaceAll('_', ' ');
      meta.textContent = `${roleLabel} · ${botModeLabel}`;
      meta.style.cssText = 'font-size:12px; color:var(--text-muted); margin-bottom:12px;';
      const description = document.createElement('p');
      description.textContent = bot.description || bot.welcomeMessage || t.agent_no_description;
      description.style.cssText = 'font-size:13px; color:var(--text-muted); min-height:40px;';
      let foreign = null;
      if (isForeignBot(bot)) {
        const owner = bot.userId;
        const ownerLabel = (owner && (owner.username || owner.email)) || '';
        foreign = document.createElement('p');
        foreign.textContent = ownerLabel ? `${t.workspace_cross_tenant_badge}: ${ownerLabel}` : t.workspace_cross_tenant_badge;
        foreign.style.cssText = 'font-size:11px; color:#f59e0b; font-weight:700; margin-bottom:6px;';
      }
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex; gap:8px; margin-top:16px; flex-wrap:wrap;';
      const select = document.createElement('button');
      select.type = 'button'; select.className = 'btn btn-secondary btn-sm'; select.textContent = String(currentBot?._id) === String(bot._id) ? t.agent_current : t.agent_use_this;
      select.disabled = String(currentBot?._id) === String(bot._id);
      select.addEventListener('click', () => refreshActiveBot(bot));
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'btn btn-secondary btn-sm'; edit.textContent = t.action_edit; edit.addEventListener('click', () => openAgentModal(bot));
      const chatBtn = document.createElement('button');
      chatBtn.type = 'button'; chatBtn.className = 'btn btn-primary btn-sm'; chatBtn.innerHTML = `<i class="fas fa-comments"></i> ${t.agent_customize_chat}`;
      chatBtn.addEventListener('click', () => window.openChatPageModal(bot));
      actions.append(select, edit, chatBtn);
      if (foreign) card.append(title, foreign, meta, description, actions);
      else card.append(title, meta, description, actions);
      list.appendChild(card);
    });
    if (workspaceBots.length === 0) {
      const empty = document.createElement('div'); empty.className = 'glass-card'; empty.textContent = t.agents_empty_create_first; list.appendChild(empty);
    }
  }

  async function loadAgents() {
    await loadBots();
    renderAgents();
    if (window.__zainbotRenderSettingsSummary) setTimeout(window.__zainbotRenderSettingsSummary, 60);
  }

  var FREE_MAX_TOOLS = 3;
  function enforceToolAndSkillTierLimits() {
    var isFree = !currentUser?.subscriptionTier || currentUser.subscriptionTier === 'free';
    var skillCheckboxes = Array.from(document.querySelectorAll('input[name="agentSkill"]'));
    // Skills are unlimited on all plans: always enable.
    skillCheckboxes.forEach(function (chk) {
      chk.disabled = false;
      if (chk.parentElement) {
        chk.parentElement.style.opacity = '1';
        chk.parentElement.style.cursor = 'pointer';
        chk.parentElement.title = '';
      }
    });
    if (!isFree) {
      ['agentToolBooking', 'agentToolOrders', 'agentToolWhatsapp', 'agentToolTelegram', 'agentToolSalesRecovery', 'agentToolDailyDigest', 'agentToolSalesUpsell'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) {
          el.disabled = false;
          if (el.parentElement) {
            el.parentElement.style.opacity = '1';
            el.parentElement.style.cursor = 'pointer';
            el.parentElement.title = '';
          }
        }
      });
      return;
    }

    // 1. Tool Checkboxes Limit (Max 3 for free, across all agent tools)
    const toolCheckboxes = [
      document.getElementById('agentToolBooking'),
      document.getElementById('agentToolOrders'),
      document.getElementById('agentToolWhatsapp'),
      document.getElementById('agentToolTelegram'),
      document.getElementById('agentToolSalesRecovery'),
      document.getElementById('agentToolDailyDigest'),
      document.getElementById('agentToolSalesUpsell')
    ].filter(Boolean);

    const checkedTools = toolCheckboxes.filter(chk => chk.checked);
    const toolsMaxReached = checkedTools.length >= FREE_MAX_TOOLS;

    toolCheckboxes.forEach(chk => {
      if (!chk.checked) {
        chk.disabled = toolsMaxReached;
        if (chk.parentElement) {
          chk.parentElement.style.opacity = toolsMaxReached ? '0.45' : '1';
          chk.parentElement.style.cursor = toolsMaxReached ? 'not-allowed' : 'pointer';
          chk.parentElement.title = toolsMaxReached ? (translations[currentLanguage] || translations.en).agent_free_tools_limit : '';
        }
      } else {
        chk.disabled = false;
        if (chk.parentElement) {
          chk.parentElement.style.opacity = '1';
          chk.parentElement.style.cursor = 'pointer';
          chk.parentElement.title = '';
        }
      }
    });
  }

  const agentModal = document.getElementById('agentModal');
  // E03a: agentModal runs on the shared focus lifecycle (§7.3), same
  // pattern as E02. The helper owns focus/stack/inert only; `.active`
  // stays the visual switch — removed by onClose and by the explicit
  // fallback in closeAgentDialog. Permissions, tier limits, payloads and
  // the delayed post-save paths (loadAgents/refreshActiveBot/summary
  // timer) are untouched and move no focus, so a late response never
  // refocuses a closed dialog (close on a non-open dialog is a no-op).
  const openAgentDialog = () => {
    if (!agentModal) return;
    agentModal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(agentModal, {
          opener: document.activeElement && document.activeElement.nodeType === 1
            ? document.activeElement
            : undefined,
          background: document.querySelector('.db-wrapper'),
          initialFocus: document.getElementById('agentForm')?.dataset.createStep === 'basics' ? document.getElementById('agentName') : undefined,
          onClose: () => agentModal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };
  const closeAgentDialog = () => {
    if (!agentModal) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(agentModal);
      }
    } catch (err) {
      console.error(err);
    } finally {
      agentModal.classList.remove('active');
    }
  };
  // Create only: review existing controls before enabling the original save.
  // P2-02: the review step shows a read-only summary of what will be saved.
  // It only reads the form; the payload, the schema and the defaults are the
  // same objects they were before this summary existed.
  // The summary lives inside the form, so opening the modal in any mode must
  // clear it: a stale summary over an edit form would describe another agent.
  function resetAgentReviewSummary() {
    const box = document.getElementById('agentReviewSummary');
    if (!box) return;
    box.hidden = true;
    box.replaceChildren();
  }

  function renderAgentReviewSummary() {
    const form = document.getElementById('agentForm');
    const box = document.getElementById('agentReviewSummary');
    if (!form || !box) return;
    const t = translations[currentLanguage] || translations.en;
    if (form.dataset.createStep !== 'review') {
      resetAgentReviewSummary();
      return;
    }
    const text = (id) => (document.getElementById(id)?.value || '').trim();
    const isOn = (id) => document.getElementById(id)?.checked === true;
    const labelOf = (id) => {
      const el = document.getElementById(id);
      const span = el?.parentElement?.querySelector('span');
      return span ? span.textContent.trim() : id;
    };
    const optionText = (id) => {
      const el = document.getElementById(id);
      return el && el.selectedIndex >= 0 ? String(el.options[el.selectedIndex].textContent || '').trim() : '';
    };
    const rows = [];
    const push = (label, value) => { rows.push([label, String(value == null ? '' : value)]); };
    push(t.agent_name, text('agentName') || '—');
    push(t.agent_role, optionText('agentType') || '—');
    push(t.agent_description, text('agentDescription') || '—');
    push(t.agent_welcome_message, text('agentWelcomeMessage') || '—');
    push(t.agent_instructions, text('agentInstructions') || '—');
    push(t.agent_objectives, text('agentObjectives') || '—');
    push(t.agent_handoff_keywords, text('agentHandoffKeywords') || '—');
    push(t.agent_reply_mode_label, optionText('agentReplyMode') || '—');
    push(t.agent_auto_reply, isOn('agentAutoReplyEnabled') ? t.agent_review_on : t.agent_review_off);
    const tools = ['agentToolBooking', 'agentToolOrders', 'agentToolWhatsapp', 'agentToolWhatsappReactions', 'agentToolTelegram', 'agentToolSalesRecovery', 'agentToolDailyDigest', 'agentToolSalesUpsell'];
    const onTools = tools.filter(isOn);
    push(t.agent_tools_section_title, onTools.length ? onTools.map(labelOf).join(' · ') : t.agent_review_off);
    // The values a merchant picked for an enabled tool change what the agent
    // does, so the review shows them read-only; a disabled tool adds nothing.
    if (isOn('agentToolBooking')) {
      push(t.agent_booking_hours_label, text('agentBookingWorkingHours') || '—');
      push(t.agent_booking_service_label, text('agentBookingDefaultService') || '—');
    }
    if (isOn('agentToolSalesRecovery')) {
      push(t.agent_recovery_delay_label, optionText('agentSalesRecoveryDelay') || '—');
      push(t.agent_recovery_msg_label, text('agentSalesRecoveryMsg') || '—');
    }
    if (isOn('agentToolDailyDigest')) {
      push(t.agent_digest_channel_label, optionText('agentDailyDigestChannel') || '—');
      push(t.agent_digest_time_label, text('agentDailyDigestTime') || '—');
    }
    if (isOn('agentToolSalesUpsell')) {
      push(t.agent_sales_tone_label, optionText('agentSalesTone') || '—');
      push(t.agent_max_discount_label, optionText('agentMaxDiscount') || '—');
    }
    const skills = Array.from(document.querySelectorAll('input[name="agentSkill"]'));
    const onSkills = skills.filter((el) => el.checked);
    push(t.agent_skills_section_title, onSkills.length ? onSkills.map((el) => (el.parentElement?.textContent || '').trim()).join(' · ') : t.agent_review_off);

    // The summary is rebuilt on every keystroke, so its own state has to
    // survive the rebuild: an open "show every setting" list stays open, and a
    // merchant whose focus was inside the summary keeps it there.
    const previousDetails = typeof box.querySelector === 'function' ? box.querySelector('.agent-review-details') : null;
    const detailsWasOpen = Boolean(previousDetails && previousDetails.open);
    const focusWasInside = Boolean(document.activeElement && box.contains && box.contains(document.activeElement));
    const title = document.createElement('h4');
    title.textContent = t.agent_review_summary_title;
    const list = document.createElement('dl');
    list.className = 'agent-review-list';
    // A value with no Arabic letter is laid out left-to-right, so "09:00 - 22:00"
    // never renders as "22:00 - 09:00" on the Arabic page.
    const directionFor = (value) => (/[\u0600-\u06FF]/.test(value) ? null : 'ltr');
    for (const [label, value] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      const dir = directionFor(value);
      if (dir) dd.dir = dir;
      list.appendChild(dt);
      list.appendChild(dd);
    }
    const details = document.createElement('details');
    details.className = 'agent-review-details';
    const summary = document.createElement('summary');
    summary.textContent = t.agent_review_details;
    const all = document.createElement('dl');
    all.className = 'agent-review-list';
    const toolRows = tools.map((id) => [labelOf(id), isOn(id) ? t.agent_review_on : t.agent_review_off]);
    const skillRows = skills.map((el) => [(el.parentElement?.textContent || '').trim(), el.checked ? t.agent_review_on : t.agent_review_off]);
    for (const [label, value] of toolRows.concat(skillRows)) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      const dir = directionFor(value);
      if (dir) dd.dir = dir;
      all.appendChild(dt);
      all.appendChild(dd);
    }
    details.open = detailsWasOpen;
    details.appendChild(summary);
    details.appendChild(all);
    box.replaceChildren(title, list, details);
    box.hidden = false;
    if (focusWasInside && typeof summary.focus === 'function') summary.focus();
  }

  function setAgentCreateStep(step, moveFocus = false) {
    const form = document.getElementById('agentForm');
    const basics = document.getElementById('agentCreateBasicsIntro');
    const review = document.getElementById('agentCreateReviewIntro');
    const advanced = document.getElementById('agentCreateAdvanced');
    const next = document.getElementById('agentCreateNext');
    const back = document.getElementById('agentCreateBack');
    const save = form?.querySelector('[type="submit"]');
    // Older cached markup has no wizard; preserve its original form.
    if (!form || !basics || !review || !advanced || !next || !back || !save) return;
    if (step === 'edit') delete form.dataset.createStep;
    else form.dataset.createStep = step;
    basics.hidden = step !== 'basics';
    review.hidden = step !== 'review';
    advanced.hidden = step === 'basics';
    next.hidden = step !== 'basics';
    back.hidden = step !== 'review';
    save.hidden = step === 'basics';
    if (moveFocus) {
      const target = step === 'review' ? review : document.getElementById('agentName');
      target?.focus();
    }
  }

  function advanceAgentCreate() {
    const form = document.getElementById('agentForm');
    const name = document.getElementById('agentName');
    if (form?.dataset.createStep !== 'basics' || !name || !name.reportValidity()) return;
    setAgentCreateStep('review', true);
  }

  // The default booking service belongs to the dashboard language, not to the
  // markup: an English merchant must never find Arabic text pre-filled in the
  // form. Arabic merchants keep exactly the value they had before.
  const BOOKING_DEFAULT_SERVICE_BY_LANGUAGE = {
    ar: 'استشارة / موعد',
    en: 'Consultation / Appointment'
  };
  const defaultBookingService = (lang) => BOOKING_DEFAULT_SERVICE_BY_LANGUAGE[lang] || BOOKING_DEFAULT_SERVICE_BY_LANGUAGE.en;

  function openAgentModal(bot = null) {
    const form = document.getElementById('agentForm');
    if (!agentModal || !form) return;
    form.reset();
    resetAgentReviewSummary();
    // A new agent starts with the groups collapsed; editing keeps every group
    // open so the current settings are visible. Back/Review never reopens the
    // modal, so the merchant's own open/closed choices survive that round trip.
    document.querySelectorAll('#agentCreateAdvanced .agent-adv-group').forEach((group) => { group.open = Boolean(bot); });
    const bookingServiceField = document.getElementById('agentBookingDefaultService');
    if (bookingServiceField) bookingServiceField.placeholder = defaultBookingService(currentLanguage);
    document.getElementById('agentId').value = bot?._id || '';
    document.getElementById('agentModalTitle').textContent = bot ? (translations[currentLanguage] || translations.en).agent_modal_edit : (translations[currentLanguage] || translations.en).agent_modal_create;
    
    const isFree = !currentUser?.subscriptionTier || currentUser.subscriptionTier === 'free';

    if (bot) {
      document.getElementById('agentName').value = bot.name || '';
      document.getElementById('agentType').value = bot.agentType || 'customer_support';
      document.getElementById('agentDescription').value = bot.description || '';
      document.getElementById('agentWelcomeMessage').value = bot.welcomeMessage || '';
      document.getElementById('agentInstructions').value = bot.customInstructions || '';
      document.getElementById('agentObjectives').value = Array.isArray(bot.objectives) ? bot.objectives.join('\n') : '';
      document.getElementById('agentHandoffKeywords').value = Array.isArray(bot.handoffKeywords) ? bot.handoffKeywords.join(', ') : '';
      const resolvedReplyMode = bot.replyMode || (bot.autoReplyEnabled === false ? 'manual' : 'auto');
      const replyModeEl = document.getElementById('agentReplyMode');
      if (replyModeEl) replyModeEl.value = resolvedReplyMode;
      document.getElementById('agentAutoReplyEnabled').checked = resolvedReplyMode !== 'manual' && bot.autoReplyEnabled !== false;

      // Tools population
      const tools = bot.agentTools || {};
      const hasExplicitTools = Boolean(tools.bookingTool || tools.orderTrackingTool || tools.whatsappNotificationTool || tools.telegramNotificationTool || tools.salesRecoveryTool || tools.dailyDigestTool || tools.salesUpsellTool || tools.messageClassificationTool);

      const toolBooking = document.getElementById('agentToolBooking');
      const toolOrders = document.getElementById('agentToolOrders');
      const toolWa = document.getElementById('agentToolWhatsapp');
      const toolWaReactions = document.getElementById('agentToolWhatsappReactions');
      const toolTg = document.getElementById('agentToolTelegram');

      if (hasExplicitTools) {
        if (toolBooking) toolBooking.checked = Boolean(tools.bookingTool?.enabled);
        if (toolOrders) toolOrders.checked = Boolean(tools.orderTrackingTool?.enabled);
        if (toolWa) toolWa.checked = Boolean(tools.whatsappNotificationTool?.enabled);
        if (toolTg) toolTg.checked = Boolean(tools.telegramNotificationTool?.enabled);
      } else {
        // Legacy bot without tools configured
        if (toolBooking) toolBooking.checked = true;
        if (toolOrders) toolOrders.checked = true;
        if (toolWa) toolWa.checked = !isFree;
        if (toolTg) toolTg.checked = !isFree;
      }
      if (toolWaReactions) toolWaReactions.checked = tools.whatsappReactionsTool?.enabled === true;

      const bookingHours = document.getElementById('agentBookingWorkingHours');
      if (bookingHours) bookingHours.value = tools.bookingTool?.workingHours || '09:00 - 22:00';
      const bookingService = document.getElementById('agentBookingDefaultService');
      if (bookingService) bookingService.value = tools.bookingTool?.defaultService || defaultBookingService(currentLanguage);

      // Sales & Marketing tools population
      const toolRecovery = document.getElementById('agentToolSalesRecovery');
      if (toolRecovery) toolRecovery.checked = tools.salesRecoveryTool ? tools.salesRecoveryTool.enabled !== false : true;
      const delayEl = document.getElementById('agentSalesRecoveryDelay');
      if (delayEl) delayEl.value = String(tools.salesRecoveryTool?.delayHours || 2);
      const msgEl = document.getElementById('agentSalesRecoveryMsg');
      if (msgEl) msgEl.value = tools.salesRecoveryTool?.customMessage || '';

      const toolDigest = document.getElementById('agentToolDailyDigest');
      if (toolDigest) toolDigest.checked = tools.dailyDigestTool ? tools.dailyDigestTool.enabled !== false : true;
      const channelEl = document.getElementById('agentDailyDigestChannel');
      if (channelEl) channelEl.value = tools.dailyDigestTool?.preferredChannel || 'all';
      const timeEl = document.getElementById('agentDailyDigestTime');
      if (timeEl) timeEl.value = tools.dailyDigestTool?.digestTime || '21:00';

      const toolUpsell = document.getElementById('agentToolSalesUpsell');
      if (toolUpsell) toolUpsell.checked = tools.salesUpsellTool ? tools.salesUpsellTool.enabled !== false : true;
      const toneEl = document.getElementById('agentSalesTone');
      if (toneEl) toneEl.value = tools.salesUpsellTool?.salesTone || 'consultative';
      const discountEl = document.getElementById('agentMaxDiscount');
      if (discountEl) discountEl.value = String(tools.salesUpsellTool?.maxDiscountPercent || 0);

      // Skills checkboxes population (all skills available on every plan)
      const rawSkills = Array.isArray(bot.agentSkills) && bot.agentSkills.length > 0
        ? bot.agentSkills.map(s => typeof s === 'string' ? s : s?.skillKey).filter(Boolean)
        : ['sales_consultant', 'appointment_scheduler', 'order_manager', 'support_specialist', 'winback_agent'];

      const allowedSkills = rawSkills;
      document.querySelectorAll('input[name="agentSkill"]').forEach(chk => {
        chk.checked = allowedSkills.includes(chk.value);
      });
    } else {
      // Default for new agent: free gets 3 tools (booking + orders + recovery), all skills
      const toolBooking = document.getElementById('agentToolBooking');
      if (toolBooking) toolBooking.checked = true;
      const toolOrders = document.getElementById('agentToolOrders');
      if (toolOrders) toolOrders.checked = true;
      const toolWa = document.getElementById('agentToolWhatsapp');
      if (toolWa) toolWa.checked = !isFree;
      const toolWaReactions = document.getElementById('agentToolWhatsappReactions');
      if (toolWaReactions) toolWaReactions.checked = false;
      const toolTg = document.getElementById('agentToolTelegram');
      if (toolTg) toolTg.checked = !isFree;

      const toolRecovery = document.getElementById('agentToolSalesRecovery');
      if (toolRecovery) toolRecovery.checked = true;
      const delayEl = document.getElementById('agentSalesRecoveryDelay');
      if (delayEl) delayEl.value = '2';
      const msgEl = document.getElementById('agentSalesRecoveryMsg');
      if (msgEl) msgEl.value = '';

      const toolDigest = document.getElementById('agentToolDailyDigest');
      if (toolDigest) toolDigest.checked = !isFree;
      const channelEl = document.getElementById('agentDailyDigestChannel');
      if (channelEl) channelEl.value = 'all';
      const timeEl = document.getElementById('agentDailyDigestTime');
      if (timeEl) timeEl.value = '21:00';

      const toolUpsell = document.getElementById('agentToolSalesUpsell');
      if (toolUpsell) toolUpsell.checked = !isFree;
      const toneEl = document.getElementById('agentSalesTone');
      if (toneEl) toneEl.value = 'consultative';
      const discountEl = document.getElementById('agentMaxDiscount');
      if (discountEl) discountEl.value = '0';

      const bookingServiceEl = document.getElementById('agentBookingDefaultService');
      if (bookingServiceEl) bookingServiceEl.value = defaultBookingService(currentLanguage);

      document.querySelectorAll('input[name="agentSkill"]').forEach((chk) => {
        chk.checked = true;
      });
      const replyModeEl = document.getElementById('agentReplyMode');
      if (replyModeEl) replyModeEl.value = 'auto';
    }

    enforceToolAndSkillTierLimits();
    setAgentCreateStep(bot ? 'edit' : 'basics');
    openAgentDialog();
  }

  // Bind change listeners to lock/unlock on user click
  ['agentToolBooking', 'agentToolOrders', 'agentToolWhatsapp', 'agentToolTelegram', 'agentToolSalesRecovery', 'agentToolDailyDigest', 'agentToolSalesUpsell'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', enforceToolAndSkillTierLimits);
  });
  document.querySelectorAll('input[name="agentSkill"]').forEach(chk => {
    chk.addEventListener('change', enforceToolAndSkillTierLimits);
  });

  document.getElementById('agentReplyMode')?.addEventListener('change', (e) => {
    const mode = e.target.value;
    const autoChk = document.getElementById('agentAutoReplyEnabled');
    if (autoChk) autoChk.checked = mode !== 'manual';
  });
  document.getElementById('agentAutoReplyEnabled')?.addEventListener('change', (e) => {
    const replyModeEl = document.getElementById('agentReplyMode');
    if (!replyModeEl) return;
    if (!e.target.checked) {
      replyModeEl.value = 'manual';
    } else if (replyModeEl.value === 'manual') {
      replyModeEl.value = 'auto';
    }
  });

  document.getElementById('createAgentBtn')?.addEventListener('click', () => openAgentModal());
  document.querySelectorAll('.agent-modal-close').forEach((button) => button.addEventListener('click', () => closeAgentDialog()));
  document.getElementById('agentCreateNext')?.addEventListener('click', advanceAgentCreate);
  // Registered after advanceAgentCreate so the summary is rebuilt once the
  // form has actually entered the review step.
  document.getElementById('agentCreateNext')?.addEventListener('click', renderAgentReviewSummary);
  // Editing a field while the review step is open must update the summary at
  // once; renderAgentReviewSummary() does nothing outside the review step.
  document.getElementById('agentForm')?.addEventListener('input', renderAgentReviewSummary);
  // change covers selects and checkboxes, and it bubbles after the reply-mode /
  // auto-reply sync has already run, so the summary reads the synced values.
  document.getElementById('agentForm')?.addEventListener('change', renderAgentReviewSummary);
  // One listener for the whole form: a field that fails validation inside a
  // collapsed group opens that group and takes focus, so no error is hidden.
  document.getElementById('agentForm')?.addEventListener('invalid', (event) => {
    const group = event.target && event.target.closest ? event.target.closest('.agent-adv-group') : null;
    if (group && !group.open) group.open = true;
    if (event.target && typeof event.target.focus === 'function') event.target.focus();
  }, true);
  document.getElementById('agentCreateBack')?.addEventListener('click', () => {
    const form = document.getElementById('agentForm');
    if (form?.dataset.createStep === 'review' && !form.querySelector('[type="submit"]')?.disabled) setAgentCreateStep('basics', true);
  });
  document.getElementById('agentForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (document.getElementById('agentForm')?.dataset.createStep === 'basics') return;
    const id = document.getElementById('agentId').value;
    const splitValues = (value, separator) => value.split(separator).map((item) => item.trim()).filter(Boolean);

    const selectedSkills = Array.from(document.querySelectorAll('input[name="agentSkill"]:checked')).map(el => el.value);
    const agentTools = {
      bookingTool: {
        enabled: document.getElementById('agentToolBooking')?.checked === true,
        workingHours: document.getElementById('agentBookingWorkingHours')?.value.trim() || '09:00 - 22:00',
        defaultService: document.getElementById('agentBookingDefaultService')?.value.trim() || defaultBookingService(currentLanguage),
      },
      orderTrackingTool: {
        enabled: document.getElementById('agentToolOrders')?.checked === true,
      },
      whatsappNotificationTool: {
        enabled: document.getElementById('agentToolWhatsapp')?.checked === true,
      },
      whatsappReactionsTool: {
        enabled: document.getElementById('agentToolWhatsappReactions')?.checked === true,
      },
      telegramNotificationTool: {
        enabled: document.getElementById('agentToolTelegram')?.checked === true,
      },
      salesRecoveryTool: {
        enabled: document.getElementById('agentToolSalesRecovery')?.checked === true,
        delayHours: parseInt(document.getElementById('agentSalesRecoveryDelay')?.value) || 2,
        customMessage: document.getElementById('agentSalesRecoveryMsg')?.value?.trim() || '',
      },
      dailyDigestTool: {
        enabled: document.getElementById('agentToolDailyDigest')?.checked === true,
        preferredChannel: document.getElementById('agentDailyDigestChannel')?.value || 'all',
        digestTime: document.getElementById('agentDailyDigestTime')?.value || '21:00',
      },
      salesUpsellTool: {
        enabled: document.getElementById('agentToolSalesUpsell')?.checked === true,
        salesTone: document.getElementById('agentSalesTone')?.value || 'consultative',
        maxDiscountPercent: parseInt(document.getElementById('agentMaxDiscount')?.value) || 0,
      },
      messageClassificationTool: {
        enabled: true,
        autoTag: true,
      }
    };

    const payload = {
      name: document.getElementById('agentName').value.trim(),
      agentType: document.getElementById('agentType').value,
      description: document.getElementById('agentDescription').value.trim(),
      welcomeMessage: document.getElementById('agentWelcomeMessage').value.trim(),
      customInstructions: document.getElementById('agentInstructions').value.trim(),
      objectives: splitValues(document.getElementById('agentObjectives').value, '\n'),
      handoffKeywords: splitValues(document.getElementById('agentHandoffKeywords').value, ','),
      replyMode: document.getElementById('agentReplyMode')?.value || (document.getElementById('agentAutoReplyEnabled').checked ? 'auto' : 'manual'),
      autoReplyEnabled: document.getElementById('agentAutoReplyEnabled').checked,
      agentTools,
      agentSkills: selectedSkills,
    };
    // D09: single-flight agent save (no duplicate agents on double submit);
    // the dialog stays open with the draft on every failure path.
    const agentCore = window.ZainBotRequest;
    const agentRun = agentCore && typeof agentCore.runExclusive === 'function'
      ? (k, op) => agentCore.runExclusive(k, op)
      : (k, op) => op();
    const agentFeedback = window.ZainBotFeedback;
    const agentFormEl = document.getElementById('agentForm');
    const agentSubmitBtn = agentFormEl ? agentFormEl.querySelector('[type="submit"]') : null;
    const agentGuarded = agentFeedback && typeof agentFeedback.withPending === 'function' && agentSubmitBtn
      ? () => agentFeedback.withPending(id ? `agent-save:${id}` : 'agent-save:new', [agentSubmitBtn], () => saveAgent(payload, id))
      : () => saveAgent(payload, id);
    try {
      await agentRun(id ? `agent-save:${id}` : 'agent-save:new', agentGuarded);
    } catch (err) {
      console.error(err);
      alert((translations[currentLanguage] || translations.en).agent_save_failed);
    }

    async function saveAgent(body, id) {
      const errBox = (() => {
        let el = document.getElementById('agentFormError');
        if (!el && agentFormEl) {
          el = document.createElement('div');
          el.id = 'agentFormError';
          el.setAttribute('role', 'alert');
          el.style.cssText = 'margin:10px 0;padding:10px 12px;border-radius:8px;background:rgba(239,68,68,.15);border:1px solid #ef4444;color:#fca5a5;font-size:.9rem;display:none';
          agentFormEl.insertBefore(el, agentFormEl.firstChild);
        }
        return el;
      })();
      if (errBox) errBox.style.display = 'none';
      const result = await apiFetch(id ? `/api/bots/${id}` : '/api/bots', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      if (!result || result.error || result.message && !result._id && !result.success) {
        const msg = result?.message || (translations[currentLanguage] || translations.en).agent_save_failed;
        if (errBox) { errBox.textContent = msg; errBox.style.display = 'block'; errBox.scrollIntoView?.({ block: 'nearest' }); }
        return alert(msg);
      }
      closeAgentDialog();
      await loadAgents();
      if (!id && result._id) refreshActiveBot(result);
      if (window.__zainbotRenderSettingsSummary) setTimeout(window.__zainbotRenderSettingsSummary, 150);
    }
  });

  // Wire AI Sales Automation Center trigger buttons
  const triggerRecoveryBtn = document.getElementById('triggerRecoveryBtn');
  if (triggerRecoveryBtn) {
    triggerRecoveryBtn.addEventListener('click', async () => {
      if (!currentBot) return;
      const t = translations[currentLanguage] || translations.en;
      const feedbackBox = document.getElementById('automationFeedbackBox');
      triggerRecoveryBtn.disabled = true;
      triggerRecoveryBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + t.automation_checking;
      try {
        const res = await apiFetch(`/api/bots/${currentBot._id}/trigger-automation`, {
          method: 'POST',
          body: JSON.stringify({ action: 'sales_recovery' })
        });
        if (feedbackBox) {
          feedbackBox.style.display = 'block';
          feedbackBox.style.background = 'rgba(16, 185, 129, 0.15)';
          feedbackBox.style.border = '1px solid var(--green)';
          feedbackBox.style.color = 'var(--green)';
          feedbackBox.textContent = res?.message || t.automation_checked_ok;
        }
      } catch (err) {
        if (feedbackBox) {
          feedbackBox.style.display = 'block';
          feedbackBox.style.background = 'rgba(239, 68, 68, 0.15)';
          feedbackBox.style.border = '1px solid var(--red)';
          feedbackBox.style.color = 'var(--red)';
          feedbackBox.textContent = t.automation_check_failed;
        }
      } finally {
        triggerRecoveryBtn.disabled = false;
        triggerRecoveryBtn.innerHTML = '<i class="fas fa-rotate"></i> ' + (translations[currentLanguage]?.btn_trigger_recovery || 'Recover Lost Leads Now');
      }
    });
  }

  const triggerDigestBtn = document.getElementById('triggerDigestBtn');
  if (triggerDigestBtn) {
    triggerDigestBtn.addEventListener('click', async () => {
      if (!currentBot) return;
      const t = translations[currentLanguage] || translations.en;
      const feedbackBox = document.getElementById('automationFeedbackBox');
      triggerDigestBtn.disabled = true;
      triggerDigestBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + t.automation_sending;
      try {
        const res = await apiFetch(`/api/bots/${currentBot._id}/trigger-automation`, {
          method: 'POST',
          body: JSON.stringify({ action: 'daily_digest' })
        });
        if (feedbackBox) {
          feedbackBox.style.display = 'block';
          feedbackBox.style.background = 'rgba(6, 182, 212, 0.15)';
          feedbackBox.style.border = '1px solid var(--cyan)';
          feedbackBox.style.color = 'var(--cyan)';
          feedbackBox.textContent = res?.message || t.automation_digest_sent;
        }
      } catch (err) {
        if (feedbackBox) {
          feedbackBox.style.display = 'block';
          feedbackBox.style.background = 'rgba(239, 68, 68, 0.15)';
          feedbackBox.style.border = '1px solid var(--red)';
          feedbackBox.style.color = 'var(--red)';
          feedbackBox.textContent = t.automation_digest_failed;
        }
      } finally {
        triggerDigestBtn.disabled = false;
        triggerDigestBtn.innerHTML = '<i class="fas fa-paper-plane"></i> ' + (translations[currentLanguage]?.btn_trigger_digest || 'Send Sales Digest Now');
      }
    });
  }

  function adminAction(label, action, style = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary btn-sm';
    button.style.cssText = `padding:4px 8px; font-size:11px;${style}`;
    button.textContent = label;
    button.addEventListener('click', action);
    return button;
  }

  // The admin search box had no listener: typing changed nothing until the
  // next unrelated load. Debounced here, and each keystroke supersedes the
  // previous request through the gate above.
  const adminUserSearchInput = document.getElementById('adminUserSearch');
  if (adminUserSearchInput) {
    const core = window.ZainBotRequest;
    const runAdminSearch = (core && typeof core.debounce === 'function')
      ? core.debounce(() => { loadAdminUsers(1); }, 300)
      : () => { loadAdminUsers(1); };
    adminUserSearchInput.addEventListener('input', runAdminSearch);
  }

  function renderAdminPagination() {
    const info = document.getElementById('adminUsersPaginationInfo');
    const previous = document.getElementById('adminUsersPrevBtn');
    const next = document.getElementById('adminUsersNextBtn');
    const t = translations[currentLanguage] || translations.en;
    if (info) info.textContent = `${adminUsersPageState.total} ${t.admin_pagination_unit} ${adminUsersPageState.page} / ${adminUsersPageState.pages}`;
    if (previous) previous.disabled = adminUsersPageState.page <= 1;
    if (next) next.disabled = adminUsersPageState.page >= adminUsersPageState.pages;
  }

  async function loadAdminUsers(page = adminUsersPageState.page) {
    const signal = adminUsersGate ? adminUsersGate.begin() : undefined;
    const superseded = () => Boolean(signal && signal.aborted);
    try {
      const params = new URLSearchParams({ paginate: 'true', populate: 'bots', page: String(page), limit: '25' });
      const search = document.getElementById('adminUserSearch')?.value.trim();
      const role = document.getElementById('adminUserRoleFilter')?.value;
      const status = document.getElementById('adminUserStatusFilter')?.value;
      const tier = document.getElementById('adminUserTierFilter')?.value;
      if (search) params.set('q', search);
      if (role) params.set('role', role);
      if (status) params.set('status', status);
      if (tier) params.set('tier', tier);
      const res = await dashboardRequest(`/api/users?${params.toString()}`, signal ? { signal } : undefined);
      if (superseded()) return;
      adminUsersList = Array.isArray(res?.data) ? res.data : [];
      Object.assign(adminUsersPageState, res?.pagination || { page: 1, pages: 1, total: adminUsersList.length, limit: 25 });
      renderAdminUsers();
    } catch (error) {
      // A cancelled search is not a failure: a newer keystroke replaced it.
      if (superseded()) return;
      console.error('admin_users_load_failed', error);
      alert((translations[currentLanguage] || translations.en).admin_load_failed);
    } finally {
      if (adminUsersGate) adminUsersGate.clear(signal);
    }
  }

  function renderAdminUsers() {
    const tbody = document.getElementById('adminUsersTableBody');
    if (!tbody) return;
    tbody.replaceChildren();
    const t = translations[currentLanguage] || translations.en;
    if (adminUsersList.length === 0) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 7;
      cell.style.cssText = 'padding:24px; text-align:center; color:var(--text-muted);';
      cell.textContent = t.admin_empty_match;
      row.appendChild(cell);
      tbody.appendChild(row);
      renderAdminPagination();
      return;
    }
    adminUsersList.forEach((user) => {
      const row = document.createElement('tr');
      row.style.borderBottom = '1px solid var(--glass-border)';
      adminCell(row, user.username, 'font-weight:600;');
      adminCell(row, user.email, 'font-size:12px; color:var(--cyan);');
      adminCell(row, user.role === 'superadmin' ? t.admin_role_superadmin_word : t.admin_role_user_word);
      adminCell(row, user.subscriptionTier || 'free', 'font-size:12px;');
      adminCell(row, user.status === 'suspended' ? t.admin_suspended : (user.status === 'deleted' ? t.admin_status_deleted : t.admin_active));
      adminCell(row, `${Array.isArray(user.bots) ? user.bots.length : 0} ${t.admin_bots_unit}`, 'font-size:12px;');
      const actions = document.createElement('td');
      actions.style.cssText = 'padding:12px; text-align:center; display:flex; justify-content:center; gap:5px; flex-wrap:wrap;';
      actions.appendChild(adminAction(t.admin_action_edit, () => openAdminUserModal(user._id)));
      actions.appendChild(adminAction(t.admin_action_agents, () => openUserBotsModal(user._id)));
      if (user.status !== 'deleted' && String(user._id) !== String(currentUser?._id)) {
        actions.appendChild(adminAction(t.admin_action_temp_access, () => openImpersonationModal(user._id), 'border-color:var(--orange); color:var(--orange);'));
      }
      if (user.status !== 'deleted' && user.role !== 'superadmin') {
        actions.appendChild(adminAction(user.status === 'suspended' ? t.admin_action_activate : t.admin_action_suspend, () => updateAdminUserStatus(user._id, user.status === 'suspended' ? 'active' : 'suspended')));
        actions.appendChild(adminAction(t.admin_action_archive, () => archiveAdminUser(user._id), 'border-color:var(--red); color:var(--red);'));
      }
      row.appendChild(actions);
      tbody.appendChild(row);
    });
    renderAdminPagination();
  }

  async function updateAdminUserStatus(userId, status) {
    const t = translations[currentLanguage] || translations.en;
    if (!confirm(t.admin_status_change_confirm.replace('{status}', status === 'active' ? t.admin_active : t.admin_suspended))) return;
    // D09: one lock per account row — double confirm clicks attach instead
    // of sending duplicate status mutations. Permissions untouched.
    try {
      await withEntityLock(`admin-user:${userId}`, userId, async () => {
        const result = await dashboardRequest(`/api/users/${userId}`, { method: 'PUT', body: JSON.stringify({ status }) }, { operation: 'mutation' });
        if (!result?.data) {
          alert(result?.message || t.admin_update_failed);
          return;
        }
        loadAdminUsers();
      });
    } catch (err) {
      console.error(err);
      alert(t.admin_update_failed);
    }
  }

  async function archiveAdminUser(userId) {
    const t = translations[currentLanguage] || translations.en;
    if (!confirm(t.admin_archive_confirm)) return;
    try {
      await withEntityLock(`admin-user:${userId}`, userId, async () => {
        const result = await dashboardRequest(`/api/users/${userId}`, { method: 'DELETE' }, { operation: 'mutation' });
        if (!result?.data) {
          alert(result?.message || t.admin_archive_failed);
          return;
        }
        loadAdminUsers();
      });
    } catch (err) {
      console.error(err);
      alert(t.admin_archive_failed);
    }
  }

  // Remote agent (bot) administration for a specific account
  async function openUserBotsModal(userId) {
    // E03c prerequisite fix (pre-existing defect, proven by vm repro:
    // `modal`/`modalTitle`/`modalBody` had no binding in scope, so every
    // call threw `ReferenceError: modal is not defined` before reaching
    // the guard). They address channelModal — the only dialog owning
    // `channelModalTitle`/`channelModalBody` — so bind them explicitly.
    const modal = document.getElementById('channelModal');
    const modalTitle = document.getElementById('channelModalTitle');
    const modalBody = document.getElementById('channelModalBody');
    if (!modal || !modalTitle || !modalBody) return;
    const t = translations[currentLanguage] || translations.en;
    const user = adminUsersList.find((entry) => String(entry._id) === String(userId));
    if (!user || !Array.isArray(user.bots)) {
      alert(t.admin_account_bots_missing);
      return;
    }
    modalTitle.innerHTML = `<i class="fas fa-robot" style="color:var(--orange)"></i> ${t.admin_account_bots_title.split('{username}').join(user.username)}`;
    modalBody.innerHTML = `<div id="adminBotsList" style="font-size:13px;">${t.admin_bots_loading}</div>`;
    // E03c: this opener drives channelModal (already on the lifecycle since
    // E02f) — route it through the shared open so focus is trapped and
    // Escape works here too; content is injected synchronously above, so
    // the helper opens on fresh nodes. Missing-user/missing-bots guards
    // and toggle logic untouched.
    openChannelModal();

    const listEl = document.getElementById('adminBotsList');
    const bots = user.bots;

    const renderBots = () => {
      const t = translations[currentLanguage] || translations.en;
      listEl.innerHTML = bots.map((botItem) => {
        const running = botItem.isActive !== false;
        return `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:10px 0; border-bottom:1px solid var(--glass-border);">
          <div style="min-width:0;">
            <div style="font-weight:600; font-size:14px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${botItem.name}</div>
            <div style="font-size:11px; color:${running ? 'var(--green)' : 'var(--red)'};">${running ? t.admin_bot_running : t.admin_bot_stopped}</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-bot-toggle="${botItem._id}"
            style="flex-shrink:0; ${running ? 'border-color:var(--red); color:var(--red);' : 'border-color:var(--green); color:var(--green);'}">
            ${running ? t.admin_bot_stop : t.admin_bot_start}
          </button>
        </div>`;
      }).join('');

      listEl.querySelectorAll('[data-bot-toggle]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const target = bots.find((b) => String(b._id) === btn.getAttribute('data-bot-toggle'));
          if (!target) return;
          btn.disabled = true;
          const res = await apiFetch(`/api/bots/${target._id}`, {
            method: 'PUT',
            body: JSON.stringify({ isActive: target.isActive === false })
          });
          btn.disabled = false;
          if (res && res.success && res.data) {
            target.isActive = res.data.isActive;
            renderBots();
          } else {
            alert(res?.message || (translations[currentLanguage] || translations.en).admin_bot_update_failed);
          }
        });
      });
    };

    if (bots.length === 0) {
      listEl.textContent = (translations[currentLanguage] || translations.en).admin_account_no_bots;
      return;
    }
    renderBots();
  }

  async function openAdminUserModal(userId = '') {
    const form = document.getElementById('adminUserForm');
    if (!adminUserModal || !form) return;
    const t = translations[currentLanguage] || translations.en;
    form.reset();
    document.getElementById('adminUserId').value = userId;
    document.getElementById('adminUserMode').value = userId ? 'edit' : 'create';
    document.getElementById('adminUserModalTitle').textContent = userId ? t.admin_user_modal_edit : t.admin_user_modal_add;
    document.getElementById('adminUserPassword').required = !userId;
    document.getElementById('adminUserConfirmPassword').required = !userId;
    if (userId) {
      const response = await apiFetch(`/api/users/${userId}`);
      const user = response?.data;
      if (!user) return alert(t.admin_account_load_failed);
      document.getElementById('adminUserUsername').value = user.username || '';
      document.getElementById('adminUserEmail').value = user.email || '';
      document.getElementById('adminUserWhatsapp').value = user.whatsapp || '';
      document.getElementById('adminUserRole').value = user.role || 'user';
      document.getElementById('adminUserSubscriptionType').value = user.subscriptionType || 'free';
      document.getElementById('adminUserTier').value = user.subscriptionTier || 'free';
      document.getElementById('adminUserStatus').value = user.status === 'suspended' ? 'suspended' : 'active';
      document.getElementById('adminUserVerified').value = user.isVerified === false ? 'false' : 'true';
      document.getElementById('adminUserDailyUsage').value = user.dailyMessagesUsed || 0;
      document.getElementById('adminUserMonthlyUsage').value = user.monthlyMessagesUsed || 0;
    }
    openAdminUserDialog();
  }

  function openImpersonationModal(userId) {
    const form = document.getElementById('impersonationForm');
    if (!impersonationModal || !form) return;
    form.reset();
    document.getElementById('impersonationSubjectId').value = userId;
    openImpersonationDialog();
  }

  function renderImpersonationBanner() {
    const sessionId = sessionStorage.getItem('zainbot_impersonation_session_id');
    const banner = document.getElementById('impersonationBanner');
    if (!sessionId || !banner) return;
    const t = translations[currentLanguage] || translations.en;
    document.getElementById('impersonationBannerText').textContent = t.admin_impersonation_banner.split('{username}').join(currentUser?.username || t.admin_impersonation_self);
    banner.style.display = 'block';
  }

  document.getElementById('adminAddUserBtn')?.addEventListener('click', () => openAdminUserModal());
  document.querySelectorAll('.admin-user-modal-close').forEach((button) => button.addEventListener('click', () => closeAdminUserDialog()));
  // E03c: impersonationModal runs on the shared focus lifecycle (§7.3),
  // same pattern as E03a/b. The helper owns focus/stack/inert only;
  // `.active` stays the visual switch — removed by onClose and by the
  // explicit fallback in closeImpersonationDialog. The session workflow
  // (start/stop, scoping, subject handling, reload) is byte-identical and
  // moves no focus. Both openers are fully synchronous (no pre-open
  // fetch), so the helper's activeElement-default opener is exact — the
  // E03b pre-fetch-capture lesson does not apply here.
  const openImpersonationDialog = () => {
    if (!impersonationModal) return;
    impersonationModal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(impersonationModal, {
          opener: document.activeElement && document.activeElement.nodeType === 1
            ? document.activeElement
            : undefined,
          background: document.querySelector('.db-wrapper'),
          onClose: () => impersonationModal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };
  const closeImpersonationDialog = () => {
    if (!impersonationModal) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(impersonationModal);
      }
    } catch (err) {
      console.error(err);
    } finally {
      impersonationModal.classList.remove('active');
    }
  };

  document.querySelectorAll('.impersonation-modal-close').forEach((button) => button.addEventListener('click', () => closeImpersonationDialog()));
  document.getElementById('adminUserFilters')?.addEventListener('submit', (event) => { event.preventDefault(); loadAdminUsers(1); });
  document.getElementById('adminUsersPrevBtn')?.addEventListener('click', () => loadAdminUsers(Math.max(1, adminUsersPageState.page - 1)));
  document.getElementById('adminUsersNextBtn')?.addEventListener('click', () => loadAdminUsers(Math.min(adminUsersPageState.pages, adminUsersPageState.page + 1)));
  document.getElementById('adminUserForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = document.getElementById('adminUserId').value;
    const password = document.getElementById('adminUserPassword').value;
    const payload = {
      username: document.getElementById('adminUserUsername').value.trim(), email: document.getElementById('adminUserEmail').value.trim(), whatsapp: document.getElementById('adminUserWhatsapp').value.trim(),
      role: document.getElementById('adminUserRole').value, subscriptionType: document.getElementById('adminUserSubscriptionType').value, subscriptionTier: document.getElementById('adminUserTier').value,
      status: document.getElementById('adminUserStatus').value, isVerified: document.getElementById('adminUserVerified').value === 'true',
      dailyMessagesUsed: Number(document.getElementById('adminUserDailyUsage').value || 0), monthlyMessagesUsed: Number(document.getElementById('adminUserMonthlyUsage').value || 0),
    };
    if (password) { payload.password = password; payload.confirmPassword = document.getElementById('adminUserConfirmPassword').value; }
    const result = await apiFetch(id ? `/api/users/${id}` : '/api/users', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
    if (!result?.data) return alert(result?.message || (translations[currentLanguage] || translations.en).admin_account_save_failed);
    closeAdminUserDialog();
    loadAdminUsers(id ? adminUsersPageState.page : 1);
  });
  document.getElementById('impersonationForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const response = await apiFetch('/api/admin/impersonation/sessions', { method: 'POST', body: JSON.stringify({ subjectUserId: document.getElementById('impersonationSubjectId').value, reason: document.getElementById('impersonationReason').value.trim() }) });
    const data = response?.data;
    if (!data?.token || !data?.session?.id) return alert(response?.message || (translations[currentLanguage] || translations.en).admin_impersonation_start_failed);
    sessionStorage.setItem('zainbot_admin_session', JSON.stringify({ token: localStorage.getItem('token'), tokenExpiry: localStorage.getItem('tokenExpiry'), role: localStorage.getItem('role'), userId: localStorage.getItem('userId'), username: localStorage.getItem('username') }));
    sessionStorage.setItem('zainbot_impersonation_session_id', data.session.id);
    const impersonationSession = {
      token: data.token,
      role: data.subject?.role || 'user',
      userId: data.subject?.id || document.getElementById('impersonationSubjectId').value,
      username: data.subject?.username || ''
    };
    if (window.saveAuthSession) {
      window.saveAuthSession(impersonationSession);
    } else {
      localStorage.setItem('token', impersonationSession.token);
      localStorage.setItem('role', impersonationSession.role);
      localStorage.setItem('userId', impersonationSession.userId);
      localStorage.setItem('username', impersonationSession.username);
    }
    window.location.reload();
  });
  document.getElementById('exitImpersonationBtn')?.addEventListener('click', async () => {
    let admin;
    try { admin = JSON.parse(sessionStorage.getItem('zainbot_admin_session') || '{}'); } catch (_error) { admin = {}; }
    const sessionId = sessionStorage.getItem('zainbot_impersonation_session_id');
    if (!admin.token || !sessionId) return alert((translations[currentLanguage] || translations.en).admin_session_expired);
    const response = await fetch(`/api/admin/impersonation/sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST', headers: { Authorization: `Bearer ${admin.token}` } });
    const result = await response.json();
    if (!response.ok || !result?.success) return alert(result?.message || (translations[currentLanguage] || translations.en).admin_impersonation_end_failed);
    Object.entries(admin).forEach(([key, value]) => value === null || value === undefined ? localStorage.removeItem(key) : localStorage.setItem(key, value));
    sessionStorage.removeItem('zainbot_admin_session');
    sessionStorage.removeItem('zainbot_impersonation_session_id');
    window.location.reload();
  });

  // Subtabs switching (registry-based so new admin tabs plug in cleanly)
  const adminSubtabs = [
    { id: 'adminTabUsersBtn', sectionId: 'adminSectionUsers', onLoad: loadAdminUsers },
    { id: 'adminTabKeysBtn', sectionId: 'adminSectionKeys', onLoad: loadAdminKeys },
    { id: 'adminTabOverviewBtn', sectionId: 'adminSectionOverview', onLoad: loadAdminOverview },
    { id: 'adminTabAuditBtn', sectionId: 'adminSectionAudit', onLoad: () => { loadAdminSessions(); loadAdminAudit(); } },
    { id: 'adminTabNotifyBtn', sectionId: 'adminSectionNotify', onLoad: null },
    { id: 'adminTabSubsBtn', sectionId: 'adminSectionSubs', onLoad: loadAdminSubs },
    { id: 'adminTabLandingDemoBtn', sectionId: 'adminSectionLandingDemo', onLoad: loadAdminLandingDemo },
    { id: 'adminTabPlatformSettingsBtn', sectionId: 'adminSectionPlatformSettings', onLoad: loadAdminPlatformSettings },
  ].map((entry) => ({ ...entry, button: document.getElementById(entry.id), section: document.getElementById(entry.sectionId) }))
    .filter((entry) => entry.button && entry.section);

  function activateAdminSubtab(active) {
    if (active?.sectionId !== 'adminSectionPlatformSettings') {
      stopPlatformWaPolling();
    }
    adminSubtabs.forEach((entry) => {
      const isActive = entry === active;
      entry.button.classList.toggle('active', isActive);
      entry.button.style.background = isActive ? 'var(--orange)' : 'transparent';
      entry.button.style.color = isActive ? '#000' : 'var(--text)';
      entry.button.style.borderColor = isActive ? 'var(--orange)' : 'var(--glass-border)';
      entry.section.style.display = isActive ? 'block' : 'none';
    });
    if (typeof active.onLoad === 'function') active.onLoad();
  }

  adminSubtabs.forEach((entry) => {
    entry.button.addEventListener('click', () => activateAdminSubtab(entry));
  });

  // --- System Overview loader ---
  async function loadAdminOverview() {
    try {
      const res = await apiFetch('/api/admin/system/overview');
      if (!(res && res.success)) return;
      const stats = res.data;
      const set = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
      };
      set('ovUsersTotal', stats.usersTotal ?? 0);
      set('ovUsersActive', stats.usersActive ?? 0);
      set('ovBotsTotal', stats.botsTotal ?? 0);
      set('ovBotsActive', stats.botsActive ?? 0);
      set('ovConversations', stats.conversations ?? 0);
      set('ovMessages', stats.messages ?? 0);
      set('ovChatOrders', stats.chatOrders ?? 0);
      set('ovActiveSessions', stats.activeImpersonations ?? 0);
      set('ovAuditEvents', stats.auditEvents ?? 0);
    } catch (e) {
      console.error(e);
    }

    // Read-only chat-page ownership audit (direct superadmin endpoint).
    const issuesEl = document.getElementById('adminOwnershipIssues');
    if (issuesEl) {
      try {
        const res = await apiFetch('/api/chat-page/admin/ownership-issues');
        const t = translations[currentLanguage] || translations.en;
        if (res && res.success) {
          const lines = [];
          for (const item of res.mismatched || []) {
            lines.push(`<div style="padding:6px 0; border-bottom:1px solid var(--glass-border);"><span style="color:var(--orange); font-weight:600;">${escapeHtml(t.admin_ownership_mismatched)}</span> — ${escapeHtml(item.linkId)} → ${escapeHtml(item.botName || String(item.botId))}</div>`);
          }
          for (const item of res.orphans || []) {
            lines.push(`<div style="padding:6px 0; border-bottom:1px solid var(--glass-border);"><span style="color:var(--red); font-weight:600;">${escapeHtml(t.admin_ownership_orphan)}</span> — ${escapeHtml(item.linkId)} (${escapeHtml(String(item.pageId))})</div>`);
          }
          issuesEl.innerHTML = lines.length > 0 ? lines.join('') : escapeHtml(t.admin_ownership_none);
        } else {
          issuesEl.textContent = '—';
        }
      } catch (issueErr) {
        console.error('admin_ownership_issues_failed', issueErr);
        issuesEl.textContent = '—';
      }
    }
  }

  // --- Impersonation sessions list ---
  let adminSessionsPage = 1;

  async function loadAdminSessions(page = 1) {
    const tbody = document.getElementById('adminSessionsTableBody');
    if (!tbody) return;
    try {
      adminSessionsPage = page;
      const res = await apiFetch(`/api/admin/impersonation/sessions?page=${page}&limit=10`);
      if (!res || !res.success) return;
      const rows = res.data || [];

      if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="padding:20px; text-align:center; color:var(--text-muted);">${(translations[currentLanguage] || translations.en).admin_empty_sessions}</td></tr>`;
        return;
      }

      tbody.innerHTML = rows.map((s) => {
        const statusColors = { active: 'var(--green)', ended: 'var(--text-muted)', revoked: 'var(--red)', expired: 'var(--orange)' };
        const color = statusColors[s.status] || 'var(--text-muted)';
        return `<tr style="border-bottom:1px solid var(--glass-border);">
          <td style="padding:10px;">${s.actor?.username || '—'}</td>
          <td style="padding:10px;">${s.subject?.username || '—'}</td>
          <td style="padding:10px; max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${(s.reason || '').replace(/"/g, '&quot;')}">${s.reason || '—'}</td>
          <td style="padding:10px; color:${color}; font-weight:600;">${s.status}</td>
        <td style="padding:10px;">${s.createdAt ? formatDate(s.createdAt) : '—'}</td>
        <td style="padding:10px;">${s.expiresAt ? formatDate(s.expiresAt) : '—'}</td>
        </tr>`;
      }).join('');
    } catch (e) {
      console.error(e);
    }
  }

  document.getElementById('adminSessionsPrevBtn')?.addEventListener('click', () => {
    if (adminSessionsPage > 1) loadAdminSessions(adminSessionsPage - 1);
  });
  document.getElementById('adminSessionsNextBtn')?.addEventListener('click', () => {
    loadAdminSessions(adminSessionsPage + 1);
  });

  // --- Audit log viewer ---
  let adminAuditPage = 1;

  async function loadAdminAudit(page = 1) {
    const tbody = document.getElementById('adminAuditTableBody');
    if (!tbody) return;
    try {
      adminAuditPage = page;
      const typeFilter = document.getElementById('adminAuditTypeFilter')?.value || '';
      const res = await apiFetch(`/api/admin/system/audit?page=${page}&limit=15&eventType=${encodeURIComponent(typeFilter)}`);
      if (!res || !res.success) return;
      const rows = res.data || [];
      const info = document.getElementById('adminAuditPaginationInfo');
      if (info) info.textContent = `${res.total ?? 0} · ${res.page}/${res.totalPages}`;

      if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="padding:20px; text-align:center; color:var(--text-muted);">${(translations[currentLanguage] || translations.en).admin_empty_events}</td></tr>`;
        return;
      }

      const outcomeColors = { success: 'var(--green)', denied: 'var(--orange)', error: 'var(--red)' };
      tbody.innerHTML = rows.map((ev) => {
        const color = outcomeColors[ev.outcome] || 'var(--text-muted)';
        const actionText = [ev.method, ev.path].filter(Boolean).join(' ') || ev.action || '—';
        return `<tr style="border-bottom:1px solid var(--glass-border);">
          <td style="padding:10px; white-space:nowrap;">${ev.createdAt ? formatDate(ev.createdAt) : '—'}</td>
          <td style="padding:10px;">${ev.eventType}</td>
          <td style="padding:10px;">${ev.actorUsername || '—'} → ${ev.subjectUsername || '—'}</td>
          <td style="padding:10px; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${actionText.replace(/"/g, '&quot;')}">${actionText}</td>
          <td style="padding:10px; color:${color}; font-weight:600;">${ev.outcome}${ev.statusCode ? ` (${ev.statusCode})` : ''}</td>
        </tr>`;
      }).join('');
    } catch (e) {
      console.error(e);
    }
  }

  document.getElementById('adminAuditFilters')?.addEventListener('submit', (e) => {
    e.preventDefault();
    loadAdminAudit(1);
  });
  document.getElementById('adminAuditPrevBtn')?.addEventListener('click', () => {
    if (adminAuditPage > 1) loadAdminAudit(adminAuditPage - 1);
  });
  document.getElementById('adminAuditNextBtn')?.addEventListener('click', () => {
    loadAdminAudit(adminAuditPage + 1);
  });

  // --- Broadcast notifications ---
  const notifyTargetSelect = document.getElementById('notifyTargetSelect');
  notifyTargetSelect?.addEventListener('change', () => {
    const group = document.getElementById('notifyUsernameGroup');
    if (group) group.style.display = notifyTargetSelect.value === 'single' ? 'block' : 'none';
  });

  document.getElementById('adminNotifyForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const resultEl = document.getElementById('notifyResultMsg');
    const t = translations[currentLanguage] || translations.en;
    const showResult = (msg, ok) => {
      if (!resultEl) return;
      resultEl.textContent = msg;
      resultEl.style.color = ok ? 'var(--green)' : 'var(--red)';
    };

    const title = document.getElementById('notifyTitleInput')?.value.trim();
    const message = document.getElementById('notifyBodyInput')?.value.trim();
    if (!title || !message) return;

    try {
      let res;
      if (notifyTargetSelect && notifyTargetSelect.value === 'single') {
        const username = document.getElementById('notifyUsernameInput')?.value.trim().toLowerCase();
        if (!username) return;
        let match = adminUsersList.find((u) => u.username === username);
        if (!match) {
          const lookup = await apiFetch('/api/users');
          const candidates = Array.isArray(lookup) ? lookup : (lookup && lookup.data ? lookup.data : []);
          match = candidates.find((u) => u.username === username);
        }
        if (!match) {
          showResult(t.notify_failed, false);
          return;
        }
        res = await apiFetch('/api/notifications/single', {
          method: 'POST',
          body: JSON.stringify({ userId: match._id, title, message })
        });
      } else {
        res = await apiFetch('/api/notifications/global', {
          method: 'POST',
          body: JSON.stringify({ title, message })
        });
      }

      if (res && (res.message || res.success)) {
        showResult(t.notify_sent_ok, true);
        const form = document.getElementById('adminNotifyForm');
        if (form) form.reset();
        if (document.getElementById('notifyUsernameGroup')) document.getElementById('notifyUsernameGroup').style.display = 'none';
      } else {
        showResult(t.notify_failed, false);
      }
    } catch (err) {
      console.error(err);
      showResult(t.notify_failed, false);
    }
  });

  async function loadAdminKeys() {
    try {
      const res = await apiFetch('/api/admin/keys');
      if (res && res.success) {
        adminKeys = res.data;
        renderAdminKeys();
      }
    } catch (e) {
      console.error(e);
    }
  }

  function renderAdminKeys() {
    const container = document.getElementById('adminKeysListContainer');
    if (!container) return;
    container.innerHTML = '';

    const t = translations[currentLanguage] || translations.en;

    const legacyBanner = document.getElementById('adminKeysLegacyBanner');
    if (legacyBanner) {
      legacyBanner.style.display = adminKeys.some((k) => k.storage === 'legacy_plaintext') ? 'block' : 'none';
    }

    if (adminKeys.length === 0) {
      container.innerHTML = `<div style="padding:24px; text-align:center; color:var(--text-muted);">${t.admin_no_keys}</div>`;
      return;
    }

    adminKeys.forEach((key, idx) => {
      const row = document.createElement('div');
      row.className = 'admin-key-row';
      
      const badgeClass = key.status === 'working' ? 'badge-success' : 'badge-danger';
      const statusText = key.status === 'working' ? t.admin_status_working : t.admin_status_failed;
      const opacity = key.isActive ? '1' : '0.5';
      const isEncrypted = key.storage === 'encrypted';
      const storageBadge = isEncrypted
        ? `<span class="badge badge-success" style="transform:scale(0.8); border:1px solid rgba(16,185,129,.4);"><i class="fas fa-lock"></i> ${t.admin_badge_encrypted}</span>`
        : `<span class="badge" style="transform:scale(0.8); background:rgba(245,158,11,.15); color:var(--orange); border:1px solid rgba(245,158,11,.4);"><i class="fas fa-unlock"></i> ${t.admin_badge_legacy}</span>`;
      const maskedSecret = key.last4 ? ` | <span dir="ltr">••••${key.last4}</span>` : '';

      row.innerHTML = `
        <div class="admin-key-details" style="opacity:${opacity};">
          <span class="admin-key-drag-handle"><i class="fas fa-grip-vertical"></i></span>
          <span style="font-weight:700; font-family:'Space Grotesk'; font-size:14px;">${idx + 1}.</span>
          <div>
            <h4 style="font-size:14px; font-weight:600; display:inline-block; margin-right:8px;">${key.name}</h4>
            <span class="badge ${badgeClass}" style="transform:scale(0.8);">${statusText}</span>
            ${storageBadge}
            <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">
              ${t.admin_lbl_provider}: <strong>${key.provider}</strong> | ${t.admin_lbl_model}: <strong>${key.defaultModel}</strong> | ${t.admin_lbl_priority}: <strong>${key.priority}</strong>${maskedSecret}
            </div>
            ${key.errorMessage ? `<div style="font-size:10px; color:var(--red); margin-top:2px;">Error: ${key.errorMessage}</div>` : ''}
          </div>
        </div>
        <div style="display:flex; gap:10px;">
          <button class="btn btn-secondary btn-sm" onclick="openAdminKeyEditModal('${key._id}')" style="padding:6px 10px;" aria-label="${t.admin_key_edit_title}">
            <i class="fas fa-pen"></i>
          </button>
          <button class="btn btn-secondary btn-sm" onclick="toggleAdminKeyActive('${key._id}', ${!key.isActive})" style="padding:6px 10px;">
            <i class="fas ${key.isActive ? 'fa-eye-slash' : 'fa-eye'}"></i>
          </button>
          <button class="btn btn-secondary btn-sm" onclick="deleteAdminKey('${key._id}')" style="padding:6px 10px; border-color:rgba(239, 68, 68, 0.3); color:var(--red);">
            <i class="fas fa-trash"></i>
          </button>
        </div>
      `;
      container.appendChild(row);
    });
  }

  // Global Keys registration add
  const adminKeyAddForm = document.getElementById('adminKeyAddForm');
  if (adminKeyAddForm) {
    adminKeyAddForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('adminKeyName').value.trim();
      const provider = document.getElementById('adminKeyProvider').value;
      const apiKey = document.getElementById('adminKeySecret').value.trim();
      const defaultModel = document.getElementById('adminKeyModel').value.trim();
      const priority = document.getElementById('adminKeyPriority').value;
      const baseUrl = document.getElementById('adminKeyBaseUrl').value.trim();

      try {
        const res = await apiFetch('/api/admin/keys', {
          method: 'POST',
          body: JSON.stringify({
            name,
            provider,
            apiKey,
            defaultModel,
            priority,
            baseUrl
          })
        });

        if (res && res.success) {
          adminKeyAddForm.reset();
          loadAdminKeys();
        }
      } catch (err) {
        console.error(err);
      }
    });
  }

  // Edit/rotate modal for server keys: metadata edits + optional secret
  // rotation. The current secret is never displayed or requested back; a
  // blank secret field means "keep current". Rotating a legacy plaintext key
  // while encryption is configured upgrades it into the encrypted control
  // plane server-side.
  const adminKeyEditModal = document.getElementById('adminKeyEditModal');
  const adminKeyEditForm = document.getElementById('adminKeyEditForm');

  window.openAdminKeyEditModal = function(id) {
    if (!adminKeyEditModal) return;
    const key = (adminKeys || []).find((k) => String(k._id) === String(id));
    if (!key) return;
    document.getElementById('adminKeyEditId').value = key._id;
    document.getElementById('adminKeyEditName').value = key.name || '';
    document.getElementById('adminKeyEditModel').value = key.defaultModel || '';
    document.getElementById('adminKeyEditPriority').value = key.priority || 1;
    document.getElementById('adminKeyEditBaseUrl').value = key.baseUrl || '';
    document.getElementById('adminKeyEditSecret').value = '';
    adminKeyEditModal.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(adminKeyEditModal, {
          background: document.querySelector('.db-wrapper'),
          onClose: () => adminKeyEditModal.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  const closeAdminKeyEditModal = () => {
    if (!adminKeyEditModal) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(adminKeyEditModal);
      }
    } catch (err) {
      console.error(err);
    } finally {
      adminKeyEditModal.classList.remove('active');
    }
  };

  adminKeyEditModal?.querySelectorAll('.modal-close-btn').forEach(btn => {
    btn.addEventListener('click', closeAdminKeyEditModal);
  });

  adminKeyEditForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = translations[currentLanguage] || translations.en;
    const id = document.getElementById('adminKeyEditId').value;
    const newSecret = document.getElementById('adminKeyEditSecret').value.trim();
    const payload = {
      name: document.getElementById('adminKeyEditName').value.trim(),
      defaultModel: document.getElementById('adminKeyEditModel').value.trim(),
      priority: Number(document.getElementById('adminKeyEditPriority').value),
      baseUrl: document.getElementById('adminKeyEditBaseUrl').value.trim(),
    };
    if (newSecret) payload.apiKey = newSecret;

    try {
      const res = await apiFetch(`/api/admin/keys/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (res && res.success) {
        closeAdminKeyEditModal();
        loadAdminKeys();
      } else {
        showResult(t.admin_key_save_failed, false);
      }
    } catch (err) {
      console.error(err);
      showResult(t.admin_key_save_failed, false);
    }
  });

  // Reset Failed Keys
  const adminResetKeysBtn = document.getElementById('adminResetKeysBtn');
  if (adminResetKeysBtn) {
    adminResetKeysBtn.addEventListener('click', async () => {
      try {
        const res = await apiFetch('/api/admin/keys/reset', { method: 'POST' });
        if (res && res.success) {
          loadAdminKeys();
        }
      } catch (e) {
        console.error(e);
      }
    });
  }

  // --- Landing demo agent configuration ---
  async function loadAdminLandingDemo() {
    try {
      const res = await apiFetch('/api/admin/landing-demo');
      if (!(res && res.success)) return;
      const cfg = res.data || {};
      const enabledEl = document.getElementById('landingDemoEnabled');
      const instructionsEl = document.getElementById('landingDemoInstructions');
      if (enabledEl) enabledEl.checked = cfg.isEnabled !== false;
      if (instructionsEl) instructionsEl.value = cfg.instructions || '';
      const updatedEl = document.getElementById('landingDemoUpdatedAt');
      if (updatedEl) {
        const t = translations[currentLanguage] || translations.en;
        updatedEl.textContent = cfg.updatedAt
          ? `${t.landing_demo_updated_at}: ${formatDate(cfg.updatedAt)}`
          : '';
      }
    } catch (e) {
      console.error(e);
    }
  }

  const landingDemoSaveBtn = document.getElementById('landingDemoSaveBtn');
  if (landingDemoSaveBtn) {
    landingDemoSaveBtn.addEventListener('click', async () => {
      const t = translations[currentLanguage] || translations.en;
      const statusEl = document.getElementById('landingDemoStatusMsg');
      const payload = {
        isEnabled: document.getElementById('landingDemoEnabled')?.checked !== false,
        instructions: document.getElementById('landingDemoInstructions')?.value || '',
      };
      try {
        landingDemoSaveBtn.disabled = true;
        if (statusEl) statusEl.textContent = '';
        const res = await apiFetch('/api/admin/landing-demo', { method: 'PUT', body: JSON.stringify(payload) });
        if (res && res.success) {
          if (statusEl) {
            statusEl.style.color = 'var(--green)';
            statusEl.textContent = t.landing_demo_saved_ok;
          }
          const updatedEl = document.getElementById('landingDemoUpdatedAt');
          if (updatedEl && res.data && res.data.updatedAt) {
            updatedEl.textContent = `${t.landing_demo_updated_at}: ${formatDate(res.data.updatedAt)}`;
          }
        } else {
          if (statusEl) {
            statusEl.style.color = 'var(--red)';
            statusEl.textContent = (res && res.message) || t.landing_demo_save_failed;
          }
        }
      } catch (e) {
        console.error(e);
        if (statusEl) {
          statusEl.style.color = 'var(--red)';
          statusEl.textContent = t.landing_demo_save_failed;
        }
      } finally {
        landingDemoSaveBtn.disabled = false;
        setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 4000);
      }
    });
  }

  // --- Platform settings ---
  function renderAdminPlatformSettings(cfg) {
    const t = translations[currentLanguage] || translations.en;
    const inputEl = document.getElementById('platformSettingsWhatsappInput');
    const effectiveEl = document.getElementById('platformSettingsEffectiveVal');
    const sourceEl = document.getElementById('platformSettingsSourceVal');
    const updatedEl = document.getElementById('platformSettingsUpdatedAt');
    const modelSelectEl = document.getElementById('platformSettingsDefaultModelSelect');
    const effectiveModelEl = document.getElementById('platformSettingsEffectiveModelVal');
    const modelSourceEl = document.getElementById('platformSettingsModelSourceVal');
    if (inputEl) inputEl.value = cfg.subscriptionWhatsappNumber || '';
    if (effectiveModelEl) {
      effectiveModelEl.textContent = cfg.effectiveDefaultModel || 'gpt-4o-mini';
    }
    if (modelSourceEl) {
      modelSourceEl.textContent = cfg.modelSource === 'database'
        ? t.platform_settings_model_source_database
        : t.platform_settings_model_source_default;
    }
    if (modelSelectEl) {
      const savedModel = cfg.defaultOpenAiModel || '';
      const hasOption = Array.from(modelSelectEl.options).some((opt) => opt.value === savedModel);
      if (savedModel && !hasOption) {
        const opt = document.createElement('option');
        opt.value = savedModel;
        opt.textContent = savedModel;
        modelSelectEl.appendChild(opt);
      }
      modelSelectEl.value = savedModel;
    }
    if (effectiveEl) {
      effectiveEl.textContent = cfg.effectiveWhatsappNumber || t.platform_settings_effective_empty;
    }
    if (sourceEl) {
      const sourceLabel = cfg.source === 'database'
        ? t.platform_settings_source_database
        : cfg.source === 'env'
          ? t.platform_settings_source_env
          : t.platform_settings_source_empty;
      sourceEl.textContent = sourceLabel;
    }
    if (updatedEl) {
      updatedEl.textContent = cfg.updatedAt
        ? `${t.platform_settings_updated_at}: ${formatDate(cfg.updatedAt)}`
        : '';
    }
  }

  async function loadAdminPlatformSettings() {
    try {
      const res = await apiFetch('/api/admin/platform-settings');
      if (res && res.success) {
        renderAdminPlatformSettings(res.data || {});
      }
    } catch (e) {
      console.error(e);
    }
    loadAdminOpenAiModels();
    loadAdminPlatformWhatsapp();
  }

  // Live OpenAI model list for the default-model dropdown. The current saved
  // value is preserved even if the live list fails to load.
  async function loadAdminOpenAiModels() {
    const t = translations[currentLanguage] || translations.en;
    const modelSelectEl = document.getElementById('platformSettingsDefaultModelSelect');
    if (!modelSelectEl) return;
    const previousValue = modelSelectEl.value;
    modelSelectEl.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = t.platform_settings_model_server_default;
    modelSelectEl.appendChild(defaultOpt);
    try {
      const res = await apiFetch('/api/admin/platform-settings/openai-models');
      const models = res && res.success && res.data && Array.isArray(res.data.models) ? res.data.models : [];
      for (const m of models) {
        if (!m || !m.id) continue;
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.id;
        modelSelectEl.appendChild(opt);
      }
      if (!models.length) {
        const noteOpt = document.createElement('option');
        noteOpt.value = '';
        noteOpt.disabled = true;
        noteOpt.textContent = t.platform_settings_model_load_failed;
        modelSelectEl.appendChild(noteOpt);
      }
    } catch (e) {
      console.error(e);
    }
    if (previousValue && Array.from(modelSelectEl.options).some((opt) => opt.value === previousValue)) {
      modelSelectEl.value = previousValue;
    } else if (previousValue) {
      const opt = document.createElement('option');
      opt.value = previousValue;
      opt.textContent = previousValue;
      modelSelectEl.appendChild(opt);
      modelSelectEl.value = previousValue;
    }
  }

  // --- Platform WhatsApp singleton session ---
  let platformWaPollTimer = null;

  function stopPlatformWaPolling() {
    if (platformWaPollTimer) {
      clearInterval(platformWaPollTimer);
      platformWaPollTimer = null;
    }
  }

  function startPlatformWaPolling() {
    if (platformWaPollTimer) return;
    platformWaPollTimer = setInterval(() => {
      const section = document.getElementById('adminSectionPlatformSettings');
      if (!section || section.style.display === 'none') {
        stopPlatformWaPolling();
        return;
      }
      loadAdminPlatformWhatsapp({ silent: true });
    }, 3000);
  }

  function renderAdminPlatformWhatsapp(data) {
    const t = translations[currentLanguage] || translations.en;
    const status = data?.status || 'disconnected';
    const badgeEl = document.getElementById('platformWaStatusBadge');
    const phoneEl = document.getElementById('platformWaPhoneVal');
    const healthEl = document.getElementById('platformWaHealthVal');
    const updatedEl = document.getElementById('platformWaUpdatedAt');
    const qrBoxEl = document.getElementById('platformWaQrBox');
    const qrImgEl = document.getElementById('platformWaQrImg');
    const connectBtn = document.getElementById('platformWaConnectBtn');
    const disconnectBtn = document.getElementById('platformWaDisconnectBtn');

    if (badgeEl) {
      const statusMap = {
        connected: {
          label: t.platform_wa_status_connected,
          color: 'var(--green)',
          bg: 'rgba(16,185,129,0.14)',
          border: 'rgba(16,185,129,0.45)',
        },
        qr_ready: {
          label: t.platform_wa_status_qr_ready,
          color: 'var(--orange)',
          bg: 'rgba(245,158,11,0.14)',
          border: 'rgba(245,158,11,0.45)',
        },
        loading: {
          label: t.platform_wa_status_loading,
          color: 'var(--orange)',
          bg: 'rgba(245,158,11,0.1)',
          border: 'rgba(245,158,11,0.35)',
        },
        authenticating: {
          label: t.platform_wa_status_authenticating,
          color: 'var(--orange)',
          bg: 'rgba(245,158,11,0.1)',
          border: 'rgba(245,158,11,0.35)',
        },
        disconnected: {
          label: t.platform_wa_status_disconnected,
          color: 'var(--text-muted)',
          bg: 'rgba(255,255,255,0.04)',
          border: 'var(--glass-border)',
        },
      };
      const style = statusMap[status] || statusMap.disconnected;
      badgeEl.textContent = style.label;
      badgeEl.style.color = style.color;
      badgeEl.style.background = style.bg;
      badgeEl.style.borderColor = style.border;
    }

    if (phoneEl) {
      // Never show a stale number: only a live connected session owns the phone.
      const showPhone = data?.phone && data?.status === 'connected';
      phoneEl.textContent = showPhone ? data.phone : '—';
    }

    if (healthEl) {
      const healthMap = {
        healthy: t.platform_wa_health_healthy,
        recovering: t.platform_wa_health_recovering,
        unresponsive: t.platform_wa_health_unresponsive,
        disconnected: t.platform_wa_health_disconnected,
      };
      healthEl.textContent = healthMap[data?.healthStatus] || healthMap.disconnected;
    }

    if (updatedEl) {
      updatedEl.textContent = data?.updatedAt
        ? `${t.platform_settings_updated_at}: ${formatDate(data.updatedAt)}`
        : '';
    }

    const showQr = Boolean(data?.hasQr && data?.qrCodeData && status !== 'connected');
    if (qrBoxEl && qrImgEl) {
      if (showQr) {
        qrImgEl.src = data.qrCodeData;
        qrBoxEl.style.display = 'block';
      } else {
        qrBoxEl.style.display = 'none';
        qrImgEl.removeAttribute('src');
      }
    }

    if (connectBtn) {
      connectBtn.disabled = status === 'connected';
    }
    if (disconnectBtn) {
      disconnectBtn.disabled = status === 'disconnected';
    }

    if (status === 'qr_ready' || status === 'loading' || status === 'authenticating') {
      startPlatformWaPolling();
    } else {
      stopPlatformWaPolling();
    }
  }

  async function loadAdminPlatformWhatsapp(opts = {}) {
    try {
      const res = await apiFetch('/api/admin/platform-whatsapp/status');
      if (res && res.success) {
        renderAdminPlatformWhatsapp(res.data || {});
      }
    } catch (e) {
      if (!opts.silent) console.error(e);
    }
  }

  const platformWaConnectBtn = document.getElementById('platformWaConnectBtn');
  if (platformWaConnectBtn) {
    platformWaConnectBtn.addEventListener('click', async () => {
      const t = translations[currentLanguage] || translations.en;
      const msgEl = document.getElementById('platformWaStatusMsg');
      try {
        platformWaConnectBtn.disabled = true;
        if (msgEl) {
          msgEl.style.color = 'var(--text-muted)';
          msgEl.textContent = t.platform_wa_connecting_msg;
        }
        const res = await apiFetch('/api/admin/platform-whatsapp/connect-qr', { method: 'POST' });
        if (res && res.success) {
          renderAdminPlatformWhatsapp(res.data || {});
          if (msgEl) {
            msgEl.style.color = 'var(--green)';
            msgEl.textContent = res.data?.connected ? t.platform_wa_connected_msg : '';
          }
        } else if (msgEl) {
          msgEl.style.color = 'var(--red)';
          msgEl.textContent = (res && res.message) || t.platform_wa_error_msg;
        }
      } catch (e) {
        console.error(e);
        if (msgEl) {
          msgEl.style.color = 'var(--red)';
          msgEl.textContent = t.platform_wa_error_msg;
        }
      } finally {
        if (document.getElementById('platformWaStatusBadge')?.textContent !== t.platform_wa_status_connected) {
          platformWaConnectBtn.disabled = false;
        }
      }
    });
  }

  const platformWaDisconnectBtn = document.getElementById('platformWaDisconnectBtn');
  if (platformWaDisconnectBtn) {
    platformWaDisconnectBtn.addEventListener('click', async () => {
      const t = translations[currentLanguage] || translations.en;
      const msgEl = document.getElementById('platformWaStatusMsg');
      try {
        platformWaDisconnectBtn.disabled = true;
        stopPlatformWaPolling();
        const res = await apiFetch('/api/admin/platform-whatsapp/disconnect', { method: 'POST' });
        if (res && res.success) {
          renderAdminPlatformWhatsapp(res.data || {});
          if (msgEl) {
            msgEl.style.color = 'var(--green)';
            msgEl.textContent = t.platform_wa_disconnected_msg;
          }
        } else if (msgEl) {
          msgEl.style.color = 'var(--red)';
          msgEl.textContent = (res && res.message) || t.platform_wa_error_msg;
        }
      } catch (e) {
        console.error(e);
        if (msgEl) {
          msgEl.style.color = 'var(--red)';
          msgEl.textContent = t.platform_wa_error_msg;
        }
      } finally {
        setTimeout(() => { if (msgEl) msgEl.textContent = ''; }, 4000);
      }
    });
  }

  const platformSettingsSaveBtn = document.getElementById('platformSettingsSaveBtn');
  if (platformSettingsSaveBtn) {
    platformSettingsSaveBtn.addEventListener('click', async () => {
      const t = translations[currentLanguage] || translations.en;
      const statusEl = document.getElementById('platformSettingsStatusMsg');
      const payload = {
        subscriptionWhatsappNumber: document.getElementById('platformSettingsWhatsappInput')?.value || '',
        defaultOpenAiModel: document.getElementById('platformSettingsDefaultModelSelect')?.value || '',
      };
      try {
        platformSettingsSaveBtn.disabled = true;
        if (statusEl) statusEl.textContent = '';
        const res = await apiFetch('/api/admin/platform-settings', { method: 'PUT', body: JSON.stringify(payload) });
        if (res && res.success) {
          renderAdminPlatformSettings(res.data || {});
          subscriptionConfigSnapshot = null;
          if (statusEl) {
            statusEl.style.color = 'var(--green)';
            statusEl.textContent = t.platform_settings_saved_ok;
          }
        } else {
          if (statusEl) {
            statusEl.style.color = 'var(--red)';
            statusEl.textContent = (res && res.message) || t.platform_settings_save_failed;
          }
        }
      } catch (e) {
        console.error(e);
        if (statusEl) {
          statusEl.style.color = 'var(--red)';
          statusEl.textContent = t.platform_settings_save_failed;
        }
      } finally {
        platformSettingsSaveBtn.disabled = false;
        setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 4000);
      }
    });
  }

  // Global Window functions mapped to window for HTML onclick trigger buttons
  window.editFaq = async function(id) {
    const faq = faqs.find(f => f._id === id);
    if (!faq) return;

    document.getElementById('faqModalTitle').textContent = (translations[currentLanguage] || translations.en).faq_modal_edit;
    document.getElementById('faqIdInput').value = faq._id;
    document.getElementById('faqQuestionInput').value = faq.content?.question || '';
    document.getElementById('faqAnswerInput').value = faq.content?.answer || '';

    openFaqModal(document.activeElement);
  };

  window.deleteFaq = async function(id) {
    if (!confirm((translations[currentLanguage] || translations.en).faq_delete_confirm)) return;
    try {
      await withEntityLock(`training-rule:${id}`, id, async () => {
        const res = await dashboardRequest(`/api/rules/${id}`, { method: 'DELETE' }, { operation: 'mutation' });
        if (res && res.success) {
          loadTrainingData();
        } else {
          alert((translations[currentLanguage] || translations.en).faq_save_failed);
        }
      });
    } catch (e) {
      console.error(e);
      alert((translations[currentLanguage] || translations.en).faq_save_failed);
    }
  };

  window.revokeApiKey = async function(id) {
    if (!confirm((translations[currentLanguage] || translations.en).apikey_revoke_confirm)) return;
    try {
      const res = await apiFetch(`/api/integrations/keys/${id}`, { method: 'DELETE' });
      if (res && res.success) {
        loadSettingsData();
      }
    } catch (e) {
      console.error(e);
    }
  };

  // D07d: webhook redelivery. Translated confirmation FIRST; one in-flight
  // redelivery per log id (double-click attaches, never resends); the
  // request is a mutation with NO timeout, so a timeout can never trigger a
  // resend. HTTP-200 success:false (D06 WEBHOOK_DELIVERY_FAILED) renders as
  // delivery failure. A refresh failure after a confirmed send is reported
  // distinctly and never rewrites the confirmed outcome.
  window.retryWebhook = async function(id) {
    const t = translations[currentLanguage] || translations.en;
    if (!confirm(t.webhook_retry_confirm)) return;
    try {
      await withEntityLock(`webhook-log:${id}`, id, async () => {
        const res = await dashboardRequest(`/api/integrations/webhooks/logs/${id}/retry`, { method: 'POST' }, { operation: 'mutation' });
        if (res && res.success) {
          alert(t.webhook_retry_ok);
          const botId = currentBot ? String(currentBot._id) : null;
          if (botId) {
            const logsOk = await loadSettingsWebhookLogs(botId);
            if (!logsOk) notifyDashboard('error', 'webhook_logs_refresh_failed');
          }
        } else {
          alert(res?.message || t.webhook_retry_failed);
        }
      });
    } catch (e) {
      console.error(e);
      alert(t.webhook_retry_failed);
    }
  };

  window.toggleAdminKeyActive = async function(id, activeState) {
    try {
      const res = await apiFetch(`/api/admin/keys/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: activeState })
      });
      if (res && res.success) {
        loadAdminKeys();
      }
    } catch (e) {
      console.error(e);
    }
  };

  window.deleteAdminKey = async function(id) {
    if (!confirm((translations[currentLanguage] || translations.en).admin_key_delete_confirm)) return;
    try {
      const res = await apiFetch(`/api/admin/keys/${id}`, { method: 'DELETE' });
      if (res && res.success) {
        loadAdminKeys();
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Setup FAQ Modal Buttons Click
  const addFaqBtn = document.getElementById('addFaqBtn');
  if (addFaqBtn) {
    addFaqBtn.addEventListener('click', (event) => {
      document.getElementById('faqModalTitle').textContent = (translations[currentLanguage] || translations.en).faq_modal_add;
      document.getElementById('faqIdInput').value = '';
      document.getElementById('faqQuestionInput').value = '';
      document.getElementById('faqAnswerInput').value = '';
      openFaqModal(event?.currentTarget);
    });
  }

  // E02b fix round 1: a close button closes ONLY its dialog — no global
  // `.modal-close-btn` fan-out. faqModal's buttons run the shared lifecycle.
  faqModal?.querySelectorAll('.modal-close-btn').forEach(btn => {
    btn.addEventListener('click', () => closeFaqModal());
  });

  // E02f: channelModal runs on the shared focus lifecycle (§7.3).
  // The helper owns focus/stack/inert only; `.active` stays BOTH the visual
  // switch AND the QR session-poll gate
  // (`while (... && modal.classList.contains('active'))`): onClose plus every
  // explicit close path remove it, so closing (including Escape) stops the
  // poll loop at the next 2s check. Dynamic content is injected
  // synchronously per branch and openChannelModal() runs on each branch's
  // fresh nodes; the helper queries focusables live, so late content never
  // traps stale focus. No doubled listeners: the static X wires once here,
  // dynamic buttons re-wire on fresh nodes per open (innerHTML replaces
  // them), exactly as before.
  const openChannelModal = () => {
    const channelModalEl = document.getElementById('channelModal');
    if (!channelModalEl) return;
    channelModalEl.classList.add('active');
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.openDialog === 'function') {
        window.ZainBotA11y.openDialog(channelModalEl, {
          // No event param flows into the configureChannel branches (relink
          // + row buttons call it directly): the helper defaults the opener
          // to document.activeElement.
          background: document.querySelector('.db-wrapper'),
          onClose: () => channelModalEl.classList.remove('active'),
        });
      }
    } catch (err) {
      console.error(err);
    }
  };
  const closeChannelModal = () => {
    const channelModalEl = document.getElementById('channelModal');
    if (!channelModalEl) return;
    try {
      if (window.ZainBotA11y && typeof window.ZainBotA11y.closeDialog === 'function') {
        window.ZainBotA11y.closeDialog(channelModalEl);
      }
    } catch (err) {
      console.error(err);
    } finally {
      channelModalEl.classList.remove('active');
    }
  };

  document.getElementById('channelModal')?.querySelectorAll('.modal-close-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      closeChannelModal();
    });
  });

  // Global Channel Configuration Modal Handler
  window.configureChannel = async function(type) {
    if (!currentBot) return;
    const t = translations[currentLanguage] || translations.en;
    const modal = document.getElementById('channelModal');
    const modalTitle = document.getElementById('channelModalTitle');
    const modalBody = document.getElementById('channelModalBody');

    if (!modal) return;
    modal.classList.add('active');

    if (type === 'whatsapp') {
      modalTitle.innerHTML = `<i class="fab fa-whatsapp" style="color:var(--green)"></i> ${t.chan_wa_qr_title}`;
      modalBody.innerHTML = `
        <div style="text-align:center; padding:16px;">
          <div id="waQrContainer" role="status" style="background:rgba(255,255,255,0.03); padding:20px; border-radius:16px; border:1px solid var(--glass-border); display:inline-block; margin-bottom:16px;">
            <div style="color:var(--cyan); font-weight:600;"><i class="fas fa-spinner fa-spin"></i> ${t.chan_wa_qr_generating}</div>
          </div>
          <p style="font-size:13px; color:var(--text-muted); margin-bottom:16px; line-height:1.6;">
            ${t.chan_wa_qr_steps}
          </p>
          <button id="waDisconnectBtn" class="btn btn-secondary btn-sm" style="border-color:var(--red); color:var(--red);">${t.chan_wa_disconnect}</button>
        </div>
      `;

      // Fresh nodes injected above — open on them, never on stale content.
      openChannelModal();

      try {
        const res = await apiFetch('/api/whatsapp/connect-qr', {
          method: 'POST',
          body: JSON.stringify({ botId: currentBot._id })
        });
        const renderQr = (data) => {
          const container = document.getElementById('waQrContainer');
          if (!container) return Boolean(data?.qrCode);
          container.replaceChildren();
          const qrCode = data?.qrCode;
          if (
            typeof qrCode === 'string'
            && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/i.test(qrCode)
            && qrCode.length <= 2_000_000
          ) {
            const image = document.createElement('img');
            image.src = qrCode;
            image.alt = t.chan_wa_qr_alt;
            image.width = 220;
            image.height = 220;
            image.style.borderRadius = '12px';
            image.style.border = '2px solid var(--cyan)';
            container.appendChild(image);
            return true;
          }
          container.textContent = data?.status === 'connected'
            ? t.chan_wa_connected_ok
            : t.chan_wa_preparing_qr;
          return false;
        };

        if (res?.success) {
          let data = res.data;
          // D09: the QR poll loop stops on modal close AND on bot switch, so
          // a switched bot never inherits another bot's QR/session paint.
          // The pinned qrBotId is queried (not the live selection), and any
          // response arriving after a switch is dropped before painting.
          const qrBotId = String(currentBot._id);
          if (!renderQr(data) && !['connected', 'error', 'relink_required'].includes(data?.status)) {
            const deadline = Date.now() + 90_000;
            while (Date.now() < deadline && modal.classList.contains('active')) {
              await new Promise((resolve) => setTimeout(resolve, 2_000));
              if (String(currentBot?._id) !== qrBotId) break;
              const status = await apiFetch(`/api/whatsapp/session?botId=${encodeURIComponent(qrBotId)}`);
              if (String(currentBot?._id) !== qrBotId) break;
              if (!status?.success) break;
              data = status.data;
              if (renderQr(data) || ['connected', 'error', 'relink_required', 'degraded'].includes(data?.status)) break;
            }
          }
        } else {
          const container = document.getElementById('waQrContainer');
          if (container) {
            container.textContent = t.chan_wa_session_failed;
          }
        }
      } catch (e) {
        console.error(e);
        const container = document.getElementById('waQrContainer');
        if (container) {
          container.textContent = t.chan_wa_qr_failed;
        }
      }

      document.getElementById('waDisconnectBtn')?.addEventListener('click', async () => {
        await apiFetch('/api/whatsapp/disconnect', { method: 'POST', body: JSON.stringify({ botId: currentBot._id }) });
        closeChannelModal();
        loadChannelsData();
      });
    }

    else if (type === 'facebook') {
      modalTitle.innerHTML = `<i class="fab fa-facebook-messenger" style="color:var(--blue)"></i> ${t.chan_fb_title}`;
      modalBody.innerHTML = `
        <form id="fbDirectForm">
          <div class="form-group">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <label>${t.chan_fb_token_label}</label>
              <button type="button" class="btn btn-secondary btn-sm info-hint-toggle" style="padding:2px 8px; font-size:11px; color:var(--cyan); border-color:var(--cyan);"><i class="fas fa-info-circle"></i> ${t.chan_how_to}</button>
            </div>
            <div class="info-hint-box" style="display:none; background:rgba(0,240,255,0.06); border:1px solid var(--cyan); padding:10px 14px; border-radius:8px; font-size:12px; color:var(--text); margin-bottom:10px;">
              ${t.chan_fb_steps}
            </div>
            <input type="password" id="fbTokenInput" class="form-control" placeholder="EAA..." value="${currentBot.facebookApiKey || ''}" required />
          </div>
          <div class="form-group">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <label>${t.chan_fb_id_label}</label>
            </div>
            <input type="text" id="fbPageIdInput" class="form-control" placeholder="1023948574..." value="${currentBot.facebookPageId || ''}" required />
          </div>
          <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:16px;">
      <button type="button" class="btn btn-secondary btn-sm modal-close-btn">${t.btn_cancel}</button>
      <button type="submit" class="btn btn-primary btn-sm">${t.chan_save_connection}</button>
          </div>
        </form>
      `;

      document.querySelector('.info-hint-toggle')?.addEventListener('click', () => {
        const box = document.querySelector('.info-hint-box');
        box.style.display = box.style.display === 'none' ? 'block' : 'none';
      });

      // Fresh nodes injected above — open on them, never on stale content.
      openChannelModal();

      document.getElementById('fbDirectForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const facebookApiKey = document.getElementById('fbTokenInput').value.trim();
        const facebookPageId = document.getElementById('fbPageIdInput').value.trim();

        const res = await apiFetch(`/api/bots/${currentBot._id}/link-social`, {
          method: 'POST',
          body: JSON.stringify({ facebookApiKey, facebookPageId, convertToLongLived: true })
        });
        if (res && res.success) {
          closeChannelModal();
          loadChannelsData();
        }
      });
    }

    else if (type === 'instagram') {
      modalTitle.innerHTML = `<i class="fab fa-instagram" style="color:var(--purple-light)"></i> ${t.chan_ig_title}`;
      modalBody.innerHTML = `
        <form id="igDirectForm">
          <div class="form-group">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <label>${t.chan_ig_token_label}</label>
              <button type="button" class="btn btn-secondary btn-sm info-hint-toggle" style="padding:2px 8px; font-size:11px; color:var(--cyan); border-color:var(--cyan);"><i class="fas fa-info-circle"></i> ${t.chan_how_to}</button>
            </div>
            <div class="info-hint-box" style="display:none; background:rgba(0,240,255,0.06); border:1px solid var(--cyan); padding:10px 14px; border-radius:8px; font-size:12px; color:var(--text); margin-bottom:10px;">
              ${t.chan_ig_steps}
            </div>
            <input type="password" id="igTokenInput" class="form-control" placeholder="EAA..." value="${currentBot.instagramApiKey || ''}" required />
          </div>
          <div class="form-group">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <label>${t.chan_ig_id_label}</label>
            </div>
            <input type="text" id="igPageIdInput" class="form-control" placeholder="178414..." value="${currentBot.instagramPageId || ''}" required />
          </div>
          <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:16px;">
      <button type="button" class="btn btn-secondary btn-sm modal-close-btn">${t.btn_cancel}</button>
      <button type="submit" class="btn btn-primary btn-sm">${t.chan_save_connection}</button>
          </div>
        </form>
      `;

      document.querySelector('.info-hint-toggle')?.addEventListener('click', () => {
        const box = document.querySelector('.info-hint-box');
        box.style.display = box.style.display === 'none' ? 'block' : 'none';
      });

      // Fresh nodes injected above — open on them, never on stale content.
      openChannelModal();

      document.getElementById('igDirectForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const instagramApiKey = document.getElementById('igTokenInput').value.trim();
        const instagramPageId = document.getElementById('igPageIdInput').value.trim();

        const res = await apiFetch(`/api/bots/${currentBot._id}/link-social`, {
          method: 'POST',
          body: JSON.stringify({ instagramApiKey, instagramPageId })
        });
        if (res && res.success) {
          closeChannelModal();
          loadChannelsData();
        }
      });
    }

    else if (type === 'telegram') {
      modalTitle.innerHTML = `<i class="fab fa-telegram" style="color:var(--cyan)"></i> ${t.chan_tg_title}`;
      modalBody.innerHTML = `
        <div id="tgLinkFlow">
          <p style="font-size:13px; color:var(--text); margin-bottom:10px;">${t.chan_tg_intro}</p>
          <ol style="font-size:13px; color:var(--text-muted); margin:0 0 14px; padding-inline-start:18px;">
      <li>${t.chan_tg_step_1}</li>
      <li>${t.chan_tg_step_2}</li>
      <li>${t.chan_tg_step_3}</li>
          </ol>
          <div id="tgStatusBox"></div>
          <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:16px;">
      <button type="button" class="btn btn-secondary btn-sm modal-close-btn">${t.btn_close}</button>
      <button type="button" id="tgGenerateCodeBtn" class="btn btn-primary btn-sm">${t.chan_tg_generate_code}</button>
          </div>
        </div>
      `;

      const tgStatusBox = document.getElementById('tgStatusBox');
      // Fresh nodes injected above — open on them, never on stale content.
      openChannelModal();
      const renderTgStatus = async () => {
        if (!tgStatusBox) return;
        const st = await apiFetch(`/api/telegram/status?botId=${currentBot._id}`);
        if (!st) { tgStatusBox.innerHTML = ''; return; }
        if (st.linked) {
          tgStatusBox.innerHTML = `<div style="background:rgba(16,185,129,0.08); border:1px solid var(--green); padding:10px 14px; border-radius:8px; font-size:13px;">✅ ${t.chan_tg_linked_ok}${st.username ? ` (${st.username})` : ''}</div>`;
        } else if (st.linkCode && st.linkExpiresAt && new Date(st.linkExpiresAt) > new Date()) {
          tgStatusBox.innerHTML = `<div style="background:rgba(59,130,246,0.08); border:1px solid var(--blue); padding:10px 14px; border-radius:8px; font-size:13px;">${t.chan_tg_active_code} <strong>${st.linkCode}</strong></div>`;
        } else {
          tgStatusBox.innerHTML = '';
        }
      };
      renderTgStatus();

      document.getElementById('tgGenerateCodeBtn')?.addEventListener('click', async () => {
        const btn = document.getElementById('tgGenerateCodeBtn');
        if (!btn) return;
        btn.disabled = true;
        const res = await apiFetch('/api/telegram/link-code', {
          method: 'POST',
          body: JSON.stringify({ botId: currentBot._id })
        });
        btn.disabled = false;
        if (res && res.code && tgStatusBox) {
          tgStatusBox.innerHTML = `
            <div style="background:rgba(6,182,212,0.08); border:1px solid var(--cyan); padding:12px 14px; border-radius:8px;">
              <div style="font-size:13px; color:var(--text-muted);">${t.chan_tg_your_code}</div>
              <div style="font-size:24px; font-weight:700; letter-spacing:3px; color:var(--cyan); margin:4px 0;">${res.code}</div>
              <div style="font-size:12px; color:var(--text-muted);">${t.chan_tg_send_before_expiry.split('{u}').join(res.botUsername)}</div>
            </div>`;
        }
      });
    }

    modal.querySelectorAll('.modal-close-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        closeChannelModal();
      });
    });
  };

  function logout() {
    clearSessionKeys();
    window.location.href = '/login';
  }

  if (accountMenuToggle && accountMenu) {
    const closeAccountMenu = (returnFocus) => {
      if (accountMenu.hidden) return;
      accountMenu.hidden = true;
      accountMenuToggle.setAttribute('aria-expanded', 'false');
      if (returnFocus) accountMenuToggle.focus();
    };
    accountMenuToggle.addEventListener('click', () => {
      const isOpen = accountMenu.hidden;
      accountMenu.hidden = !isOpen;
      accountMenuToggle.setAttribute('aria-expanded', String(isOpen));
    });
    document.addEventListener('click', (event) => {
      if (!accountMenu.hidden && !accountMenu.contains(event.target) && !accountMenuToggle.contains(event.target)) {
        closeAccountMenu(false);
      }
    });
    // E04: plain disclosure — Escape closes and returns focus to the
    // trigger (no menu/menuitem arrow-key semantics are implemented).
    document.addEventListener('keydown', (event) => {
      if ((event.key === 'Escape' || event.key === 'Esc') && !accountMenu.hidden) {
        closeAccountMenu(true);
      }
    });
    document.getElementById('accountSettingsBtn').addEventListener('click', () => {
      accountMenu.hidden = true;
      accountMenuToggle.setAttribute('aria-expanded', 'false');
      switchTab('page-settings', { focusHeading: true });
    });
    document.getElementById('accountLogoutBtn').addEventListener('click', logout);
  }

  if (sidebarLogout) sidebarLogout.addEventListener('click', logout);

  // ==========================================
  // IDEA COUNCIL FRONTEND CONTROLLER
  // ==========================================

  // F05: lazy council bootstrap. The chunk loads on FIRST tab entry via
  // window.ZainBotDashboardAssets (dedupe + evict-on-fail); init+load run
  // only while the tab is still active (stale guard). Loading/error surface
  // via D03 notify plus an untracked inline note — deliberately NOT
  // renderState-tracked, so a later language switch never repaints over
  // council content. Dictionaries + t/getLanguage adapters stay here.
  let ideaCouncilModule = null;
  let councilChunkReady = false;
  let councilLoadToken = 0;

  function ensureCouncilModule() {
    if (!ideaCouncilModule) {
      if (!window.ZainBotIdeaCouncil || typeof window.ZainBotIdeaCouncil.create !== 'function') {
        throw new Error('[F05] dashboard-idea-council.js must load before use (via dashboard-assets.js)');
      }
      if (!window.ZainBotRequest || typeof window.ZainBotRequest.requestJson !== 'function') {
        throw new Error('[F05] dashboard-request.js must load before dashboard_new.js');
      }
      if (typeof window.ZainBotRequest.fetchBlob !== 'function') {
        throw new Error('[F05] dashboard-request.js must provide fetchBlob before dashboard_new.js');
      }
      ideaCouncilModule = window.ZainBotIdeaCouncil.create({
        requestJson: (...args) => window.ZainBotRequest.requestJson(...args),
        fetchBlob: (...args) => window.ZainBotRequest.fetchBlob(...args),
        getLanguage: () => currentLanguage,
        t: (key, fallback = '') => ideaT(key, fallback),
        feedback: window.ZainBotFeedback || null,
        a11y: window.ZainBotA11y || null,
        onListReady: () => clearCouncilLiveNote(),
      });
    }
    return ideaCouncilModule;
  }

  function showCouncilLoading() {
    const container = document.getElementById('ideasListContainer');
    if (container) {
      container.setAttribute('aria-busy', 'true');
      container.innerHTML = '<p data-council-note style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;"><i class="fas fa-spinner fa-spin" style="margin-inline-end:8px;"></i>' + ideaT('feedback_loading') + '</p>';
    }
    if (window.ZainBotFeedback && typeof window.ZainBotFeedback.notify === 'function') {
      window.ZainBotFeedback.notify({ level: 'info', key: 'feedback_loading' }, (key) => ideaT(key));
    }
  }

    // Retires OUR council loading/error announcement from the shared live
    // region once the list paints successfully. Clears ONLY when the
    // region still holds one of our four strings (loading/error x en/ar) —
    // any other flow's message is left untouched. Pure predicate below is
    // unit-tested; this is the thin DOM wiring.
    function shouldClearCouncilLiveNote(currentText) {
      if (typeof currentText !== 'string' || !currentText) return false;
      const ours = [
        (translations.en || {}).feedback_loading,
        (translations.en || {}).lazy_load_failed,
        (translations.ar || {}).feedback_loading,
        (translations.ar || {}).lazy_load_failed
      ];
      return ours.some((s) => typeof s === 'string' && s !== '' && currentText.indexOf(s) !== -1);
    }

    function clearCouncilLiveNote() {
      try {
        const region = document.getElementById('feedbackLiveRegion');
        if (region && shouldClearCouncilLiveNote(region.textContent)) region.textContent = '';
        if (window.ZainBotFeedback && typeof window.ZainBotFeedback.clearNotify === 'function') {
          window.ZainBotFeedback.clearNotify(['feedback_loading', 'lazy_load_failed']);
        }
      } catch (_ignored) { /* never break the list render */ }
    }

    function showCouncilLoadError(retry) {
    const container = document.getElementById('ideasListContainer');
    if (container) {
      container.setAttribute('aria-busy', 'false');
      container.innerHTML = '<p data-council-note style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">' + ideaT('lazy_load_failed') + '</p><p style="padding:0 24px 24px;text-align:center;"><button type="button" id="ideaChunkRetryBtn" class="btn btn-secondary btn-sm">' + ideaT('feedback_retry') + '</button></p>';
      const retryBtn = document.getElementById('ideaChunkRetryBtn');
      if (retryBtn && typeof retry === 'function') {
        retryBtn.addEventListener('click', retry);
      }
    }
    if (window.ZainBotFeedback && typeof window.ZainBotFeedback.notify === 'function') {
      window.ZainBotFeedback.notify({ level: 'error', key: 'lazy_load_failed' }, (key) => ideaT(key));
    }
  }

  function enterCouncilTab() {
    const myToken = ++councilLoadToken;
    const stillActive = () => myToken === councilLoadToken && activeTab === 'page-idea-council';
    if (!window.ZainBotDashboardAssets || typeof window.ZainBotDashboardAssets.loadFeature !== 'function') {
      showCouncilLoadError(() => enterCouncilTab());
      return;
    }
    if (!councilChunkReady) showCouncilLoading();
    window.ZainBotDashboardAssets.loadFeature('ideaCouncil').then(() => {
      // Stale resolve (user left the tab mid-load): the loading note from
      // showCouncilLoading() would otherwise stick in the shared live
      // region forever — retire it, onListReady will never fire for this run.
      if (!stillActive()) { clearCouncilLiveNote(); return; }
      councilChunkReady = true;
      ensureCouncilModule().init();
      ensureCouncilModule().load();
    }).catch(() => {
      if (!stillActive()) { clearCouncilLiveNote(); return; }
      showCouncilLoadError(() => enterCouncilTab());
    });
  }

  // Assistant tab (مساعد زين): same lazy-entry pattern as the council chunk —
  // load on first tab entry, init once, then load data while the tab is still
  // active (stale-load guard via token + activeTab).
  let assistantModule = null;
  let assistantLoadToken = 0;

  function ensureAssistantModule() {
    if (!assistantModule) {
      if (!window.ZainBotAssistant || typeof window.ZainBotAssistant.create !== 'function') {
        throw new Error('dashboard-assistant.js must load before use (via dashboard-assets.js)');
      }
      if (!window.ZainBotRequest || typeof window.ZainBotRequest.requestJson !== 'function') {
        throw new Error('dashboard-request.js must load before dashboard_new.js');
      }
      assistantModule = window.ZainBotAssistant.create({
        requestJson: (...args) => window.ZainBotRequest.requestJson(...args),
        getLanguage: () => currentLanguage,
        t: (key, fallback = '') => ideaT(key, fallback),
        feedback: window.ZainBotFeedback || null,
      });
    }
    return assistantModule;
  }

  function showAssistantLoadError(retry) {
    const container = document.getElementById('assistantMessages');
    if (container) {
      container.innerHTML = '<p style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">' + ideaT('lazy_load_failed') + '</p><p style="padding:0 24px 24px;text-align:center;"><button type="button" id="assistantChunkRetryBtn" class="btn btn-secondary btn-sm">' + ideaT('feedback_retry') + '</button></p>';
      const retryBtn = document.getElementById('assistantChunkRetryBtn');
      if (retryBtn && typeof retry === 'function') retryBtn.addEventListener('click', retry);
    }
  }

  function enterAssistantTab() {
    const myToken = ++assistantLoadToken;
    const stillActive = () => myToken === assistantLoadToken && activeTab === 'page-assistant';
    if (!window.ZainBotDashboardAssets || typeof window.ZainBotDashboardAssets.loadFeature !== 'function') {
      showAssistantLoadError(() => enterAssistantTab());
      return;
    }
    window.ZainBotDashboardAssets.loadFeature('assistant').then(() => {
      if (!stillActive()) return;
      ensureAssistantModule().init();
      ensureAssistantModule().load();
    }).catch(() => {
      if (!stillActive()) return;
      showAssistantLoadError(() => enterAssistantTab());
    });
  }

  // F05: summary chunk loads on FIRST settings entry; init() wires once and
  // repaints every entry (replaces the refreshActiveBot-patch freshness).
  // Rendering into hidden boxes on a late resolve is benign (correct data).
  function syncSettingsReplyModeControl() {
    const selectEl = document.getElementById('botReplyModeSelect');
    const saveBtn = document.getElementById('saveBotReplyModeBtn');
    const msgEl = document.getElementById('botReplyModeMsg');
    if (!selectEl) return;
    if (!currentBot) {
      selectEl.value = 'auto';
      selectEl.disabled = true;
      if (saveBtn) saveBtn.disabled = true;
      if (msgEl) msgEl.textContent = '';
      return;
    }
    selectEl.disabled = false;
    if (saveBtn) saveBtn.disabled = false;
    selectEl.value = currentBot.replyMode || (currentBot.autoReplyEnabled === false ? 'manual' : 'auto');
    if (msgEl) msgEl.textContent = '';
  }

  document.getElementById('saveBotReplyModeBtn')?.addEventListener('click', async () => {
    if (!currentBot) return;
    const selectEl = document.getElementById('botReplyModeSelect');
    const msgEl = document.getElementById('botReplyModeMsg');
    const saveBtn = document.getElementById('saveBotReplyModeBtn');
    const t = translations[currentLanguage] || translations.en;
    const replyMode = selectEl ? selectEl.value : 'auto';
    if (!['auto', 'copilot', 'manual'].includes(replyMode)) return;
    try {
      if (saveBtn) saveBtn.disabled = true;
      const res = await dashboardRequest(`/api/bots/${currentBot._id}`, {
        method: 'PUT',
        body: JSON.stringify({
          replyMode,
          autoReplyEnabled: replyMode !== 'manual',
        }),
      }, { operation: 'mutation' });
      if (!res || !res.success) {
        if (msgEl) {
          msgEl.style.color = 'var(--red)';
          msgEl.textContent = t.reply_mode_save_failed;
        }
        return;
      }
      currentBot.replyMode = res.data?.replyMode || replyMode;
      currentBot.autoReplyEnabled = res.data?.autoReplyEnabled ?? (replyMode !== 'manual');
      const idx = workspaceBots.findIndex((b) => String(b._id) === String(currentBot._id));
      if (idx !== -1) {
        workspaceBots[idx].replyMode = currentBot.replyMode;
        workspaceBots[idx].autoReplyEnabled = currentBot.autoReplyEnabled;
      }
      if (window.ZainBotSettingsSummary && typeof window.ZainBotSettingsSummary.init === 'function') {
        window.ZainBotSettingsSummary.init();
      }
      if (msgEl) {
        msgEl.style.color = 'var(--green)';
        msgEl.textContent = t.reply_mode_saved;
      }
    } catch (err) {
      console.error('reply_mode_save_error', err);
      if (msgEl) {
        msgEl.style.color = 'var(--red)';
        msgEl.textContent = t.reply_mode_save_failed;
      }
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  function enterSettingsTab() {
    loadSettingsData();
    syncSettingsReplyModeControl();
    if (!window.ZainBotDashboardAssets || typeof window.ZainBotDashboardAssets.loadFeature !== 'function') return;
    window.ZainBotDashboardAssets.loadFeature('settingsSummary').then(() => {
      if (window.ZainBotSettingsSummary && typeof window.ZainBotSettingsSummary.init === 'function') {
        window.ZainBotSettingsSummary.init();
      }
    }).catch(() => {
      if (window.ZainBotFeedback && typeof window.ZainBotFeedback.notify === 'function') {
        window.ZainBotFeedback.notify({ level: 'error', key: 'lazy_load_failed' }, (key) => ideaT(key));
      }
    });
  }

  function ideaT(key, fallback = '') {
    if (typeof translations !== 'undefined' && translations[currentLanguage] && translations[currentLanguage][key]) {
      return translations[currentLanguage][key];
    }
    if (typeof translations !== 'undefined' && translations.en && translations.en[key]) {
      return translations.en[key];
    }
    return fallback || key;
  }

  // Expose minimal hooks for settings-summary module
  window.switchTab = switchTab;
  window.__zainbotSettingsHooks = true;
  // ===== Manual subscriptions (Instapay / cash wallet + WhatsApp) =====
  let selectedPlanTier = null;
  let intendedPlanTier = null;
  let planManuallyChosen = false;
  const paidTiers = new Set(['growth_1k', 'growth_10k', 'growth_50k', 'unlimited']);

  function paintSelectedPlan() {
    document.querySelectorAll('.plan-pick').forEach(function (btn) {
      const active = btn.getAttribute('data-tier') === selectedPlanTier;
      btn.style.borderColor = active ? 'var(--orange)' : 'var(--glass-border)';
      btn.style.background = active ? 'rgba(255,150,50,0.15)' : '';
      btn.setAttribute('aria-pressed', String(active));
    });
    const badge = document.getElementById('currentPlanBadge');
    if (badge && currentUser) {
      const tier = currentUser.subscriptionTier || 'free';
      badge.textContent = tier === 'free'
        ? (translations[currentLanguage]?.subscription_current_free || 'Free plan')
        : tier;
    }
    const hint = document.getElementById('planIntentHint');
    if (hint) {
      hint.hidden = !intendedPlanTier || planManuallyChosen || currentUser?.subscriptionTier === intendedPlanTier;
      if (!hint.hidden) {
        const planName = document.querySelector(`.plan-pick[data-tier="${intendedPlanTier}"]`)?.textContent?.trim() || intendedPlanTier;
        hint.textContent = (translations[currentLanguage] || translations.en).subscription_intent_hint.replace('{plan}', planName);
      }
    }
    const required = document.getElementById('subscriptionPlanRequired');
    if (required) required.hidden = paidTiers.has(selectedPlanTier);
  }

  document.querySelectorAll('.plan-pick').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const tier = btn.getAttribute('data-tier');
      selectedPlanTier = tier === 'free' || paidTiers.has(tier) ? tier : null;
      planManuallyChosen = true;
      paintSelectedPlan();
      refreshSubscriptionMeta();
    });
  });

  function normalizeWhatsappNumber(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (/^0\d{10}$/.test(digits)) return '20' + digits.slice(1);
    return digits;
  }

  let subscriptionConfigSnapshot = null;
  let subscriptionConfigRequest = null;
  async function refreshSubscriptionMeta() {
    // Invalidate a previously rendered plan-specific link immediately.
    const existingLink = document.getElementById('subscriptionWhatsappLink');
    if (existingLink && !paidTiers.has(selectedPlanTier)) {
      existingLink.hidden = true;
      existingLink.style.display = 'none';
      existingLink.removeAttribute('href');
    }
    try {
      // C03: memoize /api/config so language switches (and concurrent calls)
      // re-paint from cache with zero new requests. Boot warms the cache.
      if (!subscriptionConfigSnapshot) {
        if (!subscriptionConfigRequest) {
          subscriptionConfigRequest = fetch('/api/config')
            .then((res) => (res.ok ? res.json() : {}))
            .catch(() => ({}));
        }
        subscriptionConfigSnapshot = await subscriptionConfigRequest;
        subscriptionConfigRequest = null;
      }
      const cfg = subscriptionConfigSnapshot || {};
      const num = normalizeWhatsappNumber(cfg.subscribeWhatsapp || '');
      const link = document.getElementById('subscriptionWhatsappLink');
      if (link) {
        link.hidden = !paidTiers.has(selectedPlanTier) || !/^\d{10,15}$/.test(num);
        link.style.display = link.hidden ? 'none' : '';
        if (!link.hidden) {
          const name = document.querySelector(`.plan-pick[data-tier="${selectedPlanTier}"]`)?.textContent?.trim() || selectedPlanTier;
          const msg = (translations[currentLanguage] || translations.en).subscription_whatsapp_message.replace('{plan}', name);
          link.href = 'https://wa.me/' + num + '?text=' + encodeURIComponent(msg);
        } else link.removeAttribute('href');
      }
    } catch (e) {}
    paintSelectedPlan();
  }

  // D08a: own requests list with clear loading/error/empty states — a load
  // failure renders an error row with a manual retry, never a silent empty.
  async function loadMySubscriptionRequests() {
    const body = document.getElementById('mySubscriptionRequestsBody');
    if (!body) return false;
    const t = translations[currentLanguage] || translations.en;
    body.replaceChildren();
    const loadingTr = document.createElement('tr');
    const loadingTd = document.createElement('td');
    loadingTd.colSpan = 5;
    loadingTd.style.cssText = 'padding:14px; text-align:center; color:var(--text-muted);';
    loadingTd.textContent = t.admin_subs_loading;
    loadingTr.appendChild(loadingTd);
    body.appendChild(loadingTr);
    try {
      const res = await dashboardRequest('/api/subscriptions/mine');
      if (!(res && res.success)) throw new Error('My requests unavailable');
      const rows = res.data || [];
      body.replaceChildren();
      if (!rows.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.style.cssText = 'padding:14px; text-align:center; color:var(--text-muted);';
        td.textContent = t.subscription_my_requests_empty;
        tr.appendChild(td);
        body.appendChild(tr);
        return true;
      }
      rows.forEach(function (r) {
        const tr = document.createElement('tr');
        [r.tier, r.billingPeriod, r.paymentMethod, r.status, new Date(r.createdAt).toLocaleString()].forEach(function (v) {
          const td = document.createElement('td');
          td.style.padding = '10px';
          td.textContent = String(v || '—');
          tr.appendChild(td);
        });
        body.appendChild(tr);
      });
      return true;
    } catch (e) {
      console.error('loadMySubscriptionRequests_error', e);
      body.replaceChildren();
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.style.cssText = 'padding:14px; text-align:center; color:var(--red);';
      td.textContent = t.subscription_list_error + ' ';
      const retry = document.createElement('button');
      retry.className = 'btn btn-sm btn-secondary';
      retry.type = 'button';
      retry.textContent = t.feedback_retry;
      retry.addEventListener('click', () => loadMySubscriptionRequests());
      td.appendChild(retry);
      tr.appendChild(td);
      body.appendChild(tr);
      return false;
    }
  }

  document.getElementById('subscriptionRequestForm')?.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    const t = translations[currentLanguage] || translations.en;
    const requestedTier = selectedPlanTier;
    if (requestedTier === 'free') {
      alert(t.subscription_already_free);
      return;
    }
    if (!paidTiers.has(requestedTier)) {
      alert(t.subscription_paid_plan_required);
      return;
    }
    // D08b: submit guard — one in-flight POST (Enter+click = ONE request).
    // The payment reference clears ONLY on a confirmed success; on conflict,
    // timeout, or unknown outcome it is retained and reconciled via GET.
    const core = window.ZainBotRequest;
    const run = core && typeof core.runExclusive === 'function'
      ? (k, op) => core.runExclusive(k, op)
      : (k, op) => op();
    const feedback = window.ZainBotFeedback;
    const submitBtn = document.querySelector('#subscriptionRequestForm [type="submit"]');
    const guarded = feedback && typeof feedback.withPending === 'function' && submitBtn
      ? () => feedback.withPending('subscription-request', [submitBtn], () => postSubscriptionRequest())
      : () => postSubscriptionRequest();
    try {
      await run('subscription-request', guarded);
    } catch (err) {
      console.error(err);
    }

    async function postSubscriptionRequest() {
      const refEl = document.getElementById('subPaymentReference');
      const payload = {
        tier: requestedTier,
        billingPeriod: document.getElementById('subBillingPeriod')?.value || 'monthly',
        paymentMethod: document.getElementById('subPaymentMethod')?.value || 'instapay',
        paymentReference: refEl?.value || '',
      };
      try {
        const res = await dashboardRequest('/api/subscriptions/request', { method: 'POST', body: JSON.stringify(payload) }, { operation: 'mutation' });
        if (res && res.success) {
          alert(t.subscription_request_sent);
          if (refEl) refEl.value = '';
          await loadMySubscriptionRequests();
          return;
        }
        alert((res && (res.message || res.error)) || t.subscription_request_failed);
      } catch (err) {
        console.error('subscription_request_error', err);
        if (err && (err.code === 'PENDING_REQUEST_EXISTS' || err.status === 409)) {
          // A pending request already exists: show its state, reconcile via
          // GET — never re-POST.
          alert(t.subscription_request_pending);
          await loadMySubscriptionRequests();
        } else if (err && (err.kind === 'timeout' || err.kind === 'network')) {
          // Outcome unknown after a mutation: the reference is retained and
          // the list reconciles via GET — never a blind re-POST.
          alert(t.subscription_request_unknown);
          await loadMySubscriptionRequests();
        } else {
          alert((err && err.message) || t.subscription_request_failed);
        }
      }
    }
  });

  // D08a: admin requests list with clear loading/error/empty states.
  async function loadAdminSubs() {
    const body = document.getElementById('adminSubsTableBody');
    if (!body) return false;
    const t = translations[currentLanguage] || translations.en;
    const status = document.getElementById('adminSubsStatusFilter')?.value || '';
    body.replaceChildren();
    const loadingTr = document.createElement('tr');
    const loadingTd = document.createElement('td');
    loadingTd.colSpan = 6;
    loadingTd.style.cssText = 'padding:20px; text-align:center; color:var(--text-muted);';
    loadingTd.textContent = t.admin_subs_loading;
    loadingTr.appendChild(loadingTd);
    body.appendChild(loadingTr);
    try {
      const res = await dashboardRequest('/api/subscriptions/requests' + (status ? '?status=' + encodeURIComponent(status) : ''));
      if (!(res && res.success)) throw new Error('Admin requests unavailable');
      const rows = res.data || [];
      body.replaceChildren();
      if (!rows.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 6;
        td.style.cssText = 'padding:20px; text-align:center; color:var(--text-muted);';
        td.textContent = t.subscription_admin_empty;
        tr.appendChild(td);
        body.appendChild(tr);
        return true;
      }
      rows.forEach(function (r) {
        const tr = document.createElement('tr');
        const user = r.userId && typeof r.userId === 'object' ? (r.userId.username + ' / ' + r.userId.email) : String(r.userId);
        const cells = [user, r.tier, r.billingPeriod, r.paymentMethod + (r.paymentReference ? ' • ' + r.paymentReference : ''), r.status];
        cells.forEach(function (v) {
          const td = document.createElement('td');
          td.style.padding = '10px';
          td.textContent = String(v || '—');
          tr.appendChild(td);
        });
        const actions = document.createElement('td');
        actions.style.padding = '10px';
        if (r.status === 'pending') {
          const ok = document.createElement('button');
          ok.className = 'btn btn-primary btn-sm';
          ok.textContent = t.subscription_action_approve;
          ok.addEventListener('click', function () {
            reviewSubscriptionRequest(r._id, 'approve', [ok, no]);
          });
          const no = document.createElement('button');
          no.className = 'btn btn-secondary btn-sm';
          no.style.marginInlineStart = '6px';
          no.textContent = t.subscription_action_reject;
          no.addEventListener('click', function () {
            reviewSubscriptionRequest(r._id, 'reject', [ok, no]);
          });
          actions.append(ok, no);
        } else {
          actions.textContent = '—';
        }
        tr.appendChild(actions);
        body.appendChild(tr);
      });
      return true;
    } catch (e) {
      console.error('loadAdminSubs_error', e);
      body.replaceChildren();
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.style.cssText = 'padding:20px; text-align:center; color:var(--red);';
      td.textContent = t.subscription_list_error + ' ';
      const retry = document.createElement('button');
      retry.className = 'btn btn-sm btn-secondary';
      retry.type = 'button';
      retry.textContent = t.feedback_retry;
      retry.addEventListener('click', () => loadAdminSubs());
      td.appendChild(retry);
      tr.appendChild(td);
      body.appendChild(tr);
      return false;
    }
  }

  // D08c: approve + reject share ONE lock per request id — an approve/reject
  // race sends a single PUT. A 409 means another review already landed:
  // report the conflict and reconcile via GET, never re-PUT. A 500 may have
  // persisted the review server-side: report it, reconcile read-only, and
  // NEVER auto-retry the approval. UI-only: activation atomicity untouched.
  async function reviewSubscriptionRequest(id, action, buttons) {
    const t = translations[currentLanguage] || translations.en;
    const controls = Array.isArray(buttons) ? buttons : [];
    const previous = controls.map((b) => b.disabled);
    controls.forEach((b) => { b.disabled = true; });
    try {
      await withEntityLock(`subscription-request:${id}`, id, async () => {
        try {
          const resp = await dashboardRequest('/api/subscriptions/requests/' + id, { method: 'PUT', body: JSON.stringify({ action }) }, { operation: 'mutation' });
          if (resp && resp.success) {
            await loadAdminSubs();
          } else {
            alert((resp && resp.message) || t.subscription_action_error);
          }
        } catch (err) {
          console.error('subscription_review_error', err);
          if (err && err.status === 409) {
            alert(t.subscription_review_conflict);
            await loadAdminSubs();
          } else {
            alert((err && err.message) || t.subscription_action_error);
            await loadAdminSubs();
          }
        }
      });
    } finally {
      controls.forEach((b, i) => { b.disabled = previous[i]; });
    }
  }

  document.getElementById('adminSubsRefreshBtn')?.addEventListener('click', loadAdminSubs);
  document.getElementById('adminSubsStatusFilter')?.addEventListener('change', loadAdminSubs);

  const _origCheckAuthAndLoad = checkAuthAndLoad;
  checkAuthAndLoad = async function () {
    await _origCheckAuthAndLoad();
    intendedPlanTier = paidTiers.has(currentUser?.intendedTier) ? currentUser.intendedTier : null;
    if (currentUser && !intendedPlanTier) {
      try {
        const pending = localStorage.getItem('zainbot_pending_plan');
        const time = Number(localStorage.getItem('zainbot_pending_plan_time'));
        if (paidTiers.has(pending) && time > 0 && Date.now() - time < 60 * 60 * 1000) intendedPlanTier = pending;
      } catch (e) { /* Storage may be disabled. */ }
    }
    try {
      localStorage.removeItem('zainbot_pending_plan');
      localStorage.removeItem('zainbot_pending_plan_time');
    } catch (e) { /* Storage may be disabled. */ }
    if (!planManuallyChosen) selectedPlanTier = intendedPlanTier;
    paintSelectedPlan();
    refreshSubscriptionMeta();
    loadMySubscriptionRequests();
  };

  // Initialize and Boot System
  // F05: council inits on first tab entry (lazy); nothing council at boot.
  checkAuthAndLoad();
  applyLanguage(currentLanguage);

})();
