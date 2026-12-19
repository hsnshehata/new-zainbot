'use strict';

// Point 29 — the app's fonts are served from our own origin, and only the
// weights it uses. The trap this suite exists for: Cairo is the Arabic UI
// font, so a latin-only subset would look perfect in a Latin screenshot and
// silently fall back for every Arabic glyph. The arabic subset is asserted
// per weight, not just "some font file exists".

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workspace = path.resolve(__dirname, '..');
const publicDir = path.join(workspace, 'public');
const fontsCss = fs.readFileSync(path.join(publicDir, 'css', 'fonts.css'), 'utf8');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'fonts') continue;
      walk(full, out);
    } else if (/\.(html|css|js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const sources = walk(publicDir);

test('nothing in the app asks Google for fonts any more', () => {
  for (const file of sources) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      text, /fonts\.googleapis\.com|fonts\.gstatic\.com/,
      `${path.relative(workspace, file)} still points at Google Fonts`
    );
  }
});

test('every @font-face points at a file we actually ship', () => {
  const urls = [...fontsCss.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 20, 'the sheet must declare the app fonts');
  for (const url of urls) {
    assert.match(url, /^\/fonts\/[a-z0-9.\-]+\.woff2$/, `unexpected font url ${url}`);
    const file = path.join(publicDir, url.replace(/^\//, ''));
    assert.ok(fs.existsSync(file), `missing font file for ${url}`);
    const size = fs.statSync(file).size;
    assert.ok(size > 2000, `${url} looks like an error page, not a font (${size} bytes)`);
  }
});

test('every face declares its unicode-range and swaps rather than blocks', () => {
  const faces = fontsCss.split('@font-face').slice(1);
  assert.equal(faces.length, 24, 'twenty-four faces: 12 Cairo, 4 Inter, 4 Space Grotesk, 4 Outfit');
  for (const face of faces) {
    assert.match(face, /unicode-range:/, 'a face without unicode-range is downloaded for every page');
    assert.match(face, /font-display: swap/, 'text must paint before the font arrives');
    assert.match(face, /format\('woff2'\)/);
  }
});

test('Cairo ships the arabic subset for every weight the app uses', () => {
  const cairoWeights = [...fontsCss.matchAll(/font-family: 'Cairo';\s*font-style: normal;\s*font-weight: (\d+);[\s\S]*?url\('\/(fonts\/cairo-\d+-(arabic|latin)\.woff2)'\)/g)];
  const arabic = new Set();
  const latin = new Set();
  for (const match of cairoWeights) {
    if (match[3] === 'arabic') arabic.add(match[1]);
    else latin.add(match[1]);
  }
  for (const weight of ['400', '500', '600', '700', '800', '900']) {
    assert.ok(arabic.has(weight), `Cairo ${weight} has no arabic subset: Arabic text would fall back`);
    assert.ok(latin.has(weight), `Cairo ${weight} has no latin subset: digits and Latin text would fall back`);
  }
});

test('the pages that used to load Google Fonts now load the local sheet', () => {
  const pages = ['chat.html', '404.html', 'dashboard.html', 'login.html', 'register.html', 'index.html'];
  for (const page of pages) {
    const html = fs.readFileSync(path.join(publicDir, page), 'utf8');
    assert.match(
      html, /<link rel="stylesheet" href="\/css\/fonts\.css\?v=/,
      `${page} must link the self-hosted sheet`
    );
  }
});

test('the chat page preloads the arabic faces it renders first, with crossorigin', () => {
  const html = fs.readFileSync(path.join(publicDir, 'chat.html'), 'utf8');
  const preloads = [...html.matchAll(/<link rel="preload" href="([^"]+\.woff2)"[^>]*>/g)];
  assert.ok(preloads.length >= 2, 'the two first-paint faces are preloaded');
  for (const [tag, href] of preloads) {
    assert.match(href, /cairo-\d+-arabic\.woff2$/, 'only the arabic faces the chat page paints are preloaded');
    assert.match(tag, /as="font"/);
    assert.match(tag, /crossorigin/, 'a font preload without crossorigin is fetched twice');
  }
});

test('the store landing template no longer injects a Google Fonts link', () => {
  const source = fs.readFileSync(path.join(publicDir, 'js', 'store-landing.js'), 'utf8');
  assert.doesNotMatch(source, /fonts\.googleapis\.com/);
  assert.match(source, /f\.href = '\/css\/fonts\.css\?v=/);
});
