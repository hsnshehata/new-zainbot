'use strict';

// Fonts and icon fonts are served from our own origin, and only the glyphs the
// app actually renders are shipped. A third-party CDN is a second connection to
// open before the page can paint, and a full icon font is ~274KB for the ~150
// icons we use.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const publicDir = path.join(root, 'public');
const read = (p) => fs.readFileSync(p, 'utf8');
const html = (name) => read(path.join(publicDir, name));

const PAGES_6 = ['dashboard.html', 'index.html', 'landing.html', 'login.html', 'register.html', 'store.html'];

test('no page loads an icon font or stylesheet from a third-party CDN', () => {
  for (const page of [...PAGES_6, 'chat.html']) {
    const source = html(page);
    assert.doesNotMatch(source, /cdnjs\.cloudflare\.com/, `${page} still loads from cdnjs`);
    assert.doesNotMatch(source, /cdn\.jsdelivr\.net/, `${page} still loads from jsdelivr`);
    assert.doesNotMatch(source, /fonts\.googleapis\.com|fonts\.gstatic\.com/, `${page} still loads from Google Fonts`);
  }
});

test('every page points at the vendored stylesheet for its version', () => {
  for (const page of PAGES_6) {
    assert.match(html(page), /\/icons\/fa\/6\/fontawesome-6\.css\?v=/, `${page} must use the vendored FA 6`);
  }
  assert.match(html('chat.html'), /\/icons\/fa\/5\/fontawesome-5\.css\?v=/, 'the chat page must use the vendored FA 5');
});

test('the vendored stylesheets reference only files that exist', () => {
  for (const version of ['5', '6']) {
    const dir = path.join(publicDir, 'icons', 'fa', version);
    const css = read(path.join(dir, `fontawesome-${version}.css`));
    const urls = [...css.matchAll(/url\(\.\/([^)]+)\)/g)].map((m) => m[1]);
    assert.ok(urls.length >= 3, `version ${version} must declare its font faces`);
    for (const url of urls) {
      assert.ok(fs.existsSync(path.join(dir, url)), `missing vendored font ${version}/${url}`);
    }
    const remote = [...css.matchAll(/url\(\s*['"]?(https?:[^)'"]+)/g)].map((m) => m[1]);
    assert.deepEqual(remote, [], `version ${version} still points at a remote asset`);
  }
});

test('the icon fonts are subsets, not the full files', () => {
  // Full Font Awesome webfonts are 78KB-156KB each; the subset is a fraction.
  for (const version of ['5', '6']) {
    const dir = path.join(publicDir, 'icons', 'fa', version);
    for (const file of ['fa-solid-900.woff2', 'fa-regular-400.woff2', 'fa-brands-400.woff2']) {
      const size = fs.statSync(path.join(dir, file)).size;
      assert.ok(size > 0, `${version}/${file} is empty`);
      assert.ok(size < 20000, `${version}/${file} is ${size} bytes - looks like the full font, not a subset`);
    }
  }
});

test('the stylesheet keeps the icons the app uses and drops the rest', () => {
  const css = read(path.join(publicDir, 'icons', 'fa', '6', 'fontawesome-6.css'));
  for (const used of ['fa-user', 'fa-bars', 'fa-trash', 'fa-paper-plane', 'fa-chart-line', 'fa-bell']) {
    // aliases share a rule, so match the selector rather than a whole declaration
    assert.match(css, new RegExp(`\\.${used}:before[,{]`), `${used} is used in the app and must survive`);
  }
  assert.doesNotMatch(css, /\.fa-dragon:before/, 'an icon the app never uses must not ship');
  // the shared classes have to survive, or the kept icons would not render
  assert.match(css, /\.fa,\.fa-brands/);
});

test('the chat page no longer requests a dead uuid script', () => {
  assert.doesNotMatch(html('chat.html'), /uuid/i, 'the uuidv4 script 404s and nothing uses it');
});

test('our own font stylesheet declares only local files', () => {
  const css = read(path.join(publicDir, 'css', 'fonts.css'));
  assert.doesNotMatch(css, /https?:\/\//, 'fonts.css must not reference a remote font');
  const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(urls.length > 0);
  for (const url of urls) {
    assert.ok(fs.existsSync(path.join(publicDir, url.replace(/^\//, ''))), `missing font file ${url}`);
  }
});

test('every icon class the app uses has a glyph in the vendored stylesheet', () => {
  // The safety net for subsetting: a class used somewhere in the app whose rule
  // was pruned would render as an empty box. Walk the same sources the build
  // walks and require each one to be present.
  const glob = (dir, ext) => fs.readdirSync(dir)
    .filter((f) => f.endsWith(ext))
    .map((f) => path.join(dir, f));
  const sources = [
    ...glob(publicDir, '.html').filter((f) => !f.endsWith('chat.html')),
    ...glob(path.join(publicDir, 'js'), '.js').filter((f) => !f.endsWith('chat.js')),
    ...glob(path.join(publicDir, 'css'), '.css'),
    path.join(publicDir, 'style.css'),
  ];
  const used = new Set();
  for (const file of sources) {
    for (const m of read(file).matchAll(/\bfa-([a-z0-9-]+)\b/g)) used.add(m[1]);
  }
  const css6 = read(path.join(publicDir, 'icons', 'fa', '6', 'fontawesome-6.css'));
  const css5 = read(path.join(publicDir, 'icons', 'fa', '5', 'fontawesome-5.css'));
  // Two classes the app references were never in Font Awesome Free 6.5.1 - they
  // are Pro-only names, so they rendered as nothing before this change too. They
  // are listed here rather than silently tolerated: swapping them for free
  // equivalents would change what those two buttons look like.
  const NEVER_IN_FREE = new Set(['user-headset', 'box-check']);
  const missing = [];
  for (const name of used) {
    const hasGlyph = new RegExp(`\\.fa-${name}:before[,{]`).test(css6);
    const isUtility = new RegExp(`\\.fa-${name}[,{]`).test(css6) || new RegExp(`\\.fa-${name}[,{]`).test(css5);
    if (!hasGlyph && !isUtility && !NEVER_IN_FREE.has(name)) missing.push(name);
  }
  assert.deepEqual(missing, [], `these classes are used in the app but have no rule in the vendored stylesheet: ${missing.join(', ')}`);
});

test('no ignore file excludes the vendored icon assets', () => {
  // These files were written into public/vendor first, which both .gitignore and
  // .dockerignore exclude by the bare name 'vendor': the HTML shipped pointing at
  // a path that was never committed, and every page lost its icons on deploy.
  const asset = 'public/icons/fa/6/fontawesome-6.css';
  for (const file of ['.gitignore', '.dockerignore']) {
    const lines = read(path.join(root, file)).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    for (const line of lines) {
      const pattern = line.replace(/^\//, '').replace(/\/$/, '');
      if (!pattern) continue;
      assert.ok(
        !(asset === pattern || asset.startsWith(`${pattern}/`)),
        `${file} excludes the vendored icons with the pattern "${line}"`
      );
    }
  }
});
