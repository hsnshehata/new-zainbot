'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCurrentTimeLine, resolveTimeZone, DEFAULT_TIME_ZONE } = require('../server/utils/currentTimeContext');

test('defaults to Africa/Cairo with weekday, date and time', () => {
  const line = buildCurrentTimeLine(new Date('2026-11-29T15:20:00Z'));
  assert.match(line, /الأحد/);
  assert.match(line, /29 نوفمبر 2026/);
  assert.match(line, /17:20/);
  assert.match(line, /Africa\/Cairo/);
  assert.match(line, /UTC\+02:00/);
  assert.match(line, /\[2026-11-29 17:20\]/);
});

test('rolls over to the next day in Cairo near midnight', () => {
  const line = buildCurrentTimeLine(new Date('2026-11-29T22:05:00Z'));
  assert.match(line, /الاثنين/);
  assert.match(line, /\[2026-11-30 00:05\]/);
});

test('uses a valid custom timezone and falls back on an invalid one', () => {
  assert.equal(resolveTimeZone('Asia/Dubai'), 'Asia/Dubai');
  assert.equal(resolveTimeZone('not/a-zone'), DEFAULT_TIME_ZONE);
  assert.equal(resolveTimeZone(undefined), DEFAULT_TIME_ZONE);
  assert.match(buildCurrentTimeLine(new Date('2026-11-29T22:05:00Z'), 'Asia/Dubai'), /\[2026-11-30 02:05\]/);
  assert.match(buildCurrentTimeLine(new Date('2026-07-01T10:00:00Z'), 'bad/zone'), /\[2026-07-01 13:00\]/);
});

test('invalid date input falls back to now instead of throwing', () => {
  assert.match(buildCurrentTimeLine(new Date('nope')), /\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]/);
});

test('botEngine prompt line keeps the existing prefix and uses the helper', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../server/botEngine.js'), 'utf8');
  assert.match(src, /الوقت الحالي هو: \$\{getCurrentTime\(\)\}/);
  assert.match(src, /buildCurrentTimeLine\(new Date\(\), timeZone\)/);
});
