# Optional browser UX checks

These opt-in checks run against local synthetic fixtures, not a production store or merchant account. The standard `npm test` selection and runner are unchanged. Run one command at a time in an isolated QA checkout of the commit under review. Do not point the tests at a live site, database, customer account, or any external channel.

| Command | Scope | Fixture/runtime | Passing result |
| --- | --- | --- | --- |
| `npm run test:browser:layout3-contrast` | Layout 3 product detail contrast, normal CSS | Disposable in-memory MongoDB + Puppeteer | 26 pages; 0 patched CSS responses; MIN >= 4.5; exit 0 |
| `npm run test:browser:layout3-contrast:fallback` | The same 26 cases with the relative-color CSS support rule disabled | Same disposable fixture | 26 patched stylesheets, verified as parsed by the browser; MIN >= 4.5; exit 0 |
| `npm run test:browser:storefront-scroll` | Detail scrolling on multiple storefront layouts and viewports | Disposable in-memory MongoDB + Puppeteer | `STOREFRONT_SCROLL_BROWSER_PASS`, exit 0 |
| `npm run test:browser:chat-logo` | Dashboard chat-logo upload/preview using a generated image | Local static dashboard + mock API fixture + Puppeteer; no real upload | `CHAT_LOGO_BROWSER_PASS`, exit 0 |
| `npm run test:browser:catalog-inventory` | Unknown-quantity storefront notice across layouts 1-3 | Disposable in-memory MongoDB + local app + Puppeteer | `CATALOG_NOTICE_PASS <layout>`, exit 0 |
| `npm run test:browser:catalog-reconciliation` | Dashboard reconciliation preview/confirm flow | Local static dashboard + intercepted API fixture + Puppeteer; no live account or inventory write | `CATALOG_RECONCILIATION_BROWSER_PASS <dir>`, exit 0 |
| `npm run test:browser:chat-links` | Chat link origin, deep-link and safe-markup rendering | Disposable in-memory MongoDB + stubbed AI responses + Puppeteer | `CHAT_LINK_BROWSER_PASS`, exit 0 |
| `npm run test:browser:kit-gallery` | Detail-gallery placeholder recovery after a later broken thumbnail | Disposable in-memory MongoDB + local app + Puppeteer | `KIT_GALLERY_RECOVERY_PASS <cases>`, exit 0 |
| `npm run test:browser:notification-content` | Notification formatter output stays literal text and inert | Puppeteer only; exported formatters, no dispatch or provider call | `NOTIFICATION_CONTENT_BROWSER_PASS`, exit 0 |
| `npm run test:browser:storefront-content` | Hostile store/product/category text stays literal on every storefront layout | Disposable in-memory MongoDB + local app + Puppeteer | `STOREFRONT_CONTENT_BROWSER_PASS`, exit 0 |
| `npm run test:browser:standalone` | The six standalone checks above, run one after another in this order | Same fixtures as each individual command | Each file's own pass label; the chain stops at the first non-zero exit |

`npm run test:browser:standalone` covers exactly the six standalone checks listed above. The dashboard, storefront kit, layout 3 contrast (both modes), storefront scroll and chat-logo checks have their own commands and are not part of that chain; run them separately. `npm test` still collects only `*.test.js` files and never runs a `.browser.js` file.

## Environment

- Use the repository's supported Node version and installed development dependencies. These Puppeteer-based files require Puppeteer and a working local browser in the QA environment; Puppeteer is not declared as a direct dependency in this version of the repository. A missing browser or dependency is an environment blocker, not a product failure.
- The Mongo-backed checks create a disposable in-memory MongoDB instance and local server on a random port. The MongoDB runtime must be available in the QA environment. Do not use a production database URL or production account credentials.
- The named commands clear `NOSUP` for normal mode and `VISUAL_ONLY` for the full scroll check; the fallback command sets `NOSUP=1` explicitly using the existing cross-env dependency. The test logic is unchanged.
- Optional `QA_EVIDENCE_DIR` points to a writable local directory for screenshots. Use a separate directory per run if retaining both sets. Keep only synthetic images and test logs, not customer records.
- Run browser checks separately from the ordinary Node regression suite so a browser prerequisite or short execution timeout does not hide results from either suite.

Record the exact commit, command, exit status, measured pass/fail counts, and any blocked cases. A printed success label alone is not enough for the fallback check: verify its patched stylesheet counters and CSSOM assertions. Do not report a timeout as an assertion failure or an environment blocker as a pass.
