// public/js/utils.js
async function handleApiRequest(url, options, errorElement = null, errorMessagePrefix = 'خطأ') {
  try {
    // تحقق سريع من صلاحية التوكن وتحديث الهيدر إن وجد لتفادي استخدام توكن منتهي
    if (typeof ensureValidSession === 'function') {
      const validToken = ensureValidSession();
      if (options && options.headers && Object.prototype.hasOwnProperty.call(options.headers, 'Authorization')) {
        if (!validToken) {
          const expiredErr = new Error('انتهت صلاحية الجلسة، برجاء تسجيل الدخول مرة أخرى');
          expiredErr.status = 401;
          throw expiredErr;
        }
        options.headers.Authorization = `Bearer ${validToken}`;
      }
    }

    const response = await fetch(url, options);
    if (response.status === 401 || response.status === 403) {
      const isPublicPath = window.location.pathname.startsWith('/chat') ||
                           window.location.pathname.startsWith('/store') ||
                           window.location.pathname === '/' ||
                           window.location.pathname === '/login' ||
                           window.location.pathname === '/register';
      const hasAuthHeader = Boolean(options && options.headers && (options.headers.Authorization || options.headers.authorization));

      if (hasAuthHeader && !isPublicPath) {
        if (typeof logoutUser === 'function') {
          logoutUser();
        } else {
          (window.clearAuthSession ? window.clearAuthSession() : ['token', 'tokenExpiry', 'role', 'userId'].forEach((k) => localStorage.removeItem(k)));
          window.location.href = '/login.html';
        }
      }
      const error = new Error('جلسة غير صالحة أو غير مصرح لك');
      error.status = response.status;
      throw error;
    }
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const errorMessage = errData.message || `${errorMessagePrefix}: ${response.statusText}`;
      const error = new Error(errorMessage);
      error.status = response.status; // إضافة status code للخطأ
      if (errData.code) error.code = errData.code; // رمز الخادم: يفرّق بين صفحة انتهت وعطل عابر
      throw error;
    }
    return await response.json();
  } catch (err) {
    console.error(`${errorMessagePrefix}:`, err);
    if (errorElement) {
      errorElement.textContent = err.message || `${errorMessagePrefix} في الاتصال بالخادم`;
      errorElement.style.display = 'block';
    }
    throw err;
  }
}

// تصدير الدالة
window.handleApiRequest = handleApiRequest;

// خفيف: أدوات كاش موحدة للصفحات
const PAGE_CACHE_VERSION = 'v1';
const buildPageCacheKey = (page, botId) => `zain-cache-${PAGE_CACHE_VERSION}:${page}:${botId || 'global'}`;

function readPageCache(page, botId, maxAgeMs = 5 * 60 * 1000) {
  try {
    const key = buildPageCacheKey(page, botId);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.cachedAt) return null;
    if (Date.now() - parsed.cachedAt > maxAgeMs) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch (err) {
    console.warn('Failed to read cache for', page, err);
    return null;
  }
}

function writePageCache(page, botId, payload) {
  try {
    localStorage.setItem(buildPageCacheKey(page, botId), JSON.stringify({
      ...payload,
      cachedAt: Date.now(),
    }));
  } catch (err) {
    console.warn('Failed to write cache for', page, err);
  }
}

window.readPageCache = readPageCache;
window.writePageCache = writePageCache;

// إدارة الجلسة والتوكن: الصلاحية بتتقرا من التوكن نفسه، مفيش مدة
// افتراضية في الفرونت. لو التوكن مش مقروء، مانكتبش صلاحية خالص ونسيب
// القرار للسيرفر بدل ما نقلّد عمر الجلسة من عندنا.
const TOKEN_KEY = 'token';
const TOKEN_EXPIRY_KEY = 'tokenExpiry';

function clearAuthSession() {
  ['token', 'tokenExpiry', 'role', 'userId', 'username', 'selectedBotId', 'theme'].forEach((k) => localStorage.removeItem(k));
}

function decodeJwtPayload(token) {
  const part = String(token || '').split('.')[1];
  if (!part) return null;
  const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
  // base64url drops the padding; atob throws when the length mod 4 is 1,
  // so pad every variant before decoding.
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(atob(padded));
}

// Expiry (ms) read from the JWT payload; null when the token is not a readable JWT.
function getJwtExpiryMs(token) {
  try {
    const payload = decodeJwtPayload(token);
    return payload && payload.exp ? payload.exp * 1000 : null;
  } catch (_err) {
    return null;
  }
}

function saveAuthSession(session) {
  if (!session || !session.token) return;
  const expiry = session.expiryMs || getJwtExpiryMs(session.token);
  localStorage.setItem(TOKEN_KEY, session.token);
  if (expiry) {
    localStorage.setItem(TOKEN_EXPIRY_KEY, `${expiry}`);
  } else {
    localStorage.removeItem(TOKEN_EXPIRY_KEY);
  }
  if (session.role) localStorage.setItem('role', session.role);
  if (session.userId) localStorage.setItem('userId', session.userId);
  if (session.username) localStorage.setItem('username', session.username);
}

function getAuthToken() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  const expiryRaw = localStorage.getItem(TOKEN_EXPIRY_KEY);
  const expiry = expiryRaw ? parseInt(expiryRaw, 10) : null;
  const jwtExpiry = getJwtExpiryMs(token);
  if ((expiry && Date.now() > expiry) || (jwtExpiry && Date.now() >= jwtExpiry)) {
    clearAuthSession();
    return null;
  }
  return token;
}

function ensureValidSession() {
  const rawToken = localStorage.getItem(TOKEN_KEY);
  const validToken = getAuthToken();
  if (rawToken && !validToken) {
    alert('انتهت صلاحية الجلسة، برجاء تسجيل الدخول مرة أخرى.');
    window.location.href = '/login.html';
    throw new Error('انتهت الجلسة');
  }
  return validToken;
}


// HTML-escape helper used across dashboard renderers (inbox feed, orders,
// bookings, notification recipients). Defined globally once here.
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}
window.escapeHtml = escapeHtml;

window.saveAuthSession = saveAuthSession;
window.getAuthToken = getAuthToken;
window.getJwtExpiryMs = getJwtExpiryMs;
window.clearAuthSession = clearAuthSession;
window.ensureValidSession = ensureValidSession;
