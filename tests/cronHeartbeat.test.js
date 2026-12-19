'use strict';

// Every scheduled timer logs one line when it fires, whether or not it found
// anything to do. Without it, "fired and did nothing" and "never fired" look
// identical in the log - which is exactly how a stalled hourly job stayed
// invisible for an hour.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server', 'cronJobs.js'), 'utf8');

test('the heartbeat is defined once and logs a single line per fire', () => {
  assert.match(source, /function withCronHeartbeat\(name, fn, didWork/);
  assert.match(source, /logger\.info\('cron_heartbeat', \{ timer: name, ok: true, worked, ms:/);
  assert.match(source, /logger\.error\('cron_heartbeat', \{/, 'a throwing timer must still leave a heartbeat');
  // one log call per fire, not one per item
  const infoCalls = (source.match(/logger\.info\('cron_heartbeat'/g) || []).length;
  assert.equal(infoCalls, 1);
});

test('every scheduled timer is wrapped', () => {
  const schedules = (source.match(/cron\.schedule\(/g) || []).length;
  const wraps = (source.match(/withCronHeartbeat\('/g) || []).length;
  assert.equal(wraps, schedules, `every cron.schedule must carry a heartbeat (${wraps} of ${schedules})`);
});

test('the three five-minute jobs are named, since their silence caused the confusion', () => {
  for (const name of ['due_reminders', 'expire_assistant_actions', 'expire_copilot_drafts']) {
    assert.match(source, new RegExp(`withCronHeartbeat\\('${name}'`), `${name} must report a heartbeat`);
  }
  assert.match(source, /withCronHeartbeat\('abandoned_sales'/);
  assert.match(source, /withCronHeartbeat\('low_stock'/);
});

test('the heartbeat runs no query of its own', () => {
  const start = source.indexOf('function withCronHeartbeat');
  const end = source.indexOf('\n}\n', start);
  const body = source.slice(start, end);
  for (const forbidden of ['await Bot', 'await Product', 'await Notification', 'find(', 'countDocuments']) {
    assert.ok(!body.includes(forbidden), `the heartbeat must not query (found ${forbidden})`);
  }
});
