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

// node-cron's scheduler is a one-second loop, so a pass that lands after the
// matching second drops that slot unless recoverMissedExecutions is on. When it is
// on the slot is replayed on the next pass, and the lag between the slot and the
// fire is the only trace it leaves. These tests force that condition instead of
// waiting for it: a slot in the past is handed to the wrapper, which is exactly
// what the scheduler does on a replay.

function captureLogs() {
  const logger = require('../server/logger');
  const seen = [];
  const saved = {};
  for (const level of ['info', 'warn', 'error']) {
    saved[level] = Object.getOwnPropertyDescriptor(logger, level);
    logger[level] = (tag, meta) => seen.push([level, tag, meta]);
  }
  const restore = () => {
    for (const level of ['info', 'warn', 'error']) {
      if (saved[level]) Object.defineProperty(logger, level, saved[level]);
      else delete logger[level];
    }
  };
  return { seen, restore };
}

test('a slot the scheduler stepped over is replayed, called out, and still runs', async () => {
  const { withCronHeartbeat } = require('../server/cronJobs');
  const { seen, restore } = captureLogs();
  let ran = 0;
  let result;
  try {
    const wrapped = withCronHeartbeat('test_timer', async () => { ran += 1; return { sent: 1 }; });
    result = await wrapped(new Date(Date.now() - 6000));
  } finally {
    restore();
  }
  assert.equal(ran, 1, 'a replayed slot must still run the job');
  assert.deepEqual(result, { sent: 1 });

  const late = seen.find(([level, tag]) => level === 'warn' && tag === 'cron_tick_late');
  assert.ok(late, 'a badly late tick must leave its own line');
  assert.equal(late[2].timer, 'test_timer');
  assert.ok(late[2].lag_ms >= 5900 && late[2].lag_ms < 8000, `lag_ms should be about 6000, got ${late[2].lag_ms}`);
  assert.match(late[2].slot, /^\d{4}-\d{2}-\d{2}T/);

  const hb = seen.find(([level, tag]) => level === 'info' && tag === 'cron_heartbeat');
  assert.ok(hb, 'the heartbeat must still be logged for a late tick');
  assert.equal(hb[2].ok, true);
  assert.equal(hb[2].worked, true);
  assert.equal(hb[2].slot_recovered, true);
});

test('a tick replayed one second late is marked recovered without the late line', async () => {
  const { withCronHeartbeat } = require('../server/cronJobs');
  const { seen, restore } = captureLogs();
  try {
    const wrapped = withCronHeartbeat('test_timer', async () => ({ count: 0 }));
    await wrapped(new Date(Date.now() - 1200));
  } finally {
    restore();
  }
  const hb = seen.find(([level, tag]) => level === 'info' && tag === 'cron_heartbeat');
  assert.ok(hb);
  assert.equal(hb[2].slot_recovered, true, 'a replayed slot is one second or more behind');
  assert.ok(hb[2].lag_ms >= 1000);
  assert.equal(seen.filter(([level, tag]) => tag === 'cron_tick_late').length, 0, 'a second late is not a stall');
});

test('a tick inside its own second carries no lag warning', async () => {
  const { withCronHeartbeat } = require('../server/cronJobs');
  const { seen, restore } = captureLogs();
  try {
    const wrapped = withCronHeartbeat('test_timer', async () => ({ count: 0 }));
    await wrapped(new Date());
  } finally {
    restore();
  }
  const hb = seen.find(([level, tag]) => level === 'info' && tag === 'cron_heartbeat');
  assert.ok(hb);
  assert.equal(hb[2].slot_recovered, false);
  assert.ok(hb[2].lag_ms < 1000);
  assert.equal(seen.filter(([level, tag]) => tag === 'cron_tick_late').length, 0);
});

test('every scheduled timer recovers a slot the scheduler stepped over', () => {
  const schedules = (source.match(/cron\.schedule\(/g) || []).length;
  const recovers = (source.match(/recoverMissedExecutions: true/g) || []).length;
  assert.equal(recovers, schedules, `every cron.schedule must set recoverMissedExecutions (${recovers} of ${schedules})`);
});

test('the same slot fires once, however many times node-cron replays it', async () => {
  const { withCronHeartbeat } = require('../server/cronJobs');
  const { seen, restore } = captureLogs();
  let ran = 0;
  try {
    const wrapped = withCronHeartbeat('test_dedupe', async () => { ran += 1; return { sent: 1 }; });
    const base = Math.floor((Date.now() - 2000) / 1000) * 1000;
    await wrapped(new Date(base + 150));
    // node-cron's look-back rebuilds the same slot with its milliseconds intact,
    // which is how a single slot came to run twice in production.
    await wrapped(new Date(base + 550));
  } finally {
    restore();
  }
  assert.equal(ran, 1, 'one slot must run the job once');
  assert.equal(seen.filter(([level, tag]) => tag === 'cron_heartbeat').length, 1, 'and leave one heartbeat');
});

test('the next slot still runs after a replayed one', async () => {
  const { withCronHeartbeat } = require('../server/cronJobs');
  const { seen, restore } = captureLogs();
  let ran = 0;
  try {
    const wrapped = withCronHeartbeat('test_next_slot', async () => { ran += 1; return { sent: 1 }; });
    await wrapped(new Date(Date.now() - 1500));
    await wrapped(new Date(Date.now() - 500));
  } finally {
    restore();
  }
  assert.equal(ran, 2, 'a later slot must not be swallowed by the dedupe');
  assert.equal(seen.filter(([level, tag]) => tag === 'cron_heartbeat').length, 2);
});

// The wrapper's early return is a mechanism; what a merchant experiences is the
// effect. This test stands a send in for the effect: if the guard is ever removed
// or refactored, one slot reaches the outbox twice and this fails.
test('a duplicated slot that has real work to do sends once', async () => {
  const { withCronHeartbeat } = require('../server/cronJobs');
  const { restore } = captureLogs();
  const outbox = [];
  try {
    const wrapped = withCronHeartbeat('test_send_once', async () => {
      outbox.push({ to: 'merchant', event: 'low_stock' });
      return { sent: 1 };
    });
    const base = Math.floor((Date.now() - 3000) / 1000) * 1000;
    await wrapped(new Date(base + 120));
    // node-cron's look-back rebuilds the same slot with its milliseconds intact.
    await wrapped(new Date(base + 620));
  } finally {
    restore();
  }
  assert.equal(outbox.length, 1, 'one slot must reach a merchant once');
});
