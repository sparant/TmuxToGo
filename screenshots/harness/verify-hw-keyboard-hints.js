// Verification driver: keyboard-shortcut hints in a hosted touch page show only while the
// host says a hardware keyboard is attached (profile field hardwareKeyboard; key-hints.js).
//   A  hosted touch profile without the field: no hints in the split menu (tools) or the
//      Marks panel; B with it: both show; C a live setProfile flip hides then shows them
//      again in the open panel and menu. Run like run.sh with DRIVER=verify-hw-keyboard-hints.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, sidebar: 'floating' };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

async function newPage(browser, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 382, height: 678 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  return { ctx, page };
}

// What the page shows now: the split menu's chord labels, the Marks panel's hint text.
const look = (page) => page.evaluate(() => {
  const m = window.splitManager;
  const tb = m.toolbar;
  // On a touch screen the split chooser is a sheet (FormSheet), else a dropdown.
  const roots = [tb.shadowRoot, tb._formSheet?.root].filter(Boolean);
  const mkeys = roots.reduce((n, r) => n + r.querySelectorAll('.mkey').length, 0);
  const items = roots.flatMap((r) => [...r.querySelectorAll('.mitem')]).filter((b) => /Left \| right|Top \/ bottom/.test(b.textContent)).length;
  const sb = m.sidebar.shadowRoot;
  const marks = sb.querySelector('.mkeys, .mempty');
  const t = marks ? marks.textContent : '';
  return { mkeys, items, marksText: t, marksHint: /the cursor is on|Ctrl\+Alt\+M/.test(t) };
});
const open = (page) => page.evaluate(() => {
  const m = window.splitManager;
  m.toolbar.toolsOpen = true;
  m.toolbar.splitMenuOpen = true;
  window.tmuxToGoHost.command('toggleSidebar', { section: 'marks' });
});
// A profile change may close the split menu; it is opened again to read its labels.
const flip = async (page, hw) => {
  await page.evaluate((p) => window.tmuxToGoHost.setProfile(p), { ...BASE, hardwareKeyboard: hw });
  await sleep(300);
  await page.evaluate(() => { window.splitManager.toolbar.toolsOpen = true; window.splitManager.toolbar.splitMenuOpen = true; });
};

async function run(browser, errors, name, profile, expectHints) {
  const { ctx, page } = await newPage(browser, profile, errors);
  // The first open is dropped while the page settles (a hello re-applies the profile).
  await open(page);
  await sleep(1000);
  await page.evaluate(() => { window.splitManager.toolbar.toolsOpen = true; window.splitManager.toolbar.splitMenuOpen = true; });
  await sleep(1000);
  const l = await look(page);
  check(`${name}: split menu opened`, l.items === 2, JSON.stringify(l));
  check(`${name}: tools menu chords ${expectHints ? 'shown' : 'hidden'}`, expectHints ? l.mkeys >= 2 : l.mkeys === 0, `mkey=${l.mkeys}`);
  check(`${name}: Marks hint ${expectHints ? 'shown' : 'hidden'}`, l.marksHint === expectHints, JSON.stringify(l.marksText));
  return { ctx, page };
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  let r = await run(browser, errors, 'A no field', BASE, false);
  await r.ctx.close();
  r = await run(browser, errors, 'A2 field false', { ...BASE, hardwareKeyboard: false }, false);
  await r.ctx.close();
  r = await run(browser, errors, 'B field true', { ...BASE, hardwareKeyboard: true }, true);
  const echo = await r.page.evaluate(() => window.tmuxToGoHost.getProfile().hardwareKeyboard);
  check('B: profile echoes hardwareKeyboard true', echo === true, String(echo));
  await flip(r.page, false); await sleep(600);
  let l = await look(r.page);
  check('C live: field flipped to false hides both', l.mkeys === 0 && !l.marksHint, JSON.stringify(l));
  await flip(r.page, true); await sleep(600);
  l = await look(r.page);
  check('C live: field flipped to true shows both', l.mkeys >= 2 && l.marksHint, JSON.stringify(l));
  await r.ctx.close();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });
