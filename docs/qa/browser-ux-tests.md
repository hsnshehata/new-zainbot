# Optional browser UX checks

These opt-in checks run against local synthetic fixtures, not a production store or merchant account. The standard `npm test` selection and runner are unchanged. Run one command at a time in an isolated QA checkout of the commit under review. Do not point the tests at a live site, database, customer account, or any external channel.

| Command | Scope | Fixture/runtime | Passing result |
| --- | --- | --- | --- |
| `npm run test:browser:layout3-contrast` | Layout 3 product detail contrast, normal CSS | Disposable in-memory MongoDB + Puppeteer | 26 pages; 0 patched CSS responses; MIN >= 4.5; exit 0 |
| `npm run test:browser:layout3-contrast:fallback` | The same 26 cases with the relative-color CSS support rule disabled | Same disposable fixture | 26 patched stylesheets, verified as parsed by the browser; MIN >= 4.5; exit 0 |
| `npm run test:browser:storefront-scroll` | Detail scrolling on multiple storefront layouts and viewports | Disposable in-memory MongoDB + Puppeteer | `STOREFRONT_SCROLL_BROWSER_PASS`, exit 0 |
| `npm run test:browser:chat-logo` | Dashboard chat-logo upload/preview using a generated image | Local static dashboard + mock API fixture + Puppeteer; no real upload | `CHAT_LOGO_BROWSER_PASS`, exit 0 |

## Environment

- Use the repository's supported Node version and installed development dependencies. These Puppeteer-based files require Puppeteer and a working local browser in the QA environment; Puppeteer is not declared as a direct dependency in this version of the repository. A missing browser or dependency is an environment blocker, not a product failure.
- The Mongo-backed checks create a disposable in-memory MongoDB instance and local server on a random port. The MongoDB runtime must be available in the QA environment. Do not use a production database URL or production account credentials.
- The named commands clear `NOSUP` for normal mode and `VISUAL_ONLY` for the full scroll check; the fallback command sets `NOSUP=1` explicitly using the existing cross-env dependency. The test logic is unchanged.
- Optional `QA_EVIDENCE_DIR` points to a writable local directory for screenshots. Use a separate directory per run if retaining both sets. Keep only synthetic images and test logs, not customer records.
- Run browser checks separately from the ordinary Node regression suite so a browser prerequisite or short execution timeout does not hide results from either suite.

Record the exact commit, command, exit status, measured pass/fail counts, and any blocked cases. A printed success label alone is not enough for the fallback check: verify its patched stylesheet counters and CSSOM assertions. Do not report a timeout as an assertion failure or an environment blocker as a pass.
