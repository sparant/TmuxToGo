// Preloaded by run.sh (node -r). Playwright contexts default to colorScheme 'light', and
// since the page follows the OS (term-theme.js appearance, default Follow OS) that would
// make every driver draw the light default (cream) instead of the dark default (soft) it
// was written against. This gives every browser context 'dark' unless the driver asks for
// a scheme itself (the appearance driver does).
const pw = require('playwright');
for (const type of [pw.chromium, pw.firefox, pw.webkit]) {
  if (!type || type.__ttgDark) continue;
  type.__ttgDark = true;
  const launch = type.launch.bind(type);
  type.launch = async (...a) => {
    const browser = await launch(...a);
    for (const m of ['newContext', 'newPage']) {
      const orig = browser[m].bind(browser);
      browser[m] = (o = {}) => orig({ colorScheme: 'dark', ...o });
    }
    return browser;
  };
}
