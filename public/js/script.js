/* ===== ZAINBOT AI — Landing Page Script ===== */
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

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ===== NAVBAR SCROLL EFFECT ===== */
  const navbar = document.getElementById('navbar');
  let lastScroll = 0;

  function handleNavScroll() {
    const scrolled = window.scrollY > 20;
    navbar.classList.toggle('scrolled', scrolled);
  }
  window.addEventListener('scroll', handleNavScroll, { passive: true });

  /* ===== MOBILE MENU ===== */
  const hamburger = document.getElementById('hamburger');
  const navLinks = document.getElementById('navLinks');

  hamburger.addEventListener('click', () => {
    const isOpen = navLinks.classList.toggle('mobile-open');
    hamburger.classList.toggle('open', isOpen);
    hamburger.setAttribute('aria-expanded', isOpen);
  });

  navLinks.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => {
      navLinks.classList.remove('mobile-open');
      hamburger.classList.remove('open');
      hamburger.setAttribute('aria-expanded', 'false');
    });
  });

  /* ===== SMOOTH SCROLL ===== */
  document.querySelectorAll('a[href^="#"]').forEach(link => {
    link.addEventListener('click', (e) => {
      const targetId = link.getAttribute('href');
      if (targetId === '#') return;
      const target = document.querySelector(targetId);
      if (target) {
        e.preventDefault();
        const offset = navbar.offsetHeight + 10;
        const top = target.getBoundingClientRect().top + window.scrollY - offset;
        window.scrollTo({ top, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
      }
    });
  });

  /* ===== SCROLL REVEAL ===== */
  const revealElements = document.querySelectorAll('.reveal');
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -60px 0px' });

  revealElements.forEach(el => revealObserver.observe(el));

  /* ===== HERO MOUSE PARALLAX ===== */
  const heroVisual = document.getElementById('heroVisual');
  if (heroVisual && !prefersReducedMotion) {
    const floatingCards = heroVisual.querySelectorAll('.floating-card');
    const orbs = heroVisual.querySelectorAll('.ai-orb');
    const dashboard = heroVisual.querySelector('.dashboard-card');

    heroVisual.addEventListener('mousemove', (e) => {
      const rect = heroVisual.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;

      floatingCards.forEach(card => {
        const depth = parseFloat(card.dataset.depth) || 1;
        card.style.transform = `translate(${x * depth * 12}px, ${y * depth * 12}px)`;
      });

      if (dashboard) {
        dashboard.style.transform = `translate(${x * 8}px, ${y * 8}px) rotateY(${x * 3}deg) rotateX(${-y * 3}deg)`;
      }
    });

    heroVisual.addEventListener('mouseleave', () => {
      floatingCards.forEach(card => { card.style.transform = ''; });
      if (dashboard) dashboard.style.transform = '';
    });
  }

  /* ===== AI CHAT DEMO ===== */
  const demoChatBody = document.getElementById('demoChatBody');
  const demoChatForm = document.getElementById('demoChatForm');
  const demoChatInput = document.getElementById('demoChatInput');
  const promptChips = document.querySelectorAll('.prompt-chip');

  const aiResponses = [
    {
      triggers: ['where is my order', 'track', 'order status', 'delivery', 'my order', 'shipped', 'package'],
      response: 'I can help with order updates. In a connected workspace, the agent checks the information you provide and guides the customer to the next step.'
    },
    {
      triggers: ['pricing', 'price', 'cost', 'plan', 'how much', 'subscription', 'billing'],
      response: 'The current workspace starts on the free plan. Your available quota and any enabled features are always visible from the account menu in the dashboard.'
    },
    {
      triggers: ['book', 'appointment', 'schedule', 'meeting', 'demo', 'call'],
      response: 'This is a chat preview, so I cannot see real appointment availability. In your workspace, add your booking details before testing a booking conversation.'
    },
    {
      triggers: ['hello', 'hi', 'hey', 'greetings', 'good morning', 'good afternoon'],
      response: "Hello! 👋 I'm ZainBot AI, your virtual assistant. I can help with orders, pricing, appointments, product questions, and more. What can I do for you today?"
    },
    {
      triggers: ['refund', 'return', 'cancel', 'money back', 'exchange'],
      response: 'This preview has no store return policy or order data. A business can add its own return guidance to its agent before answering customers.'
    },
    {
      triggers: ['thank', 'thanks', 'great', 'awesome', 'perfect', 'amazing'],
      response: "You're welcome! 😊 Is there another question you'd like to try in this chat preview?"
    }
  ];

  const defaultResponse = {
    response: "I'm here to help with orders, pricing, appointments, and product questions. Could you tell me a bit more about what you need? You can also try one of the suggested prompts below. 😊"
  };

  let demoHistory = [];

  // Real AI answer from the platform. Falls back to canned samples when the
  // live demo is disabled, rate-limited, or temporarily unavailable — and the
  // fallback bubble is LABELLED as a sample reply, never passed off as live.
  async function requestLiveDemoReply(message) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch('/api/landing-demo/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: message,
          lang: currentLang,
          history: demoHistory.slice(-8)
        }),
        signal: controller.signal
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !data.success || !data.reply) return null;
      return { reply: data.reply };
    } catch (err) {
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  const aiResponsesAr = [
    {
      triggers: ['طلب', 'طلبي', 'تتبع', 'شحن', 'توصيل', 'فين طلب'],
      response: 'أقدر أساعدك في متابعة الطلبات. في مساحة العمل المربوطة، الوكيل بيراجع البيانات المتاحة ويرشد العميل للخطوة الجاية.'
    },
    {
      triggers: ['سعر', 'أسعار', 'باقة', 'باقات', 'اشتراك', 'بكام', 'تكلفة'],
      response: 'مساحة العمل بتبدأ بالخطة المجانية. الاستهلاك المتاح وأي مزايا مفعلة ظاهرين دايمًا من قايمة الحساب في لوحة التحكم.'
    },
    {
      triggers: ['احجز', 'حجز', 'موعد', 'ميعاد', 'مقابلة'],
      response: 'دي معاينة دردشة ومفيش عندي مواعيد حقيقية متاحة. تقدر تضيف تفاصيل الحجز في مساحة عملك قبل ما تختبر محادثة حجز.'
    },
    {
      triggers: ['سلام', 'صباح', 'مساء', 'أهلا', 'اهلا', 'ازيك', 'مرحبا'],
      response: 'أهلًا بيك! 👋 أنا مساعد زين بوت. أقدر أساعدك في الطلبات والأسعار والحجوزات وأسئلة المنتجات. تحب أساعدك في إيه النهاردة؟'
    },
    {
      triggers: ['استرجاع', 'مرتجع', 'إلغاء', 'الغاء', 'استرداد'],
      response: 'المعاينة دي مش مرتبطة بسياسة استرجاع أو بيانات طلبات. تقدر تضيف سياسة نشاطك للوكيل قبل ما يرد على العملاء.'
    },
    {
      triggers: ['شكرا', 'متشكر', 'ممتاز', 'جميل', 'رائع', 'تمام'],
      response: 'العفو! 😊 في سؤال تاني تحب تجربه في معاينة الدردشة؟'
    }
  ];

  const defaultResponseAr = {
    response: 'أنا هنا للمساعدة في الطلبات والأسعار والحجوزات وأسئلة المنتجات. ممكن توضحلي أكتر محتاج إيه؟ أو جرب واحد من الاقتراحات تحت. 😊'
  };

  function getAIResponse(message) {
    if (currentLang === 'ar') {
      const msg = message.trim();
      for (const item of aiResponsesAr) {
        if (item.triggers.some(trigger => msg.includes(trigger))) {
          return item;
        }
      }
      return defaultResponseAr;
    }
    const msg = message.toLowerCase().trim();
    for (const item of aiResponses) {
      if (item.triggers.some(trigger => msg.includes(trigger))) {
        return item;
      }
    }
    return defaultResponse;
  }

  // The preview supports a small, literal-text formatting subset for replies.
  // Build text nodes, not HTML, and leave unmatched or user-written markers as text.
  function renderDemoReplyText(bubble, text) {
    const value = String(text);
    const pattern = /(^|[^*\\])\*\*([^*\n]+)\*\*(?!\*)/g;
    let cursor = 0;
    for (const match of value.matchAll(pattern)) {
      if (!match[2].trim()) continue;
      const start = match.index + match[1].length;
      if (start > cursor) bubble.appendChild(document.createTextNode(value.slice(cursor, start)));
      const strong = document.createElement('strong');
      strong.textContent = match[2];
      bubble.appendChild(strong);
      cursor = match.index + match[0].length;
    }
    if (cursor < value.length) bubble.appendChild(document.createTextNode(value.slice(cursor)));
  }

  function appendMessage(text, type) {
    const msgEl = document.createElement('div');
    msgEl.className = `demo-msg demo-msg-${type}`;

    if (type === 'in') {
      const avatar = document.createElement('div');
      avatar.className = 'msg-avatar-sm';
      avatar.innerHTML = '<i class="fas fa-user"></i>';
      msgEl.appendChild(avatar);
    } else {
      const avatar = document.createElement('div');
      avatar.className = 'msg-avatar-sm';
      avatar.innerHTML = '<i class="fas fa-robot"></i>';
      msgEl.appendChild(avatar);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.style.whiteSpace = 'pre-line';
    if (type === 'out') renderDemoReplyText(bubble, text);
    else bubble.textContent = text;
    msgEl.appendChild(bubble);

    demoChatBody.appendChild(msgEl);
    demoChatBody.scrollTop = demoChatBody.scrollHeight;
  }

  function showTyping() {
    const typingEl = document.createElement('div');
    typingEl.className = 'demo-typing';
    typingEl.id = 'demoTyping';

    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar-sm';
    avatar.innerHTML = '<i class="fas fa-robot"></i>';
    typingEl.appendChild(avatar);

    const bubble = document.createElement('div');
    bubble.className = 'typing-bubble';
    bubble.innerHTML = '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>';
    typingEl.appendChild(bubble);

    demoChatBody.appendChild(typingEl);
    demoChatBody.scrollTop = demoChatBody.scrollHeight;
  }

  function removeTyping() {
    const typing = document.getElementById('demoTyping');
    if (typing) typing.remove();
  }

  let isResponding = false;

  async function handleUserMessage(message) {
    if (isResponding || !message.trim()) return;
    isResponding = true;

    appendMessage(message, 'in');
    showTyping();

    const startedAt = Date.now();
    let liveResult = null;
    try {
      liveResult = await requestLiveDemoReply(message);
    } catch (err) {
      liveResult = null;
    }

    // Keep the typing indicator on screen briefly for a natural rhythm.
    const minDelay = 900;
    const elapsed = Date.now() - startedAt;
    if (elapsed < minDelay) {
      await new Promise(resolve => setTimeout(resolve, minDelay - elapsed));
    }

    removeTyping();

    if (liveResult && liveResult.reply) {
      appendMessage(liveResult.reply, 'out');
      demoHistory.push({ role: 'user', content: message });
      demoHistory.push({ role: 'assistant', content: liveResult.reply });
      if (demoHistory.length > 12) demoHistory = demoHistory.slice(-12);
    } else {
      const aiResult = getAIResponse(message);
      // صدق المعاينة: رد العينة الجاهز يُوسم بوضوح ولا يُقدَّم كرد حي.
      const sampleNote = currentLang === 'ar'
        ? '\n\n— رد عينة جاهز: المعاينة الحية غير متاحة الآن.'
        : '\n\n— Sample reply: the live preview is unavailable right now.';
      appendMessage(aiResult.response + sampleNote, 'out');
    }

    isResponding = false;
  }

  // Prompt chips
  promptChips.forEach(chip => {
    chip.addEventListener('click', () => {
      const prompt = (currentLang === 'ar' && chip.dataset.promptAr) ? chip.dataset.promptAr : chip.dataset.prompt;
      handleUserMessage(prompt);
    });
  });

  // Chat form
  demoChatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const message = demoChatInput.value.trim();
    if (!message) return;
    handleUserMessage(message);
    demoChatInput.value = '';
  });

  /* ===== BACK TO TOP ===== */
  const backToTop = document.getElementById('backToTop');

  function handleBackToTop() {
    if (window.scrollY > 500) {
      backToTop.classList.add('visible');
    } else {
      backToTop.classList.remove('visible');
    }
  }
  window.addEventListener('scroll', handleBackToTop, { passive: true });

  backToTop.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  });

  /* ===== BENTO TOGGLE INTERACTION ===== */
  const bentoToggle = document.querySelector('.bento-ai-toggle .toggle-switch');
  if (bentoToggle) {
    bentoToggle.addEventListener('click', () => {
      bentoToggle.classList.toggle('active');
    });
  }

  /* ===== MULTI-LANGUAGE (i18n) SYSTEM ===== */
  const langTranslations = {
    en: {
      nav_product: 'Product',
      nav_solutions: 'Solutions',
      nav_integrations: 'Integrations',
      nav_pricing: 'Pricing',
      nav_resources: 'Chat demo',
      nav_signin: 'Sign in',
      nav_start_free: 'Start free',
      hero_pill: '<span class="pill-dot"></span>New workspace experience <i class="fas fa-arrow-right"></i>',
      hero_title: 'Reply to customers smarter, <span class="gradient-text">in one workspace</span>',
      hero_subtitle: 'Build an AI assistant for your business, train it on your information, and try its replies before connecting channels. Manage conversations with your team in one dashboard.',
      hero_btn_primary: 'Create your AI assistant for free <i class="fas fa-arrow-right"></i>',
      hero_btn_secondary: '<i class="fas fa-comments"></i> Try the chat preview',
      hero_proof: 'Start free, no credit card required',
      hero_chat_status: 'Workspace preview',
      hero_chat_customer_one: 'Do you have this in size M?',
      hero_chat_bot: 'Yes, it is available in medium. Would you like me to help you place an order?',
      hero_chat_customer_two: 'That is great. Yes, please.',
      hero_chat_input: 'Type a message...',
      hero_floating_one: 'Follow-up',
      hero_floating_one_label: 'ready to automate',
      hero_floating_two: 'Always ready',
      hero_floating_three: 'Workspace view',
      hero_floating_three_value: 'Illustration',
      bento_card2_ready: 'Ready',
      metric_value_conversations: 'Conversations',
      metric_value_channels: 'Channels',
      metric_value_orders: 'Orders',
      metric_value_quota: 'Quota',
      metric_stat_value_live: 'Live',
      metric_stat_value_ready: 'Ready',
      metric_stat_value_account: 'Account',
      bento_card2_accuracy: 'Based on your training',
      bento_card5_convs: 'Conversations',
      bento_card5_resolved: 'Useful signals',
      metric_lbl_response: 'See every customer conversation',
      metric_lbl_leads: 'Check connection status',
      metric_lbl_sat: 'Track orders and bookings',
      metric_lbl_coverage: 'Know what is available',
      metric_stat_lbl_resp: 'Conversations',
      metric_stat_lbl_res: 'Connections',
      metric_stat_lbl_sat: 'Usage',
      cta_desc: 'Start with the free plan, prepare your assistant and test its replies. Connect channels when ready. No credit card required.',
      demo_eyebrow: 'Try it live',
      demo_title: 'Meet your new <span class="gradient-text">AI teammate</span>',
      demo_desc: 'Try the interactive chat preview. Replies may be AI-generated or sample responses when the live demo is unavailable; no store is connected.',
      demo_bot_name: 'ZainBot Assistant',
      demo_bot_status: 'Chat preview',
      demo_conf_label: 'Reply context',
      demo_welcome_msg: 'Welcome. This is a safe preview of how an agent can guide a customer conversation.',
      demo_chip1: '<i class="fas fa-box"></i> Ask about an order',
      demo_chip2: '<i class="fas fa-tag"></i> Ask about pricing',
      demo_chip3: '<i class="fas fa-calendar-check"></i> Book an appointment',
      demo_input_placeholder: 'Type your message...',
      aria_main_navigation: 'Main navigation',
      aria_toggle_language: 'Change language',
      aria_toggle_menu: 'Toggle menu',
      aria_demo_input: 'Type your message',
      aria_send_message: 'Send message',
      aria_back_to_top: 'Back to top',
      aria_social_facebook: 'ZainBot on Facebook (opens in a new tab)',
      aria_social_youtube: 'ZainBot on YouTube (opens in a new tab)',
      aria_billing_period: 'Billing period',
      bento_eyebrow: 'Platform',
      bento_title: 'One AI brain. <span class="gradient-text">Every customer channel.</span>',
      bento_desc: 'Bring customer conversations into one workspace where your team can reply, automate, and follow up.',
      bento_card1_title: 'Unified inbox',
      bento_card1_desc: 'Keep incoming messages from your connected channels in one clear place.',
      bento_card1_msg1: 'Hi! Is the navy blazer still available?',
      bento_card1_msg2: 'Do you ship to Singapore?',
      bento_card1_msg3: 'My order arrived — thank you!',
      bento_card1_visitor: 'Website visitor',
      bento_card1_msg4: 'What are your business hours?',
      bento_card2_title: 'Smart AI replies',
      bento_card2_desc: 'Configure replies with the information and rules that matter to your business.',
      bento_card2_toggle: 'AI auto-reply',
      bento_card2_suggested: 'Suggested: “We have it in stock. Would you like help completing your order?”',
      bento_card3_title: 'Follow-up workflow',
      bento_card3_desc: 'Organize conversations so your team knows the next useful action.',
      bento_card3_new: 'New conversations',
      bento_card3_qualified: 'Needs follow-up',
      bento_card3_closed: 'Completed',
      bento_card4_title: 'Human handoff',
      bento_card4_desc: 'Pass a conversation to your team whenever a human response is needed.',
      bento_card4_ai: 'AI',
      bento_card4_agent: 'Team member',
      bento_card4_status: '<span class="handoff-indicator"></span>Handoff when your team is needed',
      bento_card5_title: 'Workspace insights',
      bento_card5_desc: 'Review the conversation and workspace signals that matter to your team.',
      bento_card5_live: 'Preview',
      bento_card6_title: 'AI Idea Council & Stress Testing',
      bento_card6_desc: '8 specialized AI critics simulate skeptical customers, auditors, and competitors to stress-test your business ideas, find fatal flaws, and build a 7-day MVP plan before investing capital or writing code.',
      bento_card6_badge1: 'Cold Customer',
      bento_card6_badge2: 'Harsh Auditor',
      bento_card6_badge3: 'Vicious Competitor',
      bento_card6_badge4: 'Live Market Research',
      bento_card6_badge5: 'Dynamic Truth Board',
      bento_card7_title: 'Zain Assistant: ask your business anything',
      bento_card7_desc: 'Beyond answering your customers, ZainBot answers you. Ask in plain Arabic or English (how much did we sell today, which products are running low, what orders need follow-up) and get answers computed from your actual sales, expenses, orders, customers and bookings. Set reminders that reach you in the dashboard and on your connected notification channels. It works even before you connect an AI key, and gets smarter once you do.',
      bento_card7_badge1: 'Answers from your real data',
      bento_card7_badge2: 'Arabic & English',
      bento_card7_badge3: 'Smart reminders',
      bento_card7_badge4: 'No AI key required to start',
      bento_card8_title: 'Your storefront, ready to sell',
      bento_card8_desc: 'Create your store from the dashboard, add products with price and stock, and share one public store link. Customers check out with cash on delivery or send their order on WhatsApp, and storefront orders appear in your dashboard.',
      bento_card8_badge1: 'Your own public store link',
      bento_card8_badge2: 'Cart & checkout',
      bento_card8_badge3: 'Cash on delivery',
      bento_card8_badge4: 'Order via WhatsApp',
      bento_card9_title: 'Bookings and owner alerts',
      bento_card9_desc: 'Manage bookings from your dashboard, keep track of expenses and suppliers, and once you connect your notification channels, receive the alerts that matter on your own WhatsApp or Telegram.',
      bento_card9_badge1: 'Booking management',
      bento_card9_badge2: 'Expense & supplier tracking',
      bento_card9_badge3: 'WhatsApp alerts',
      bento_card9_badge4: 'Telegram alerts',
      workflow_eyebrow: 'How it works',
      workflow_title: 'From message to <span class="gradient-text">momentum.</span>',
      workflow_desc: 'Set up your workspace in clear steps and keep the control in your hands.',
      workflow_step1_title: 'Create and train your assistant',
      workflow_step1_desc: 'Add your business details, FAQs and guidance to prepare your assistant.',
      workflow_step2_title: 'Test and refine',
      workflow_step2_desc: 'Try a reply in your dashboard and adjust your training if needed.',
      workflow_step3_title: 'Connect a channel when ready',
      workflow_step3_desc: 'After reviewing replies, connect customer channels when you are ready; you can leave this step for later.',
      int_eyebrow: 'Channels',
      int_title: 'Meet customers where they <span class="gradient-text">already are.</span>',
      int_desc: 'Explore customer channels in your workspace. Import Shopify and WooCommerce catalogs manually using read-only API credentials.',
      int_connected: 'Ready to connect',
      int_available: 'Available',
      int_manual_import: 'Manual import',
      int_owner_alerts: 'Owner alerts',
      int_webchat: 'Website chat',
      metrics_eyebrow: 'Workspace',
      metrics_title: 'Less waiting. <span class="gradient-text">More clarity.</span>',
      metrics_desc: 'Keep the conversations, channels, orders, and usage that matter to your team in one clear workspace.',
      metric_panel_title: 'Workspace overview',
      metric_panel_live: 'Preview',
      pricing_eyebrow: 'Pricing',
      pricing_title: 'Flexible plans that <span class="gradient-text">scale with you.</span>',
      pricing_desc: 'Start free, upgrade when you need more power, and scale seamlessly as your business grows.',
      pricing_billing_monthly: 'Monthly',
      pricing_billing_yearly: 'Yearly',
      pricing_billing_save: 'Save 2 months',
      pricing_period_yearly: 'EGP/yr (save 2 mo)',
      scroll_hint: 'Scroll to explore',
      aria_logo_home: 'ZainBot home',
      aria_social_x: 'X (Twitter)',
      aria_social_linkedin: 'LinkedIn',
      aria_social_github: 'GitHub',
      aria_social_youtube: 'YouTube',
      plan_free_title: 'Free',
      plan_free_price: '0',
      plan_free_period: 'EGP/mo',
      plan_free_desc: 'Perfect for testing, personal projects, and small stores starting out.',
      plan_free_f1: '<i class="fas fa-check"></i> 1 AI agent',
      plan_free_f2: '<i class="fas fa-check"></i> 25 messages/day (250/mo)',
      plan_free_f3: '<i class="fas fa-check"></i> All Agent Skills + up to 3 Agent Tools',
      plan_free_f4: '<i class="fas fa-check"></i> 1 Notification recipient (WhatsApp or Telegram)',
      plan_free_f5: '<i class="fas fa-check"></i> Basic analytics & order tracking',
      plan_free_f6: '<i class="fas fa-check"></i> 3 Idea Council evaluations / mo',
      plan_free_f7: '<i class="fas fa-check"></i> 1 store (50 products), 2 employees, 1 WhatsApp number, 30 assistant messages/day',
      plan_free_btn: 'Start free',
      growth_tab_1: 'Starter',
      growth_tab_2: 'Plus',
      growth_tab_3: 'Pro',
      growth_compare_title: 'Compare Growth plans',
      growth_compare_plan: 'Plan',
      growth_compare_price: 'Price',
      growth_compare_agents: 'Agents',
      growth_compare_messages: 'Messages',
      plan_growth_popular: 'Recommended for growth',
      plan_growth_title: 'Growth Starter',
      plan_growth_price: '199',
      plan_growth_period: 'EGP/mo',
      plan_growth_desc: 'For growing stores and businesses wanting automated customer engagement.',
      plan_growth_f1: '<i class="fas fa-check"></i> Up to 5 AI agents',
      plan_growth_f2: '<i class="fas fa-check"></i> 1,000 monthly cloud messages',
      plan_growth_f3: '<i class="fas fa-check"></i> Unlimited Agent Tools & Skills (Bookings, Orders, Sales, Classification)',
      plan_growth_f4: '<i class="fas fa-check"></i> Multi-channel instant alerts (multiple WhatsApp & Telegram)',
      plan_growth_f5: '<i class="fas fa-check"></i> Fail-safe backup API key failover',
      plan_growth_f6: '<i class="fas fa-check"></i> Priority customer support',
      plan_growth_f7: '<i class="fas fa-check"></i> 10 Idea Council evaluations / mo + Live Web Research & 3 Defense Rounds',
      plan_growth_btn: 'Create account to request',
      plan_growth2_title: 'Growth Plus',
      plan_growth2_price: '499',
      plan_growth2_period: 'EGP/mo',
      plan_growth2_desc: 'For scaling stores with higher chat volume and more agents.',
      plan_growth2_f1: '<i class="fas fa-check"></i> Up to 15 AI agents',
      plan_growth2_f2: '<i class="fas fa-check"></i> 10,000 monthly cloud messages',
      plan_growth2_f3: '<i class="fas fa-check"></i> Unlimited Agent Tools & Skills (Bookings, Orders, Sales, Classification)',
      plan_growth2_f4: '<i class="fas fa-check"></i> Multi-channel instant alerts (multiple WhatsApp & Telegram)',
      plan_growth2_f5: '<i class="fas fa-check"></i> Fail-safe backup API key failover',
      plan_growth2_f6: '<i class="fas fa-check"></i> Priority customer support',
      plan_growth2_f7: '<i class="fas fa-check"></i> 30 Idea Council evaluations / mo + Live Web Research & 3 Defense Rounds',
      plan_growth2_btn: 'Create account to request',
      plan_growth3_title: 'Growth Pro',
      plan_growth3_price: '999',
      plan_growth3_period: 'EGP/mo',
      plan_growth3_desc: 'For established businesses with high-volume automation needs.',
      plan_growth3_f1: '<i class="fas fa-check"></i> Up to 50 AI agents',
      plan_growth3_f2: '<i class="fas fa-check"></i> 50,000 monthly cloud messages',
      plan_growth3_f3: '<i class="fas fa-check"></i> Unlimited Agent Tools & Skills (Bookings, Orders, Sales, Classification)',
      plan_growth3_f4: '<i class="fas fa-check"></i> Multi-channel instant alerts (multiple WhatsApp & Telegram)',
      plan_growth3_f5: '<i class="fas fa-check"></i> Fail-safe backup API key failover',
      plan_growth3_f6: '<i class="fas fa-check"></i> Priority customer support',
      plan_growth3_f7: '<i class="fas fa-check"></i> 100 Idea Council evaluations / mo + Live Web Research & 3 Defense Rounds',
      plan_growth3_btn: 'Create account to request',
      pricing_payment_title: 'Manual activation — pay with Instapay or cash wallet',
      pricing_payment_desc: 'Paid plans require manual activation. Create an account, then review payment instructions in Settings & Billing before paying. Selecting a plan here does not activate it.',
      pricing_payment_whatsapp: 'Ask about plans on WhatsApp',
      pricing_payment_methods: 'We accept: Instapay • Vodafone Cash • Orange Money • Etisalat Cash',
      plan_scale_title: 'Enterprise / Scale',
      plan_scale_price: '4999',
      plan_scale_period: 'EGP/mo',
      plan_scale_desc: 'For high-volume operations, larger teams, and established brands.',
      plan_scale_f1: '<i class="fas fa-check"></i> Unlimited AI agents',
      plan_scale_f2: '<i class="fas fa-check"></i> High-volume conversation capacity',
      plan_scale_f3: '<i class="fas fa-check"></i> Unlimited Tools, Skills, and Multi-Recipient Alerts',
      plan_scale_f4: '<i class="fas fa-check"></i> Full API & Webhook integrations',
      plan_scale_f5: '<i class="fas fa-check"></i> Manage agents and integrations from one dashboard',
      plan_scale_f6: '<i class="fas fa-check"></i> Manual subscription activation and plan review',
      plan_scale_f7: '<i class="fas fa-check"></i> High-volume Idea Council evaluations + Deep Market Research & Custom Personas',
      plan_scale_btn: 'Create account to request',
      cta_title: 'Ready to make every <span class="gradient-text">conversation count?</span>',
      cta_btn: 'Start building for free <i class="fas fa-arrow-right"></i>',
      faq_eyebrow: "FAQ",
      faq_title: "Common questions",
      faq_q1: "What is ZainBot?",
      faq_a1: "ZainBot is an AI customer-conversation workspace for small businesses, built for Arabic and English. You build AI agents that answer customers, train them on your own information, and manage conversations, orders and bookings from one dashboard.",
      faq_q2: "Which channels does it work with?",
      faq_a2: "WhatsApp, Facebook, Instagram, Telegram and a chat widget for your website. Messages from the connected channels arrive in one inbox.",
      faq_q3: "Is there a free plan?",
      faq_a3: "Yes. The free plan costs 0 EGP and needs no credit card. It includes 1 AI agent, 25 messages per day (250 per month) and up to 3 agent tools. Paid plans add more agents, more messages and more alerts; see the pricing section above.",
      faq_q4: "Can a person take over from the AI?",
      faq_a4: "Yes. Conversations can be handed off to a human, and a follow-up workflow keeps track of what needs a reply next.",
      faq_q5: "Can I import my Shopify or WooCommerce products?",
      faq_a5: "Yes, you can import a Shopify or WooCommerce catalog manually. The import is read-only: it reads your products and does not change your store.",
      faq_q6: "Does ZainBot have an API?",
      faq_a6: "ZainBot is used mainly through its web dashboard. Developer integrations such as outbound webhooks are in the dashboard and the top plan lists API and webhook integrations. There is no public API documentation, and nothing that lets an AI agent act on a merchant's account.",
      faq_q7: "Can I open an online store with ZainBot?",
      faq_a7: "Yes. On the Store page of the dashboard you create a store with a name and link, choose a template and branding, and add products with price, stock and images. Customers get a public store page with a cart and checkout. They pay cash on delivery or send the order on WhatsApp to confirm it and pay by wallet or InstaPay, and the order appears in your dashboard. The free plan includes 1 store and up to 50 products.",
      cta_note: 'No credit card required. Start from your workspace.',
      footer_desc: 'Bring customer conversations into one workspace and give your team a clearer way to respond and follow up.',
      footer_col_product: 'Product',
      footer_link_features: 'Features',
      footer_link_integrations: 'Channels',
      footer_link_pricing: 'Plan',
      footer_link_demo: 'Preview',
      footer_link_changelog: 'Updates',
      footer_col_solutions: 'Workspace',
      footer_link_workflow: 'How it works',
      footer_link_ecommerce: 'E-commerce',
      footer_link_saas: 'Service teams',
      footer_link_healthcare: 'Appointments',
      footer_link_education: 'Education',
      footer_col_resources: 'Resources',
      footer_link_docs: 'Getting started guide',
      footer_link_api: 'Developer tools',
      footer_link_blog: 'Product notes',
      footer_link_help: 'First conversation guide',
      footer_link_register: 'Create account',
      footer_link_signin: 'Sign in',
      footer_link_community: 'Community',
      footer_col_company: 'ZainBot',
      footer_link_about: 'About',
      footer_link_careers: 'Careers',
      footer_link_contact: 'Contact',
      footer_link_privacy: 'Privacy',
      footer_link_terms: 'Terms',
      footer_rights: '© 2026 ZainBot. All rights reserved.',
      footer_made: 'Built for teams that value clear customer conversations.'
    },
    ar: {
      nav_product: 'المنتج',
      nav_solutions: 'الحلول',
      nav_integrations: 'الربط الخارجي',
      nav_pricing: 'الأسعار',
      nav_resources: 'تجربة الدردشة',
      nav_signin: 'تسجيل الدخول',
      nav_start_free: 'ابدأ مجاناً',
      hero_pill: '<span class="pill-dot"></span>تجربة مساحة عمل جديدة <i class="fas fa-arrow-left"></i>',
      hero_title: 'ردّ على عملائك بذكاء، <span class="gradient-text">من مكان واحد</span>',
      hero_subtitle: 'أنشئ مساعدًا ذكيًا لنشاطك، درّبه على معلوماتك، وجرّب ردوده قبل ربط قنواتك. تابع المحادثات مع فريقك من لوحة واحدة.',
      hero_btn_primary: 'أنشئ مساعدك مجانًا <i class="fas fa-arrow-left"></i>',
      hero_btn_secondary: '<i class="fas fa-comments"></i> جرّب مثال الدردشة',
      hero_proof: 'ابدأ مجانًا دون بطاقة بنكية',
      hero_chat_status: 'نموذج لمساحة العمل',
      hero_chat_customer_one: 'هل يتوفر هذا المنتج بالمقاس المتوسط؟',
      hero_chat_bot: 'نعم، المقاس المتوسط متاح. هل ترغب أن أساعدك في إتمام الطلب؟',
      hero_chat_customer_two: 'ممتاز، نعم من فضلك.',
      hero_chat_input: 'اكتب رسالة...',
      hero_floating_one: 'متابعة',
      hero_floating_one_label: 'جاهزة للأتمتة',
      hero_floating_two: 'جاهز دائمًا',
      hero_floating_three: 'عرض مساحة العمل',
      hero_floating_three_value: 'رسم توضيحي',
      bento_card2_ready: 'جاهز',
      metric_value_conversations: 'المحادثات',
      metric_value_channels: 'القنوات',
      metric_value_orders: 'الطلبات',
      metric_value_quota: 'الاستهلاك',
      metric_stat_value_live: 'مباشر',
      metric_stat_value_ready: 'جاهز',
      metric_stat_value_account: 'الحساب',
      bento_card2_accuracy: 'بناءً على تدريبك',
      bento_card5_convs: 'المحادثات',
      bento_card5_resolved: 'مؤشرات مفيدة',
      metric_lbl_response: 'اطّلع على كل محادثات العملاء',
      metric_lbl_leads: 'تحقق من حالة القنوات',
      metric_lbl_sat: 'تابع الطلبات والحجوزات',
      metric_lbl_coverage: 'اعرف المتاح في حسابك',
      metric_stat_lbl_resp: 'المحادثات',
      metric_stat_lbl_res: 'القنوات',
      metric_stat_lbl_sat: 'الاستهلاك',
      cta_desc: 'ابدأ بالخطة المجانية وجهّز مساعدك وجرّب ردوده. اربط القنوات لما تكون جاهز، من غير بطاقة دفع.',
      demo_eyebrow: 'جرّب المثال',
      demo_title: 'تعرّف على <span class="gradient-text">زميلك الذكي</span>',
      demo_desc: 'جرّب معاينة الدردشة التفاعلية. الردود قد تكون من الذكاء الاصطناعي أو أمثلة جاهزة عند تعذّر التجربة المباشرة؛ لا يوجد متجر مربوط.',
      demo_bot_name: 'مساعد زين بوت',
      demo_bot_status: 'معاينة الدردشة',
      demo_conf_label: 'سياق الرد',
      demo_welcome_msg: 'مرحبًا. هذه معاينة آمنة لكيفية إرشاد الوكيل الذكي لمحادثة العميل.',
      demo_chip1: '<i class="fas fa-box"></i> اسأل عن طلب',
      demo_chip2: '<i class="fas fa-tag"></i> اسأل عن الأسعار',
      demo_chip3: '<i class="fas fa-calendar-check"></i> احجز موعدًا',
      demo_input_placeholder: 'اكتب رسالتك...',
      aria_main_navigation: 'التنقل الرئيسي',
      aria_toggle_language: 'تغيير اللغة',
      aria_toggle_menu: 'فتح أو إغلاق القائمة',
      aria_demo_input: 'اكتب رسالتك',
      aria_send_message: 'إرسال الرسالة',
      aria_back_to_top: 'العودة إلى أعلى الصفحة',
      aria_social_facebook: 'صفحة زين بوت على فيسبوك (تفتح في تبويب جديد)',
      aria_social_youtube: 'قناة زين بوت على يوتيوب (تفتح في تبويب جديد)',
      aria_billing_period: 'دورة الدفع',
      bento_eyebrow: 'المنصة',
      bento_title: 'عقل واحد للذكاء الاصطناعي. <span class="gradient-text">لكل قنوات عملائك.</span>',
      bento_desc: 'اجمع محادثات العملاء في مساحة عمل واحدة ليتمكن فريقك من الرد والأتمتة والمتابعة.',
      bento_card1_title: 'صندوق وارد موحد',
      bento_card1_desc: 'تابع الرسائل الواردة من قنواتك المرتبطة في مكان واضح واحد.',
      bento_card1_msg1: 'مرحبًا، هل الجاكيت الكحلي متاح؟',
      bento_card1_msg2: 'هل توفرون الشحن إلى سنغافورة؟',
      bento_card1_msg3: 'وصل طلبي، شكرًا لكم!',
      bento_card1_visitor: 'زائر الموقع',
      bento_card1_msg4: 'ما مواعيد العمل لديكم؟',
      bento_card2_title: 'ردود ذكية',
      bento_card2_desc: 'اضبط الردود بالمعلومات والقواعد التي تهم نشاطك التجاري.',
      bento_card2_toggle: 'الرد الآلي بالذكاء الاصطناعي',
      bento_card2_suggested: 'رد مقترح: «المنتج متاح. هل ترغب في المساعدة لإتمام الطلب؟»',
      bento_card3_title: 'مسار المتابعة',
      bento_card3_desc: 'نظّم المحادثات ليعرف فريقك الخطوة المفيدة التالية.',
      bento_card3_new: 'محادثات جديدة',
      bento_card3_qualified: 'تحتاج متابعة',
      bento_card3_closed: 'مكتملة',
      bento_card4_title: 'تحويل إلى فريقك',
      bento_card4_desc: 'حوّل المحادثة إلى فريقك متى احتاج العميل إلى رد بشري.',
      bento_card4_ai: 'الذكاء الاصطناعي',
      bento_card4_agent: 'عضو الفريق',
      bento_card4_status: '<span class="handoff-indicator"></span>تحويل المحادثة عند حاجة العميل إلى فريقك',
      bento_card5_title: 'رؤى مساحة العمل',
      bento_card5_desc: 'راجع إشارات المحادثات ومساحة العمل التي تهم فريقك.',
      bento_card5_live: 'معاينة',
      bento_card6_title: 'لجنة الأفكار واختبار الجدوى (Idea Council)',
      bento_card6_desc: '8 وكلاء ذكاء اصطناعي متخصصين يحاكون العملاء، المدققين الماليين، والمنافسين لاختبار جدوى أفكارك التجارية واكتشاف الثغرات وتصميم خطة إطلاق سريعة (MVP) لـ 7 أيام قبل استثمار رأس المال أو كتابة سطر كود واحد.',
      bento_card6_badge1: 'العميل البارد',
      bento_card6_badge2: 'المدقق الصارم',
      bento_card6_badge3: 'المنافس الشرس',
      bento_card6_badge4: 'بحث سوقي مباشر',
      bento_card6_badge5: 'لوحة الحقيقة التفاعلية',
      bento_card7_title: 'مساعد زين: اسأل نشاطك التجاري أي سؤال',
      bento_card7_desc: 'زين بوت مش بس بيرد على عملائك، بيرد عليك أنت كمان. اسأل بالعربي أو الإنجليزي (كام مبيعات النهارده؟ إيه المنتجات اللي قربت تخلص؟ إيه الطلبات اللي محتاجة متابعة؟) وتلقّى إجابات محسوبة من مبيعاتك ومصروفاتك وطلباتك وعملائك وحجوزاتك الفعلية. اضبط تذكيرات توصلك في لوحة التحكم وعلى قنوات الإشعارات المربوطة. يعمل حتى قبل ما تضيف مفتاح ذكاء اصطناعي، ويصبح أذكى بعد ما تضيفه.',
      bento_card7_badge1: 'إجابات من بياناتك الفعلية',
      bento_card7_badge2: 'عربي وإنجليزي',
      bento_card7_badge3: 'تذكيرات ذكية',
      bento_card7_badge4: 'يعمل بدون مفتاح ذكاء اصطناعي',
      bento_card8_title: 'متجرك الإلكتروني جاهز للبيع',
      bento_card8_desc: 'أنشئ متجرك من لوحة التحكم، وأضف منتجاتك بالسعر والمخزون، وشارك رابط متجر عام واحد. يختار العميل الدفع عند الاستلام أو إرسال طلبه على واتساب، وتظهر طلبات المتجر في لوحة التحكم.',
      bento_card8_badge1: 'رابط متجر عام خاص بك',
      bento_card8_badge2: 'سلة وإتمام طلب',
      bento_card8_badge3: 'الدفع عند الاستلام',
      bento_card8_badge4: 'الطلب عبر واتساب',
      bento_card9_title: 'الحجوزات وتنبيهات المالك',
      bento_card9_desc: 'إدارة الحجوزات من لوحة التحكم، متابعة المصاريف والموردين، وبعد ربط قنوات التنبيهات الخاصة بك، استقبال التنبيهات المهمة على واتساب أو تيليجرام.',
      bento_card9_badge1: 'إدارة الحجوزات',
      bento_card9_badge2: 'متابعة المصاريف والموردين',
      bento_card9_badge3: 'تنبيهات واتساب',
      bento_card9_badge4: 'تنبيهات تيليجرام',
      workflow_eyebrow: 'طريقة العمل',
      workflow_title: 'من الرسالة إلى <span class="gradient-text">خطوة واضحة.</span>',
      workflow_desc: 'جهّز مساحة عملك بخطوات واضحة واحتفظ بالتحكم بين يديك.',
      workflow_step1_title: 'أنشئ مساعدك ودرّبه',
      workflow_step1_desc: 'أضف تفاصيل نشاطك والأسئلة الشائعة والتوجيهات لتجهيز مساعدك.',
      workflow_step2_title: 'اختبر وحسّن',
      workflow_step2_desc: 'جرّب الرد من لوحة التحكم وعدّل التدريب لو احتجت.',
      workflow_step3_title: 'اربط قناة لما تكون جاهز',
      workflow_step3_desc: 'بعد مراجعة الردود، اربط قنوات العملاء لما تكون جاهز. تقدر تأجّل الخطوة دي.',
      int_eyebrow: 'القنوات',
      int_title: 'قابل عملاءك حيث <span class="gradient-text">يتواجدون.</span>',
      int_desc: 'استكشف قنوات العملاء في مساحة عملك. استورد كتالوج Shopify وWooCommerce يدويًا بمفاتيح قراءة فقط.',
      int_connected: 'جاهز للربط',
      int_available: 'متاح',
      int_manual_import: 'استيراد يدوي',
      int_owner_alerts: 'تنبيهات المالك',
      int_webchat: 'دردشة الموقع',
      metrics_eyebrow: 'مساحة العمل',
      metrics_title: 'انتظار أقل. <span class="gradient-text">وضوح أكبر.</span>',
      metrics_desc: 'تابع المحادثات والقنوات والطلبات والاستخدام المهم لفريقك في مساحة عمل واحدة واضحة.',
      metric_panel_title: 'نظرة على مساحة العمل',
      metric_panel_live: 'معاينة',
      pricing_eyebrow: 'الأسعار والباقات',
      pricing_title: 'خطط مرنة وواضحة تناسب <span class="gradient-text">نمو أعمالك.</span>',
      pricing_desc: 'ابدأ مجانًا، وقم بالترقية عند حاجتك لمزيد من القوة والتوسع مع نمو نشاطك التجاري.',
      pricing_billing_monthly: 'شهري',
      pricing_billing_yearly: 'سنوي',
      pricing_billing_save: 'وفّر شهرين',
      pricing_period_yearly: 'ج.م/سنوياً (وفّر شهرين)',
      scroll_hint: 'مرر لاستكشاف المزيد',
      aria_logo_home: 'الصفحة الرئيسية لزين بوت',
      aria_social_x: 'إكس (تويتر)',
      aria_social_linkedin: 'لينكدإن',
      aria_social_github: 'جيت هب',
      aria_social_youtube: 'يوتيوب',
      plan_free_title: 'المجانية',
      plan_free_price: '0',
      plan_free_period: 'ج.م/شهرياً',
      plan_free_desc: 'مثالية للتجربة والمشاريع الناشئة والمتاجر في بدايتها.',
      plan_free_f1: '<i class="fas fa-check"></i> وكيل ذكي واحد (1 AI Agent)',
      plan_free_f2: '<i class="fas fa-check"></i> 25 رسالة يومياً (250 شهرياً)',
      plan_free_f3: '<i class="fas fa-check"></i> جميع مهارات الوكيل + حتى 3 أدوات',
      plan_free_f4: '<i class="fas fa-check"></i> قناة إشعارات واحدة ومستلم واحد (واتساب أو تيليجرام)',
      plan_free_f5: '<i class="fas fa-check"></i> لوحة تحكم وتحليلات وإدارة الطلبات',
      plan_free_f6: '<i class="fas fa-check"></i> 3 جلسات تقييم أفكار شهرياً (Idea Council)',
      plan_free_f7: '<i class="fas fa-check"></i> متجر واحد (50 منتج)، موظفان، رقم واتساب واحد، 30 رسالة يومياً لمساعد زين',
      plan_free_btn: 'ابدأ مجاناً',
      growth_tab_1: 'أساسي',
      growth_tab_2: 'متقدم',
      growth_tab_3: 'احترافي',
      growth_compare_title: 'قارن باقات النمو',
      growth_compare_plan: 'الباقة',
      growth_compare_price: 'السعر',
      growth_compare_agents: 'الوكلاء',
      growth_compare_messages: 'الرسائل',
      plan_growth_popular: 'مقترح للنمو',
      plan_growth_title: 'النمو الأساسي',
      plan_growth_price: '199',
      plan_growth_period: 'ج.م/شهرياً',
      plan_growth_desc: 'للمتاجر والأنشطة المتنامية التي تبحث عن أتمتة كاملة للمحادثات.',
      plan_growth_f1: '<i class="fas fa-check"></i> حتى 5 وكلاء ذكاء اصطناعي مخصصين',
      plan_growth_f2: '<i class="fas fa-check"></i> 1,000 محادثة سحابية شهرياً',
      plan_growth_f3: '<i class="fas fa-check"></i> أدوات ومهارات غير محدودة (حجوزات، تتبع طلبات، تصنيف، مبيعات)',
      plan_growth_f4: '<i class="fas fa-check"></i> إشعارات فورية غير محدودة لقنوات متعددة (واتساب وتيليجرام)',
      plan_growth_f5: '<i class="fas fa-check"></i> مفتاح احتياطي ذكي لمنع انقطاع الخدمة',
      plan_growth_f6: '<i class="fas fa-check"></i> دعم فني ذو أولوية',
      plan_growth_f7: '<i class="fas fa-check"></i> 10 جلسات تقييم أفكار شهرياً + بحث سوقي مباشر و3 جولات دفاع تفاعلية',
      plan_growth_btn: 'أنشئ حسابًا لطلب الباقة',
      plan_growth2_title: 'النمو المتقدم',
      plan_growth2_price: '499',
      plan_growth2_period: 'ج.م/شهرياً',
      plan_growth2_desc: 'للمتاجر المتوسعة بحجم محادثات أعلى ووكلاء أكثر.',
      plan_growth2_f1: '<i class="fas fa-check"></i> حتى 15 وكيل ذكاء اصطناعي',
      plan_growth2_f2: '<i class="fas fa-check"></i> 10,000 محادثة سحابية شهرياً',
      plan_growth2_f3: '<i class="fas fa-check"></i> أدوات ومهارات غير محدودة (حجوزات، تتبع طلبات، تصنيف، مبيعات)',
      plan_growth2_f4: '<i class="fas fa-check"></i> إشعارات فورية غير محدودة لقنوات متعددة (واتساب وتيليجرام)',
      plan_growth2_f5: '<i class="fas fa-check"></i> مفتاح احتياطي ذكي لمنع انقطاع الخدمة',
      plan_growth2_f6: '<i class="fas fa-check"></i> دعم فني ذو أولوية',
      plan_growth2_f7: '<i class="fas fa-check"></i> 30 جلسة تقييم أفكار شهرياً + بحث سوقي مباشر و3 جولات دفاع',
      plan_growth2_btn: 'أنشئ حسابًا لطلب الباقة',
      plan_growth3_title: 'النمو الاحترافي',
      plan_growth3_price: '999',
      plan_growth3_period: 'ج.م/شهرياً',
      plan_growth3_desc: 'للأنشطة الراسخة باحتياجات أتمتة ضخمة.',
      plan_growth3_f1: '<i class="fas fa-check"></i> حتى 50 وكيل ذكاء اصطناعي',
      plan_growth3_f2: '<i class="fas fa-check"></i> 50,000 محادثة سحابية شهرياً',
      plan_growth3_f3: '<i class="fas fa-check"></i> أدوات ومهارات غير محدودة (حجوزات، تتبع طلبات، تصنيف، مبيعات)',
      plan_growth3_f4: '<i class="fas fa-check"></i> إشعارات فورية غير محدودة لقنوات متعددة (واتساب وتيليجرام)',
      plan_growth3_f5: '<i class="fas fa-check"></i> مفتاح احتياطي ذكي لمنع انقطاع الخدمة',
      plan_growth3_f6: '<i class="fas fa-check"></i> دعم فني ذو أولوية',
      plan_growth3_f7: '<i class="fas fa-check"></i> 100 جلسة تقييم أفكار شهرياً + بحث سوقي مباشر و3 جولات دفاع',
      plan_growth3_btn: 'أنشئ حسابًا لطلب الباقة',
      pricing_payment_title: 'تفعيل يدوي — الدفع عبر انستاباي أو محفظة كاش',
      pricing_payment_desc: 'تفعيل الباقات المدفوعة يدوي حاليًا. أنشئ حسابًا وراجع تعليمات الدفع في الإعدادات والفواتير قبل الدفع. اختيار الباقة هنا لا يفعّلها.',
      pricing_payment_whatsapp: 'اسأل عن الباقات على واتساب',
      pricing_payment_methods: 'نقبل: انستاباي • فودافون كاش • أورانج موني • اتصالات كاش',
      plan_scale_title: 'الشركات (Enterprise)',
      plan_scale_price: '4999',
      plan_scale_period: 'ج.م/شهرياً',
      plan_scale_desc: 'للشركات الكبرى والعمليات الضخمة والعلامات التجارية الرائدة.',
      plan_scale_f1: '<i class="fas fa-check"></i> عدد غير محدود من الوكلاء الذكيين',
      plan_scale_f2: '<i class="fas fa-check"></i> سعة محادثات ضخمة ومخصصة للاستخدام العالي',
      plan_scale_f3: '<i class="fas fa-check"></i> أدوات ومهارات وقنوات إشعارات غير محدودة',
      plan_scale_f4: '<i class="fas fa-check"></i> تكامل برمجي كامل عبر API و Webhooks',
      plan_scale_f5: '<i class="fas fa-check"></i> أدر الوكلاء والتكاملات من لوحة واحدة',
      plan_scale_f6: '<i class="fas fa-check"></i> مراجعة الباقة وتفعيل الاشتراك يدويًا',
      plan_scale_f7: '<i class="fas fa-check"></i> تقييم أفكار غير محدود ومخصص للشركات + بحث سوقي عميق ونماذج مخصصة',
      plan_scale_btn: 'أنشئ حسابًا لطلب الباقة',
      cta_title: 'هل أنت جاهز لجعل كل <span class="gradient-text">محادثة مهمة؟</span>',
      cta_btn: 'ابدأ مجانًا <i class="fas fa-arrow-left"></i>',
      faq_eyebrow: "الأسئلة الشائعة",
      faq_title: "أسئلة شائعة",
      faq_q1: "ما هو زين بوت؟",
      faq_a1: "زين بوت مساحة عمل بالذكاء الاصطناعي لمحادثات العملاء في الأنشطة الصغيرة، ومصممة للعربية والإنجليزية. تبني وكلاء ذكاء اصطناعي يردون على العملاء، وتدربهم على معلومات نشاطك، وتدير المحادثات والطلبات والحجوزات من لوحة تحكم واحدة.",
      faq_q2: "ما القنوات التي يعمل معها؟",
      faq_a2: "واتساب وفيسبوك وإنستجرام وتيليجرام وودجت دردشة لموقعك. تصل رسائل القنوات المتصلة إلى صندوق وارد واحد.",
      faq_q3: "هل توجد خطة مجانية؟",
      faq_a3: "نعم. الخطة المجانية بـ 0 جنيه ولا تحتاج بطاقة دفع. تشمل وكيل ذكاء اصطناعي واحد و25 رسالة يوميًا (250 شهريًا) وحتى 3 أدوات للوكيل. الباقات المدفوعة تضيف وكلاء ورسائل وتنبيهات أكثر، وتجد التفاصيل في قسم الأسعار أعلاه.",
      faq_q4: "هل يمكن لشخص أن يتولى المحادثة بدل الذكاء الاصطناعي؟",
      faq_a4: "نعم. يمكن تحويل المحادثات إلى موظف بشري، ويساعدك مسار المتابعة على معرفة ما يحتاج ردًا بعد ذلك.",
      faq_q5: "هل يمكنني استيراد منتجات شوبيفاي أو ووكومرس؟",
      faq_a5: "نعم، يمكنك استيراد كتالوج شوبيفاي أو ووكومرس يدويًا. الاستيراد للقراءة فقط: يقرأ منتجاتك ولا يغيّر شيئًا في متجرك.",
      faq_q6: "هل لدى زين بوت واجهة برمجية (API)؟",
      faq_a6: "يُستخدم زين بوت أساسًا من لوحة التحكم على الويب. تتوفر في اللوحة تكاملات للمطورين مثل الويب هوك الصادر، وتذكر الباقة الأعلى تكاملات الـ API والويب هوك. لا توجد وثائق API عامة، ولا شيء يتيح لوكيل ذكاء اصطناعي التصرف على حساب التاجر.",
      faq_q7: "هل يمكنني فتح متجر إلكتروني على زين بوت؟",
      faq_a7: "نعم. من صفحة المتجر في لوحة التحكم تنشئ متجرًا باسم ورابط، وتختار القالب والهوية، وتضيف منتجات بالسعر والمخزون والصور. يحصل عملاؤك على صفحة متجر عامة فيها سلة وإتمام طلب، ويدفعون عند الاستلام أو يرسلون الطلب على واتساب لتأكيده والدفع بالمحفظة أو إنستاباي، ويظهر الطلب في لوحة التحكم. الخطة المجانية تشمل متجرًا واحدًا وحتى 50 منتجًا.",
      cta_note: 'لا تحتاج إلى بطاقة دفع. ابدأ من مساحة عملك.',
      footer_desc: 'اجمع محادثات العملاء في مساحة عمل واحدة وامنح فريقك طريقة أوضح للرد والمتابعة.',
      footer_col_product: 'المنتج',
      footer_link_features: 'المزايا',
      footer_link_integrations: 'القنوات',
      footer_link_pricing: 'الخطة',
      footer_link_demo: 'المعاينة',
      footer_link_changelog: 'التحديثات',
      footer_col_solutions: 'مساحة العمل',
      footer_link_workflow: 'طريقة العمل',
      footer_link_ecommerce: 'التجارة الإلكترونية',
      footer_link_saas: 'فرق الخدمات',
      footer_link_healthcare: 'المواعيد',
      footer_link_education: 'التعليم',
      footer_col_resources: 'المصادر',
      footer_link_docs: 'دليل البداية',
      footer_link_api: 'أدوات المطورين',
      footer_link_blog: 'ملاحظات المنتج',
      footer_link_help: 'دليل أول محادثة',
      footer_link_register: 'إنشاء حساب',
      footer_link_signin: 'تسجيل الدخول',
      footer_link_community: 'المجتمع',
      footer_col_company: 'زين بوت',
      footer_link_about: 'عن زين بوت',
      footer_link_careers: 'الوظائف',
      footer_link_contact: 'تواصل معنا',
      footer_link_privacy: 'الخصوصية',
      footer_link_terms: 'الشروط',
      footer_rights: '© 2026 زين بوت. جميع الحقوق محفوظة.',
      footer_made: 'صُممت لفرق تهتم بمحادثات عملاء أوضح.'
    }
  };

  const langToggleBtn = document.getElementById('langToggle');
  let currentLang = window.ZainbotLangPersistence.readStoredLanguage('en');

  function applyLanguage(lang) {
    currentLang = window.ZainbotLangPersistence.writeStoredLanguage(lang, 'en');
    
    if (lang === 'ar') {
      document.documentElement.setAttribute('dir', 'rtl');
      document.documentElement.setAttribute('lang', 'ar');
      if (langToggleBtn) langToggleBtn.textContent = 'EN';
    } else {
      document.documentElement.setAttribute('dir', 'ltr');
      document.documentElement.setAttribute('lang', 'en');
      if (langToggleBtn) langToggleBtn.textContent = 'AR';
    }

    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (langTranslations[lang] && langTranslations[lang][key]) {
        el.innerHTML = langTranslations[lang][key];
      }
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (langTranslations[lang] && langTranslations[lang][key]) el.placeholder = langTranslations[lang][key];
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(el => {
      const key = el.getAttribute('data-i18n-aria');
      if (langTranslations[lang] && langTranslations[lang][key]) el.setAttribute('aria-label', langTranslations[lang][key]);
    });

    // Keep billing-period labels and the WhatsApp subscribe message in sync
    // with the active language (refreshPricing/readers use currentLang).
    try { refreshPricing(); } catch (e) { /* defined below, hoisted */ }
    try { refreshWhatsappBtn(); } catch (e) { /* defined below, hoisted */ }
  }

  if (langToggleBtn) {
    langToggleBtn.addEventListener('click', () => {
      const nextLang = currentLang === 'en' ? 'ar' : 'en';
      applyLanguage(nextLang);
    });
  }

  // Cross-tab sync: adopt language changes from other tabs without write-loops.
  window.addEventListener('storage', (event) => {
    const next = window.ZainbotLangPersistence.resolveExternalLanguage(event, currentLang, 'en');
    if (next) applyLanguage(next);
  });

  /* ===== PRICING: billing toggle + manual subscribe via WhatsApp ===== */
  document.querySelectorAll('[data-growth]').forEach(function (box) {
    box.querySelectorAll('.growth-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        var tier = tab.getAttribute('data-tier');
        box.querySelectorAll('.growth-tab').forEach(function (t) { t.classList.toggle('active', t === tab); t.setAttribute('aria-selected', t === tab ? 'true' : 'false'); });
        box.querySelectorAll('.growth-tier').forEach(function (c) { c.classList.toggle('is-active', c.getAttribute('data-plan') === tier); });
      });
    });
  });
  let currentBilling = 'monthly';
  // Read the existing translated cards after the billing/locale update.
  // The comparison is informational; the cards remain the only plan actions.
  function refreshGrowthComparison() {
    var panel = document.getElementById('growthComparison');
    var rows = document.getElementById('growthComparisonRows');
    if (!panel || !rows) return;
    var cards = document.querySelectorAll('[data-growth] .growth-tier');
    var nextRows = [];
    cards.forEach(function (card) {
      var fields = ['.pricing-plan', '.price', '.price-period',
        '.pricing-features li:nth-child(1)', '.pricing-features li:nth-child(2)'];
      var values = fields.map(function (selector) {
        var item = card.querySelector(selector);
        return item ? item.textContent.trim() : '';
      });
      if (values.some(function (value) { return !value; })) return;
      var row = document.createElement('tr');
      [values[0], values[1] + ' ' + values[2], values[3], values[4]].forEach(function (value, i) {
        var cell = document.createElement(i === 0 ? 'th' : 'td');
        if (i === 0) cell.scope = 'row';
        cell.style.cssText = 'padding:8px;border-top:1px solid rgba(128,128,128,.28);';
        cell.textContent = value;
        row.appendChild(cell);
      });
      nextRows.push(row);
    });
    rows.replaceChildren(...nextRows);
    panel.hidden = nextRows.length !== 3;
  }
  function refreshPricing() {
    document.querySelectorAll('.pricing-card .price').forEach(function (el) {
      var monthly = el.getAttribute('data-monthly');
      var yearly = el.getAttribute('data-yearly');
      if (currentBilling === 'yearly' && yearly !== null) el.textContent = yearly;
      else if (monthly !== null) el.textContent = monthly;
    });
    document.querySelectorAll('.pricing-card .price-period').forEach(function (el) {
      var key = el.getAttribute('data-i18n');
      if (!key) return;
      if (currentBilling === 'yearly') {
        var yearlyKey = 'pricing_period_yearly';
        if (langTranslations[currentLang] && langTranslations[currentLang][yearlyKey]) {
          el.innerHTML = langTranslations[currentLang][yearlyKey];
        }
      } else if (langTranslations[currentLang] && langTranslations[currentLang][key]) {
        el.innerHTML = langTranslations[currentLang][key];
      }
    });
    refreshGrowthComparison();
    document.querySelectorAll('.plan-cta').forEach(function (a) {
      try {
        var url = new URL(a.getAttribute('href'), window.location.origin);
        url.searchParams.set('billing', currentBilling);
        a.setAttribute('href', url.pathname + url.search);
      } catch (e) { /* ignore */ }
    });
  }

  document.querySelectorAll('.billing-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      currentBilling = btn.getAttribute('data-billing') || 'monthly';
      document.querySelectorAll('.billing-btn').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      refreshPricing();
      try { refreshWhatsappBtn(); } catch (e) { /* ignore */ }
    });
  });

  function buildSubscribeMessage(plan) {
    if (currentLang === 'ar') {
      var labelsAr = {
        free: 'المجانية (0 ج.م/شهرياً)',
        growth_1k: 'النمو الأساسي (199 ج.م/شهرياً)',
        growth_10k: 'النمو المتقدم (499 ج.م/شهرياً)',
        growth_50k: 'النمو الاحترافي (999 ج.م/شهرياً)',
        unlimited: 'الشركات (4999 ج.م/شهرياً)'
      };
      var labelAr = labelsAr[plan] || plan || 'اشتراك';
      var periodAr = currentBilling === 'yearly' ? 'سنوي (وفّر شهرين)' : 'شهري';
      return 'أهلًا زين بوت، عايز أسأل عن باقة ' + labelAr + ' (' + periodAr + ') وطريقة تفعيلها.';
    }
    var labels = {
      free: 'Free',
      growth_1k: 'Growth Starter (199 EGP/mo)',
      growth_10k: 'Growth Plus (499 EGP/mo)',
      growth_50k: 'Growth Pro (999 EGP/mo)',
      unlimited: 'Enterprise (4999 EGP/mo)'
    };
    var label = labels[plan] || plan || 'subscription';
    var period = currentBilling === 'yearly' ? 'yearly (save 2 months)' : 'monthly';
    return 'Hello ZainBot, I would like to ask about ' + label + ' (' + period + ') and how to activate it.';
  }

  function normalizeWhatsappNumber(raw) {
    var digits = String(raw || '').replace(/\D/g, '');
    // Egyptian mobile like 01xxxxxxxxx -> 201xxxxxxxxx for wa.me links.
    if (/^0\d{10}$/.test(digits)) digits = '20' + digits.slice(1);
    return digits;
  }

  var whatsappBtn = document.getElementById('subscribeWhatsappBtn');
  function refreshWhatsappBtn() {
    if (!whatsappBtn) return;
    // Number is injected via /api/config (no hard-coded PII in frontend).
    var num = normalizeWhatsappNumber(window.ZAINBOT_SUBSCRIBE_WHATSAPP || '');
    if (!/^\d{10,15}$/.test(num)) {
      whatsappBtn.hidden = true;
      whatsappBtn.style.display = 'none';
      whatsappBtn.removeAttribute('href');
      whatsappBtn.removeAttribute('target');
      return;
    }
    whatsappBtn.hidden = false;
    whatsappBtn.style.display = '';
    whatsappBtn.setAttribute('target', '_blank');
    whatsappBtn.href = 'https://wa.me/' + num + '?text=' + encodeURIComponent(buildSubscribeMessage('growth_1k'));
  }

  document.querySelectorAll('.plan-cta').forEach(function (a) {
    a.addEventListener('click', function () {
      try { localStorage.setItem('zainbot_pending_plan', a.getAttribute('data-plan') || ''); } catch (e) {}
      try { localStorage.setItem('zainbot_pending_plan_time', String(Date.now())); } catch (e) {}
      try { localStorage.setItem('zainbot_pending_billing', currentBilling); } catch (e) {}
    });
  });

  fetch('/api/config').then(function (r) { return r.ok ? r.json() : {}; }).then(function (cfg) {
    window.ZAINBOT_SUBSCRIBE_WHATSAPP = cfg.subscribeWhatsapp || '';
    refreshWhatsappBtn();
  }).catch(function () { refreshWhatsappBtn(); });

  /* ===== INIT ===== */
  handleNavScroll();
  handleBackToTop();
  applyLanguage(currentLang);
  refreshPricing();
  refreshWhatsappBtn();

})();
