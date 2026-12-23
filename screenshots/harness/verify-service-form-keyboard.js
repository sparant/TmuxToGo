// Verification driver: the Services form's fields stay above the app's keyboard (tmuxtogo-ios
// item 285; resources/js/field-lift.js).
//
// The app draws its keyboard over the web view without resizing it and tells the page the
// space it takes (profile.fieldKeyboard before it is up, insets.bottom while it is), so the
// browser's own "scroll the focused field into view" leaves a field low in the Windows
// sidebar under the keyboard.
//
// A fake native host, the closed phone's full-screen Windows list (panelFull) in a short
// landscape viewport (678×382), touch, a fake launcher with services, enough windows that
// the Services group is below the fold:
//   Part A — the keyboard's space known (fieldKeyboard 200): the Add form open, the list
//     scrolled so the Path field (the last) sits just above the list's bottom edge, below the keyboard's top. Focused,
//     it is fully above the keyboard's top and below the list's sticky head; the keyboard
//     then comes up (insets.bottom 200) and it stays there; focus moves to Name, then Port:
//     each in view the same way; focus leaving the form takes the added room away.
//   Part B — the same profile without a keyboard space: focusing Path moves nothing.
//   Part C — no host (a desktop browser, same size): focusing Path moves nothing, no room.
//   Part D — Return in the Path field saves: under a name already registered the form stays and
//     says why (what a UI run saw on a remote that kept an earlier run's service); under a free
//     name it saves and the form closes.
//   Part D also: the refusal's text is fully above the keyboard's top (item 312).
//   Part E — a finger's tap on a field with the keyboard's space already known: the field is
//     lifted, and the tap stays a tap on that field (the list moved under the finger inside the
//     tap, its click landed on the list's bare background, and that closes the full-screen list).
// BREAK=nolift serves field-lift.js with hostKeyboardSpace() always 0: part A must fail.
//
// Run exactly like run.sh does, with DRIVER=verify-service-form-keyboard.js.
const { chromium } = require('playwright');
const { CONFIG_ROUTE } = require('./launch-config-route.js');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const TOKEN = 'svc-tok';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const VP = { width: 678, height: 382 };
const KB = 200;
const KB_TOP = VP.height - KB;
const FULL = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z,
  hostInput: true, sidebar: 'floating', panelFull: true };
const SERVICES = ['grafana', 'notebook', 'docs', 'metrics'].map((name, i) => ({
  name, port: 3000 + i, path: '', url: `http://127.0.0.1:${3000 + i}/`, frameable: true, alive: true }));

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const setProfile = (page, p) => page.evaluate((p) => window.tmuxToGoHost?.setProfile(p), p);
async function until(fn, pred, ms = 6000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { try { v = await fn(); if (pred(v)) return v; } catch (e) { /* not yet */ } await sleep(60); }
  return v;
}

// The box the form scrolls in: the nearest scrolling ancestor of its Path field, across the
// sidebar's shadow root (the sidebar itself when full screen).
const BOX_FN = `(function boxOf(el) {
  for (let n = el && el.parentNode; n; n = n.parentNode || n.host) {
    if (n.nodeType !== 1) continue;
    const oy = getComputedStyle(n).overflowY;
    if (oy === 'auto' || oy === 'scroll') return n;
  }
  return document.querySelector('tmuxtogo-sidebar');
})`;

