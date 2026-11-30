// Verification driver: a double tap on a low window row in the windows sidebar starts its
// rename with the row ABOVE where the keyboard will be, before the keyboard comes up
// (webtmux-ios item 152; resources/js/rename-lift.js, sidebar.js _liftRename).
//
// A fake native host, the side-by-side book pose (the panel region on the right, the sidebar
// in it), touch. The keyboard spans both halves there and the region keeps its size, so a
// row low in the list would end up under the keyboard.
//   Part A — the host knows the keyboard (profile.fieldKeyboard 300): at the moment the
//     name field takes focus (focusin) the row's bottom is already above 720 - 300; the
//     keyboard then comes up (insets.bottom 300) and the row stays above it; Escape ends
//     the rename and the room added at the list's end goes.
//   Part B — the host does not know it yet (no fieldKeyboard): when the keyboard's layout
//     arrives (insets.bottom 300) the row is scrolled above it.
//   Part C — the lowest row with the sidebar scrolled to its end (no room left to scroll):
//     room is added and it too sits above the keyboard at focus.
// BREAK=nolift serves rename-lift.js with keyboardTop() always null: parts A and C must fail.
//
// Run exactly like run.sh does, with DRIVER=verify-rename-keyboard.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 400000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const VP = { width: 1100, height: 720 };
const KB = 300;
const KB_TOP = VP.height - KB;
const BOOK = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, toolbarPlace: 'terminals',
  panelRegion: { x: 560, y: 0, width: 540, height: 720 }, hinge: { x: 550, y: 0, width: 10, height: 720 } };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { webtmuxHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__webtmuxHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.webtmuxHost?.command(n, a), [name, args]);
const setProfile = (page, p) => page.evaluate((p) => window.webtmuxHost?.setProfile(p), p);
async function until(fn, pred, ms = 4000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (pred(v)) return v; await sleep(50); }
  return v;
}

// Pick a low row: the lowest row the list's grid shows (its rows page, item 233) with the
// sidebar at its top ('low'), or scrolled to its end ('last': no room left to scroll).
// Record the field's box when it takes focus, and return the row's centre.
const placeRow = (page, which) => page.evaluate((which) => {
  const sb = window.splitManager.sidebar, sr = sb.shadowRoot;
  const tabs = [...sr.querySelectorAll('.window-tab[data-win]')];
  sb.scrollTop = which === 'last' ? sb.scrollHeight : 0;
  const hb = sb.getBoundingClientRect();
  const shown = (t) => {
    const r = t.getBoundingClientRect(), g = t.closest('.tg-scroller')?.getBoundingClientRect() || hb;
    return r.width > 0 && r.top >= Math.max(hb.top, g.top) - 1 && r.bottom <= Math.min(hb.bottom, g.bottom, innerHeight) + 1;
  };
  const t = tabs.filter(shown).sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0] || tabs[0];
  const r = t.getBoundingClientRect();
  window.__atFocus = null;
  if (!window.__focusHook) {
    window.__focusHook = true;
    sr.addEventListener('focusin', (e) => {
      if (!e.target.classList?.contains('window-edit')) return;
      const q = e.target.getBoundingClientRect();
      window.__atFocus = { top: q.top, bottom: q.bottom };
    });
  }
  return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2), bottom: r.bottom, n: tabs.length, scrollable: sb.scrollHeight > sb.clientHeight };
}, which);
const field = (page) => page.evaluate(() => {
  const sb = window.splitManager.sidebar, i = sb.shadowRoot.querySelector('.window-edit');
  if (!i) return null;
  const q = i.getBoundingClientRect();
  return { top: q.top, bottom: q.bottom, focused: sb.shadowRoot.activeElement === i, pad: sb.style.paddingBottom };
});

