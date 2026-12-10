// Verification driver: the tap that dismisses the first-run help ends at the help
// (resources/js/tap-eater.js, components/help-overlay.js; worklist item 141).
//
// Before the fix a touch on the help closed it AND went on to the terminal under it, which
// raises the keyboard on the phone (feature tapKeyboard). On a touch screen wide enough for
// the unasked help (a fake native host with tapKeyboard, 800px wide), in Chromium and WebKit:
//   - a tap on the card's text closes the help, and nothing of that touch reaches the page
//     underneath (no touchstart / mousedown / click past the help), and no raiseKeyboard;
//   - the same for a tap on the "Got it" button;
//   - the same for a tap on the bare terminal beside the card;
//   - the very next tap on the terminal is a normal one (it raises the keyboard once).
// Run exactly like run.sh does, with DRIVER=verify-help-tap.js.
const pw = require('playwright');

const URL = 'http://localhost:8090/#ttg-help';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const init = () => {
  window.__hostMsgs = [];
  window.__past = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 2, profile: { toolbar: 'recents', tapKeyboard: true } };
  // What gets past the help: document-level capture runs after the window's, so anything the
  // help swallowed never lands here.
  for (const t of ['touchstart', 'touchend', 'mousedown', 'mouseup', 'click']) {
    document.addEventListener(t, () => window.__past.push(t), true);
  }
};
const raises = (page) => page.evaluate(() => window.__hostMsgs.filter((m) => m.type === 'raiseKeyboard').length);
const past = (page) => page.evaluate(() => window.__past.slice());
const helpMode = (page) => page.evaluate(() => document.querySelector('tmuxtogo-help')?.mode ?? null);
const spot = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector('tmuxtogo-help').shadowRoot.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, sel);
const termSpot = (page) => page.evaluate(() => {
  const r = window.splitManager.focusedView.terminal.element.getBoundingClientRect();
  return { x: r.x + r.width * 0.8, y: r.y + r.height * 0.8 };
});
const overTerminal = (page, p) => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest?.('.xterm') || !!window.splitManager.focusedView.terminal.element.contains(document.elementFromPoint(x, y)), p);

async function fresh(browser) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 800, height: 600 }, deviceScaleFactor: 2, hasTouch: true,
  });
  await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 80 && (await helpMode(page)) !== 'sticky'; i++) await sleep(150);
  await sleep(500);
  return { ctx, page };
}
const errors = [];

async function scenario(browser, label, where) {
  const { ctx, page } = await fresh(browser);
  check(`${label}: the first-run help is up`, (await helpMode(page)) === 'sticky');
  const p = where === 'term' ? await termSpot(page) : await spot(page, where);
  check(`${label}: found the spot to tap`, !!p, JSON.stringify(p));
  if (where === 'term' || where === '.intro h2') check(`${label}: the tap lands over the terminal`, await overTerminal(page, p));
  const r0 = await raises(page);
  const n0 = (await past(page)).length;
  await page.touchscreen.tap(p.x, p.y);
  await sleep(900);
  check(`${label}: the help is closed`, (await helpMode(page)) === null);
  const got = (await past(page)).slice(n0);
  check(`${label}: nothing of the tap reached the page`, got.length === 0, got.join(','));
  check(`${label}: no keyboard was asked for`, (await raises(page)) === r0);
  // The next tap is an ordinary one.
  const t = await termSpot(page);
  await page.touchscreen.tap(t.x, t.y);
  await sleep(700);
  check(`${label}: the next tap on the terminal raises the keyboard once`, (await raises(page)) === r0 + 1, `raises=${await raises(page)}`);
  await ctx.close();
}

(async () => {
  for (const [name, type] of [['chromium', pw.chromium], ['webkit', pw.webkit]]) {
    if (!type) continue;
    let browser;
    try { browser = await type.launch(); } catch (e) { console.log(`SKIP  ${name} not installed`); continue; }
    try {
      await scenario(browser, `${name} text`, '.intro h2');
      await scenario(browser, `${name} button`, '.intro button');
      await scenario(browser, `${name} terminal`, 'term');
    } finally { await browser.close(); }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
