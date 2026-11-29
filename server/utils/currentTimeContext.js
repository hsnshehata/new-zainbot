'use strict';

const DEFAULT_TIME_ZONE = 'Africa/Cairo';

function resolveTimeZone(candidate) {
  const tz = typeof candidate === 'string' ? candidate.trim() : '';
  if (!tz) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch (_) {
    return DEFAULT_TIME_ZONE;
  }
}

function offsetLabel(date, timeZone) {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(date)
      .find((p) => p.type === 'timeZoneName');
    const raw = part ? part.value.replace('GMT', '') : '';
    return raw ? `UTC${raw}` : 'UTC';
  } catch (_) {
    return '';
  }
}

// Builds one explicit line (weekday, date, 24h and 12h time, timezone) so the model
// does not have to read Arabic-Indic digits or guess the weekday. Latin digits on purpose.
function buildCurrentTimeLine(now = new Date(), timeZone) {
  const tz = resolveTimeZone(timeZone);
  const date = now instanceof Date && !isNaN(now.getTime()) ? now : new Date();
  const dayPart = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(date);
  const parts24 = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const hh = parts24.hour === '24' ? '00' : parts24.hour;
  const h12 = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
  const iso = `${parts24.year}-${parts24.month}-${parts24.day} ${hh}:${parts24.minute}`;
  const label = tz === DEFAULT_TIME_ZONE ? 'بتوقيت القاهرة' : `بتوقيت ${tz}`;
  const off = offsetLabel(date, tz);
  return `${dayPart}، الساعة ${hh}:${parts24.minute} (${h12}) ${label} (${tz}${off ? `, ${off}` : ''}) [${iso}]`;
}

module.exports = { DEFAULT_TIME_ZONE, resolveTimeZone, buildCurrentTimeLine };
