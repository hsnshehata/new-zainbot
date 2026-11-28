const axios = require('axios');
const FormData = require('form-data');
const logger = require('../logger');

async function uploadToImgbb(file, options = {}) {
  try {
    // التحقق من وجود مفتاح API
    if (!process.env.IMGBB_API_KEY) {
      logger.error('imgbb_missing_api_key');
      throw new Error('مفتاح API لـ imgbb غير موجود. تأكد من إعدادات البيئة.');
    }

    // التحقق من حجم الصورة
    const maxSizeInBytes = 32 * 1024 * 1024; // 32MB
    if (!file.buffer || file.size === 0) {
      logger.warn('imgbb_invalid_file_empty');
      throw new Error('الصورة غير صالحة أو فاضية');
    }
    if (file.size > maxSizeInBytes) {
      logger.warn('imgbb_file_too_large', { size: file.size });
      throw new Error('حجم الصورة أكبر من الحد الأقصى المسموح (32 ميجابايت)');
    }

    // التحقق من نوع الصورة
    const allowedTypes = ['image/png', 'image/jpeg', 'image/gif'];
    if (!allowedTypes.includes(file.mimetype)) {
      logger.warn('imgbb_invalid_type', { mimetype: file.mimetype });
      throw new Error('نوع الصورة غير مدعوم، يرجى رفع صورة بصيغة PNG، JPEG، أو GIF');
    }

    // إنشاء FormData
    const formData = new FormData();
    const base64Image = file.buffer.toString('base64');
      formData.append('image', base64Image);
      formData.append('name', options.name || file.originalname.replace(/\.[^/.]+$/, '') || 'store-image');
    formData.append('key', process.env.IMGBB_API_KEY);
    if (options.expiration) {
      formData.append('expiration', options.expiration);
    }

    logger.info('imgbb_upload_start', { originalname: file.originalname, mimetype: file.mimetype, size: file.size });

    // محاولة رفع الصورة مع retry mechanism
    let attempts = 3;
    let lastError = null;
    for (let i = 0; i < attempts; i++) {
      try {
        const response = await axios.post('https://api.imgbb.com/1/upload', formData, {
          headers: {
            ...formData.getHeaders(),
          },
          timeout: 20000, // زيادة الـ timeout لـ 20 ثانية
        });

        logger.info('imgbb_upload_response', { response: response.data });

        // التحقق من نجاح الطلب
        if (response.status !== 200 || !response.data.success) {
          const errorMessage = response.data.error?.message || 'خطأ غير معروف';
          logger.error('imgbb_upload_failed', { errorMessage });
          throw new Error(`فشل في رفع الصورة إلى imgbb: ${errorMessage}`);
        }

        const data = response.data.data;
        // direct/original link is under image.url; display_url can be a compressed/preview version
        const directUrl = data.image?.url || data.url || data.display_url;
        return {
          url: directUrl,
          displayUrl: data.display_url,
          thumbUrl: data.thumb?.url || data.medium?.url,
          deleteUrl: data.delete_url,
        };
      } catch (err) {
        lastError = err;
        logger.warn('imgbb_attempt_failed', { attempt: i + 1, err: err.message });
        if (err.code === 'ECONNABORTED') {
          logger.warn('imgbb_retry_timeout');
          continue; // إعادة المحاولة لو الخطأ timeout
        }
        throw err; // رمي الخطأ لو مش timeout
      }
    }

    // لو فشلت كل المحاولات
    logger.error('imgbb_all_attempts_failed');
    throw new Error(`فشل في رفع الصورة بعد ${attempts} محاولات: ${lastError.message}`);
  } catch (err) {
    logger.error('imgbb_upload_error', { err: err.message, stack: err.stack });
    throw new Error(`خطأ في رفع الصورة: ${err.message}`);
  }
}


// Cloudinary (signed REST upload, no extra package). CLOUDINARY_URL=cloudinary://key:secret@cloud
function parseCloudinaryUrl(raw = process.env.CLOUDINARY_URL) {
  if (!raw) return null;
  const m = String(raw).trim().match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
  return m ? { apiKey: m[1], apiSecret: m[2], cloudName: m[3] } : null;
}

async function uploadToCloudinary(file, options = {}) {
  const cfg = parseCloudinaryUrl();
  if (!cfg) throw new Error('cloudinary_not_configured');
  if (!file || !file.buffer || !file.size) throw new Error('الصورة غير صالحة أو فاضية');
  const crypto = require('crypto');
  const timestamp = Math.floor(Date.now() / 1000);
  const params = {
    folder: options.folder || 'zainbot-store',
    timestamp,
    transformation: 'c_limit,w_1200,h_1200,q_auto,f_auto',
  };
  const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  const signature = crypto.createHash('sha1').update(toSign + cfg.apiSecret).digest('hex');
  const form = new FormData();
  form.append('file', `data:${file.mimetype || 'image/jpeg'};base64,${file.buffer.toString('base64')}`);
  Object.entries(params).forEach(([k, v]) => form.append(k, String(v)));
  form.append('api_key', cfg.apiKey);
  form.append('signature', signature);
  const res = await axios.post(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, form, {
    headers: form.getHeaders(),
    timeout: 25000,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });
  if (!res.data || !res.data.secure_url) throw new Error('cloudinary_no_url');
  return { url: res.data.secure_url, displayUrl: res.data.secure_url, provider: 'cloudinary' };
}

// Cloudinary first, imgbb fallback. Existing stored URLs are untouched.
async function uploadImage(file, options = {}) {
  if (parseCloudinaryUrl()) {
    try {
      return await uploadToCloudinary(file, options);
    } catch (err) {
      logger.warn('cloudinary_upload_failed_fallback_imgbb', { err: err.message });
    }
  }
  return uploadToImgbb(file, options);
}

module.exports = { uploadToImgbb, uploadToCloudinary, uploadImage, parseCloudinaryUrl };