// The form's fields, the list's box and its sticky head, as the page lays them out now.
const measure = (page) => page.evaluate((BOX_FN) => {
  const sr = document.querySelector('tmuxtogo-sidebar').shadowRoot;
  const sb = eval(BOX_FN)(sr.querySelector('.svc-in-path'));
  const r = (el) => { if (!el) return null; const q = el.getBoundingClientRect(); return { top: Math.round(q.top), bottom: Math.round(q.bottom) }; };
  const head = sr.querySelector('.full-head');
  const b = sb.getBoundingClientRect();
  return {
    name: r(sr.querySelector('.svc-in-name')), port: r(sr.querySelector('.svc-in-port')), path: r(sr.querySelector('.svc-in-path')),
    active: sr.activeElement?.className || null, scrollTop: Math.round(sb.scrollTop), pad: sb.style.paddingBottom,
    boxTop: Math.round(b.top), boxBottom: Math.round(b.bottom), headBottom: head ? Math.round(head.getBoundingClientRect().bottom) : Math.round(b.top),
  };
}, BOX_FN);
const focus = (page, sel) => page.evaluate(async (sel) => {
  const sb = document.querySelector('tmuxtogo-sidebar');
  await sb.updateComplete;
  sb.shadowRoot.querySelector(sel).focus({ preventScroll: false });
}, sel);
// A field fully between the head and the keyboard's top (the viewport's bottom without one).
const inView = (m, k, kbTop) => !!m[k] && m[k].top >= m.headBottom - 1 && m[k].bottom <= kbTop && m[k].bottom <= m.boxBottom + 1;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  for (let i = 0; i < 14; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `w${i}`); } catch (e) { /* ignore */ } }

  const open = async (profile, { touch = true } = {}) => {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: VP, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch });
    if (process.env.BREAK === 'nolift') {
      await ctx.route('**/js/field-lift.js', async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: (await res.text()).replace('export function hostKeyboardSpace(profile) {', 'export function hostKeyboardSpace(profile) { return 0;') });
      });
    }
    await ctx.route(CONFIG_ROUTE, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replace(/var tmuxtogo_launch_token = '[^']*';/, `var tmuxtogo_launch_token = '${TOKEN}';`) });
    });
    await ctx.route(/\/_launcher\/services(\/detect)?(\?|$)/, (route) => {
      if (route.request().url().includes('/detect')) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SERVICES) });
    });
    if (profile) await ctx.addInitScript(fakeHost, profile);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
    if (profile) {
      await until(() => page.evaluate(() => (window.__hostMsgs || []).some((m) => m.type === 'hello')), (v) => v, 8000);
      await page.evaluate(() => window.tmuxToGoHost.command('toggleSidebar'));
      await until(() => page.evaluate(() => document.querySelector('tmuxtogo-sidebar').getBoundingClientRect().width), (w) => w > 100);
    } else {
      await page.evaluate(async () => {
        const sb = document.querySelector('tmuxtogo-sidebar');
        if (typeof sb.show === 'function') sb.show(); else if ('open' in sb) sb.open = true;
        sb.requestUpdate();
        await sb.updateComplete;
      });
    }
    await page.evaluate(() => window.tmuxtogo.manager.services.model.refresh());
    const n = await until(() => page.evaluate(() => document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelectorAll('.services-group .svc-row[data-service]').length), (v) => v === SERVICES.length);
    // The Add form, its Path field low in the list.
    await page.evaluate(async (BOX_FN) => {
      const sb = document.querySelector('tmuxtogo-sidebar');
      sb.shadowRoot.querySelector('.svc-add').click();
      await sb.updateComplete;
      const box = eval(BOX_FN)(sb.shadowRoot.querySelector('.svc-in-path'));
      // Path just above the box's bottom edge: in view as far as the browser can tell.
      const path = sb.shadowRoot.querySelector('.svc-in-path');
      box.scrollTop += path.getBoundingClientRect().bottom - (box.getBoundingClientRect().bottom - 6);
    }, BOX_FN);
    await until(() => measure(page), (m) => !!m.path);
    return { ctx, page, n };
  };

  // -- Part A: a host with the keyboard's space --
  {
    const A = { ...FULL, fieldKeyboard: KB };
    const { ctx, page, n } = await open(A);
    let m = await measure(page);
    check('A: setup: the Services group listed, the Add form open, Path below the keyboard\'s top',
      n === SERVICES.length && !!m.path && m.path.bottom > KB_TOP + 10, JSON.stringify({ n, m, kbTop: KB_TOP }));
    await focus(page, '.svc-in-path');
    m = await measure(page);
    check('A: Path focused: fully above the keyboard\'s top, below the head', m.active === 'svc-in-path' && inView(m, 'path', KB_TOP), JSON.stringify({ m, kbTop: KB_TOP }));
    await setProfile(page, { ...A, insets: { ...Z, bottom: KB } });
    m = await until(() => measure(page), (v) => inView(v, 'path', KB_TOP));
    check('A: the keyboard up (insets.bottom): Path stays above it, focused', m.active === 'svc-in-path' && inView(m, 'path', KB_TOP), JSON.stringify(m));
    await page.screenshot({ path: '/src/screenshots/verify/service-form-keyboard-A.png' });
    await focus(page, '.svc-in-name');
    m = await measure(page);
    check('A: focus moves to Name: in view above the keyboard', m.active === 'svc-in-name' && inView(m, 'name', KB_TOP), JSON.stringify(m));
    await focus(page, '.svc-in-port');
    m = await measure(page);
    check('A: then Port: in view above the keyboard', m.active === 'svc-in-port' && inView(m, 'port', KB_TOP), JSON.stringify(m));
    await focus(page, '.svc-in-path');
    m = await measure(page);
    check('A: back to Path: in view above the keyboard', m.active === 'svc-in-path' && inView(m, 'path', KB_TOP), JSON.stringify(m));
    await page.evaluate(() => document.querySelector('tmuxtogo-sidebar').shadowRoot.activeElement?.blur());
    m = await measure(page);
    check('A: focus leaving the form takes the added room away', m.pad === '', JSON.stringify(m));
    await ctx.close();
  }

  // -- Part B: a host, no keyboard space reported --
  {
    const { ctx, page } = await open(FULL);
    const before = await measure(page);
    await focus(page, '.svc-in-path');
    const after = await measure(page);
    check('B: no keyboard space: focusing Path moves nothing, adds no room',
      after.active === 'svc-in-path' && after.scrollTop === before.scrollTop && after.pad === '' && after.path.top === before.path.top,
      JSON.stringify({ before, after }));
    await ctx.close();
  }

  // -- Part C: no host --
  {
    const { ctx, page } = await open(null, { touch: false });
    const before = await measure(page);
    await focus(page, '.svc-in-path');
    const after = await measure(page);
    check('C: no host: focusing Path moves nothing, adds no room',
      after.active === 'svc-in-path' && after.scrollTop === before.scrollTop && after.pad === '' && !!after.path && after.path.top === before.path.top,
      JSON.stringify({ before, after }));
    await ctx.close();
  }

  // -- Part D: Return in Path --
  {
    const { ctx, page } = await open({ ...FULL, fieldKeyboard: KB, insets: { ...Z, bottom: KB } });
    const fill = (name, port) => page.evaluate(async ({ name, port }) => {
      const sb = document.querySelector('tmuxtogo-sidebar');
      for (const [sel, v] of [['.svc-in-name', name], ['.svc-in-port', port]]) {
        const el = sb.shadowRoot.querySelector(sel);
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }, { name, port });
    const form = () => page.evaluate(() => {
      const sr = document.querySelector('tmuxtogo-sidebar').shadowRoot;
      return { open: !!sr.querySelector('.svc-form'), err: sr.querySelector('.svc-err')?.textContent || '' };
    });
    await fill('grafana', '18799');
    await focus(page, '.svc-in-path');
    await page.keyboard.press('Enter');
    const dup = await until(form, (v) => !!v.err);
    check('D: Return in Path under a registered name: the form stays and says why', dup.open && dup.err === 'duplicate name: grafana', JSON.stringify(dup));
    // Item 312: the reason is above the keyboard, not under it.
    await sleep(200);
    const seen = await page.evaluate(() => {
      const e = document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.svc-err');
      const q = e.getBoundingClientRect();
      return { top: q.top, bottom: q.bottom };
    });
    check('D: the refusal is fully above the keyboard (312)', seen.top >= 0 && seen.bottom <= KB_TOP, JSON.stringify({ seen, KB_TOP }));
    await fill('x1', '18799');
    await focus(page, '.svc-in-path');
    await page.keyboard.press('Enter');
    const free = await until(form, (v) => !v.open);
    check('D: Return in Path under a free name: saved, the form closes', !free.open, JSON.stringify(free));
    await ctx.close();
  }

  // -- Part E: a finger's tap on a field, the keyboard's space known --
  for (const [label, profile] of [
    ['the keyboard down, its space known', { ...FULL, fieldKeyboard: KB }],
    ['the keyboard up', { ...FULL, fieldKeyboard: KB, insets: { ...Z, bottom: KB } }],
  ]) {
    const { ctx, page } = await open(FULL);
    // Placed before the space is known, so that nothing has lifted the field yet.
    await setProfile(page, profile);
    await page.evaluate(async (BOX_FN) => {
      const sb = document.querySelector('tmuxtogo-sidebar');
      await sb.updateComplete;
      const path = sb.shadowRoot.querySelector('.svc-in-path');
      const box = eval(BOX_FN)(path);
      const low = Math.min(box.getBoundingClientRect().bottom, window.innerHeight) - 6;
      box.scrollTop += path.getBoundingClientRect().bottom - low;
    }, BOX_FN);
    const before = await measure(page);
    const at = await page.evaluate(() => {
      const q = document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.svc-in-path').getBoundingClientRect();
      return { x: q.left + 40, y: q.top + q.height / 2 };
    });
    await page.touchscreen.tap(at.x, at.y);
    const state = () => page.evaluate(() => {
      const sb = document.querySelector('tmuxtogo-sidebar');
      return { collapsed: sb.collapsed, active: sb.shadowRoot.activeElement?.className || null };
    });
    await sleep(500);
    const st = await state();
    const m = await measure(page);
    check(`E (${label}): a tap on Path leaves the list open with Path focused`, !st.collapsed && st.active === 'svc-in-path', JSON.stringify({ st, at, before }));
    check(`E (${label}): Path is above the keyboard's top`, !st.collapsed && m.path.bottom > 0 && m.path.bottom <= KB_TOP, JSON.stringify(m));
    await ctx.close();
  }

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver ran to the end — ' + ((e && e.stack) || e)); process.exit(1); });
