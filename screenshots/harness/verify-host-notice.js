// Verification driver: the page's one-line notice goes to a native host (host bridge feature
// hostNotice, item 318; README § Host bridge, `notice`). A fake host at 402x874 with touch:
//
//   • with the profile flag: hello lists hostNotice and the profile flag; a refusal posts
//     { type: 'notice', text } once and the toolbar draws no .notice line;
//   • without the flag: nothing is posted and the toolbar draws the line as before.
//
// BREAK=1 serves a stub host-bridge.js (no bridge): the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-host-notice.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const TEXT = 'That window is not available here.';
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const line = (page) => page.evaluate(() => {
  const tb = window.splitManager?.toolbar;
  const el = tb?.shadowRoot?.querySelector('.notice');
  return { prop: tb?.notice || '', drawn: !!el && el.getBoundingClientRect().width > 0 };
});

async function open(browser, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/host-bridge.js', (route) => route.fulfill({
      contentType: 'text/javascript', body: 'export function installHostBridge() { return null; }',
    }));
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return page;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  let page = await open(browser, { toolbar: 'recents', hostControls: ALL, hostInput: true, hostNotice: true }, errors);
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check('hello lists hostNotice and the profile flag is true', hello?.features?.includes('hostNotice') && hello.profile.hostNotice === true, JSON.stringify(hello?.profile));
  await page.evaluate((t) => window.splitManager.showNotice(t), TEXT);
  await sleep(500);
  const posted = (await msgs(page)).filter((m) => m.type === 'notice');
  check('a refusal posts { type: notice, text } once', posted.length === 1 && posted[0].text === TEXT && Object.keys(posted[0]).length === 2, JSON.stringify(posted));
  let l = await line(page);
  check('the toolbar draws no line', l.prop === '' && !l.drawn, JSON.stringify(l));
  await page.context().close();

  page = await open(browser, { toolbar: 'recents', hostControls: ALL, hostInput: true }, errors);
  const h2 = (await msgs(page)).find((m) => m.type === 'hello');
  check('flag off: hello still lists the feature, profile flag false', h2?.features?.includes('hostNotice') && h2.profile.hostNotice === false);
  await page.evaluate((t) => window.splitManager.showNotice(t), TEXT);
  await sleep(500);
  check('flag off: nothing is posted', (await msgs(page)).filter((m) => m.type === 'notice').length === 0);
  l = await line(page);
  check('flag off: the toolbar line is set as before', l.prop === TEXT, JSON.stringify(l));

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
