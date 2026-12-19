'use strict';

// A merchant who speaks into Telegram must not be answered with an instruction
// about link codes. Voice notes are transcribed; unreadable types say so.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const controller = fs.readFileSync(path.join(root, 'server', 'controllers', 'telegramController.js'), 'utf8');
const service = fs.readFileSync(path.join(root, 'server', 'services', 'telegramService.js'), 'utf8');

test('the webhook transcribes a voice note instead of treating it as empty', () => {
  assert.match(controller, /const voice = message\.voice \|\| message\.audio;/);
  assert.match(controller, /const file = await downloadTelegramFile\(voice\.file_id\)/);
  assert.match(controller, /transcribeAudioBuffer\(/);
  assert.match(controller, /text = String\(\(result && result\.text\) \|\| ''\)\.trim\(\)/);
});

test('a failed transcription asks for a retry rather than inventing an instruction', () => {
  assert.match(controller, /لم أتمكن من سماع الرسالة الصوتية/);
  const voiceBlock = controller.slice(
    controller.indexOf('const voice = message.voice'),
    controller.indexOf('// Only a message that genuinely carries no content')
  );
  assert.doesNotMatch(voiceBlock, /كود الربط/, 'the voice path must never fall through to the link-code reply');
});

test('an unreadable message type says so instead of pointing at a link code', () => {
  assert.match(controller, /const unreadable = message\.photo \|\| message\.document/);
  assert.match(controller, /مش بقدر أقرأ النوع ده من الرسائل/);
});

test('the file download uses the two-step Telegram API and never throws', () => {
  assert.match(service, /getApiUrl\('getFile'\)/);
  assert.match(service, /api\.telegram\.org\/file\/bot\$\{BOT_TOKEN\}/);
  assert.match(service, /return null;/, 'an unavailable file must be reported, not thrown');
  assert.match(service, /downloadTelegramFile,/);
});