async function doubleTap(cdp, p) {
  for (let k = 0; k < 2; k++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    await sleep(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    if (!k) await sleep(90);
  }
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  for (let i = 0; i < 30; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `w${i}`); } catch (e) { /* ignore */ } }
  const open = async (profile) => {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: VP, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    if (process.env.BREAK === 'nolift') {
      await ctx.route('**/js/rename-lift.js', async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: (await res.text()).replace('export function keyboardTop(', 'export function keyboardTop() { return null; }\nfunction unusedKeyboardTop(') });
      });
    }
    await ctx.addInitScript(fakeHost, profile);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await until(() => page.evaluate(() => (window.__hostMsgs || []).some((m) => m.type === 'hello')), (v) => v, 8000);
    await cmd(page, 'showPanel', 'windows');
    await until(() => page.evaluate(() => window.splitManager.sidebar.shadowRoot.querySelectorAll('.window-tab[data-win]').length), (n) => n >= 25, 6000);
    return { ctx, page, cdp: await ctx.newCDPSession(page) };
  };

  // -- Part A: the keyboard's height is known before it comes up --
  {
    const A = { ...BOOK, fieldKeyboard: KB };
    const { ctx, page, cdp } = await open(A);
    const p = await placeRow(page, 'low');
    check('A: setup: a long list, the row below where the keyboard will be', p.n >= 25 && p.bottom > KB_TOP + 20, JSON.stringify(p));
    await doubleTap(cdp, p);
    const at = await until(() => page.evaluate(() => window.__atFocus), (v) => !!v);
    check('A: at focus (before the keyboard) the row is above the keyboard\'s top', !!at && at.bottom <= KB_TOP, JSON.stringify({ at, kbTop: KB_TOP }));
    await setProfile(page, { ...A, insets: { ...Z, bottom: KB } });
    let f = await until(() => field(page), (v) => !!v);
    check('A: the keyboard up: the row stays above it, the field focused', !!f && f.bottom <= KB_TOP && f.top >= 0 && f.focused, JSON.stringify(f));
    await page.keyboard.press('Escape');
    f = await until(() => page.evaluate(() => ({ editing: !!window.splitManager.sidebar.shadowRoot.querySelector('.window-edit'), pad: window.splitManager.sidebar.style.paddingBottom })), (v) => !v.editing);
    check('A: Escape ends the rename and the added room goes', !f.editing && f.pad === '', JSON.stringify(f));
    await page.screenshot({ path: '/src/screenshots/verify/rename-keyboard-A.png' });
    await ctx.close();
  }

  // -- Part B: not known; the keyboard's layout arrives --
  {
    const { ctx, page, cdp } = await open(BOOK);
    const p = await placeRow(page, 'low');
    await doubleTap(cdp, p);
    await until(() => field(page), (v) => !!v && v.focused);
    await setProfile(page, { ...BOOK, insets: { ...Z, bottom: KB } });
    const f = await until(() => field(page), (v) => !!v && v.bottom <= KB_TOP);
    check('B: after the keyboard\'s layout arrives the row is above the keyboard', !!f && f.bottom <= KB_TOP && f.top >= 0, JSON.stringify({ f, kbTop: KB_TOP }));
    await ctx.close();
  }

  // -- Part C: the last row, no room left to scroll --
  {
    const A = { ...BOOK, fieldKeyboard: KB };
    const { ctx, page, cdp } = await open(A);
    const p = await placeRow(page, 'last');
    check('C: setup: the last row sits low, the list scrolled to its end', p.scrollable && p.bottom > KB_TOP + 20, JSON.stringify(p));
    await doubleTap(cdp, p);
    const at = await until(() => page.evaluate(() => window.__atFocus), (v) => !!v);
    check('C: at focus the last row is above the keyboard\'s top (room added at the end)', !!at && at.bottom <= KB_TOP, JSON.stringify({ at, kbTop: KB_TOP }));
    await ctx.close();
  }

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver ran to the end — ' + ((e && e.stack) || e)); process.exit(1); });
