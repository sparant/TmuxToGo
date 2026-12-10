// Verification driver: the touch drag grips, in WebKit (Playwright's build — the engine
// of the iPhone app's web view).
//
// The report (iPhone app, 2026-11-17): "i can sorta drag recents around. but there is
// no grip and i can't drag windows around in the windows side bar." The grip was the
// braille "⠿" in the page's font: where the device's fonts lack that symbol it draws
// nothing — an empty box nobody can see — and the tabs and rows were still draggable,
// so WebKit's own long-press lift ("sorta") carried a tab off with no drop.
//
// In WebKit, touch on (hasTouch), a touch-and-hold (hold-touch.js: a tap now SELECTS on
// rows, session tabs and recents tabs; the ~450 ms hold is what arms them) to arm:
//   1. an armed window row (the app's closed full-screen list), an armed window row in
//      the fold's panel region, an armed session tab, a tapped recents tab and a pinned
//      bar tile each show a grip: its box at least 28×44 px (a tile's label grip reaches
//      44 px up into the frame), inside its row / tab and the viewport, the element on
//      top at its centre, with its six dots DRAWN (a CSS gradient on ::after, no glyph);
//      no grip carries text;
//   2. rows and tabs refuse the system's own lift on a touch screen
//      (-webkit-user-drag: none), the grips too, and no callout;
//   3. a drag from each grip — WebKit's Linux build has no way to inject a moving
//      finger, so the grip is driven with touch events built in the page (the same
//      handlers a finger reaches): the row moves to the top of the list (tmux order),
//      the session tab moves after the last, the recents tab moves later in the strip,
//      the pinned tile moves later in the bar; the touchstart on the grip was cancelled
//      (no scroll, no system drag).
// Screenshots (WebKit): screenshots/verify/grip-webkit-{row,panel,session,tab,tile}.png.
// BREAK=glyph serves the old grip (the "⠿" text, no drawn dots): the dots checks fail.
// Run exactly like run.sh does, with DRIVER=verify-grip-webkit.js.
const pw = require('playwright');
const { holdAt } = require('./hold-touch');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const SHOTS = '/src/screenshots/verify';
const BREAK = process.env.BREAK || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const base = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true, insets: Z };
const FULL = { ...base, sidebar: 'floating', panelFull: true };
const CLOSED = { ...base, sidebar: 'floating' };
const PANEL = { ...base, panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } };
const fakeHost = (profile) => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const helpers = () => {
  window.__deepTop = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    return el;
  };
  window.__within = (el, top) => { for (let n = top; n; n = n.parentNode || n.host) if (n === el) return true; return false; };
  // Judge a grip: its box, its container, on top, dots drawn.
  window.__grip = (g, container) => {
    if (!g) return null;
    const b = g.getBoundingClientRect(), c = container.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const after = getComputedStyle(g, '::after');
    const before = getComputedStyle(g, '::before');
    // A tile's label grip extends its target upward with ::before (44 px tall).
    const reach = before.content && before.content !== 'none' ? parseFloat(before.height) || 0 : 0;
    return {
      w: Math.round(b.width), h: Math.round(Math.max(b.height, reach)),
      inside: b.left >= c.left - 1 && b.right <= c.right + 1 && b.top >= c.top - 1 && b.bottom <= c.bottom + 1,
      inView: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight,
      onTop: window.__within(g, window.__deepTop(x, y)),
      dots: /radial-gradient/.test(after.backgroundImage) && parseFloat(after.width) >= 8 && parseFloat(after.height) >= 12,
      text: g.textContent,
      userDrag: getComputedStyle(g).webkitUserDrag || getComputedStyle(g).getPropertyValue('-webkit-user-drag'),
      x: Math.round(x), y: Math.round(y),
    };
  };
  // A drag from the grip, with touch events made in the page (WebKit/Linux cannot inject
  // a moving finger). Each event carries touches/changedTouches as a finger's would.
  window.__touchDrag = async (g, to, steps = 12) => {
    const b = g.getBoundingClientRect();
    const from = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    const mk = (type, x, y, ended = false) => {
      const t = { identifier: 42, clientX: x, clientY: y, pageX: x, pageY: y, target: g };
      const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'targetTouches', { value: ended ? [] : [t] });
      Object.defineProperty(ev, 'changedTouches', { value: [t] });
      return ev;
    };
    const start = mk('touchstart', from.x, from.y);
    g.dispatchEvent(start);
    const prevented = start.defaultPrevented;
    for (let i = 1; i <= steps; i++) {
      const x = from.x + ((to.x - from.x) * i) / steps, y = from.y + ((to.y - from.y) * i) / steps;
      g.dispatchEvent(mk('touchmove', x, y));
      await new Promise((r) => setTimeout(r, 25));
    }
    await new Promise((r) => setTimeout(r, 300));
    g.dispatchEvent(mk('touchend', to.x, to.y, true));
    return prevented;
  };
};

async function newPage(browser, vp, profile) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: vp[0], height: vp[1] }, hasTouch: true, isMobile: false, deviceScaleFactor: 2 });
  if (BREAK === 'glyph') {
    const patch = (glob, pairs) => ctx.route(glob, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      for (const [a, b] of pairs) { if (!body.includes(a)) console.log('BREAK: replacement did not apply ' + a.slice(0, 40)); body = body.split(a).join(b); }
      await route.fulfill({ response: res, body });
    });
    await patch('**/js/components/sidebar.js', [[".ttg-grip::after {", ".ttg-grip-x::after {"], ["g.className = 'ttg-grip';", "g.className = 'ttg-grip'; g.textContent = '⠿';"]]);
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  await ctx.addInitScript(helpers);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors };
}
const order = () => tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n');
const gripOK = (j) => !!j && j.w >= 28 && j.h >= 44 && j.inside && j.inView && j.onTop && j.dots && !j.text.trim();
const S = (j) => JSON.stringify(j);

async function openSidebar(page, region) {
  await page.evaluate((region) => {
    const m = window.splitManager;
    if (region) window.tmuxToGoHost.command('showPanel', 'sidebar');
    else if (m.sidebar.collapsed) { if (window.tmuxToGoHost) window.tmuxToGoHost.command('toggleSidebar'); else m.sidebar.collapsed = false; }
  }, region);
  await sleep(900);
}
async function armRow(page, sel) {
  const p = await page.evaluate((sel) => {
    const el = window.splitManager.sidebar.shadowRoot.querySelector(sel);
    el.scrollIntoView({ block: 'center' });
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + 24), y: Math.round(b.top + b.height / 2) };
  }, sel);
  await holdAt(page, p.x, p.y);
  await sleep(600);   // the armed item widens over its 0.2 s transition
}
const sbGrip = (page, sel) => page.evaluate((sel) => {
  const el = window.splitManager.sidebar.shadowRoot.querySelector(sel);
  return el ? window.__grip(el.querySelector(':scope > .ttg-grip'), el) : null;
}, sel);

async function rowPart(browser, tag, vp, profile, region) {
  const L = `${tag}: armed window row`;
  const { ctx, page, errors } = await newPage(browser, vp, profile);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await openSidebar(page, region);
  const before = order();
  const last = before[before.length - 1];
  const sel = `.window-tab[data-win="${last}"]`;
  await armRow(page, sel);
  const j = await sbGrip(page, sel);
  check(`${L}: shows a grip ≥ 28×44, inside the row and the viewport, on top, six dots drawn, no glyph`, gripOK(j), S(j));
  const nd = await page.evaluate((sel) => getComputedStyle(window.splitManager.sidebar.shadowRoot.querySelector(sel)).getPropertyValue('-webkit-user-drag'), sel);
  check(`${L}: the row refuses the system's own lift on touch (-webkit-user-drag: none)`, nd === 'none', nd);
  await page.screenshot({ path: `${SHOTS}/grip-webkit-${tag === 'closed full-screen list' ? 'row' : 'panel'}.png` });
  // Drag it above the first row.
  const prevented = await page.evaluate(async ([sel, first]) => {
    const sr = window.splitManager.sidebar.shadowRoot;
    const g = sr.querySelector(`${sel} > .ttg-grip`);
    const f = sr.querySelector(`.window-tab[data-win="${first}"]`).getBoundingClientRect();
    return g ? window.__touchDrag(g, { x: f.left + 80, y: f.top + 3 }) : null;
  }, [sel, before[0]]);
  await sleep(1300);
  const after = order();
  check(`${L}: a drag from the grip moves the window to the top (tmux order); its touchstart was cancelled`, after[0] === last && prevented === true, `${before} → ${after} prevented=${prevented}`);
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function sessionPart(browser) {
  const L = 'closed: armed session tab';
  const { ctx, page, errors } = await newPage(browser, [382, 678], CLOSED);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await openSidebar(page, false);
  const names = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.session-tab[data-sname]')].map((x) => x.dataset.sname));
  const sel = `.session-tab[data-sname="${names[0]}"]`;
  await armRow(page, sel);
  const j = await sbGrip(page, sel);
  check(`${L}: shows a grip ≥ 28×44, inside the tab and the viewport, on top, dots drawn`, gripOK(j), S(j));
  await page.screenshot({ path: `${SHOTS}/grip-webkit-session.png` });
  await page.evaluate(async ([sel, lastName]) => {
    const sr = window.splitManager.sidebar.shadowRoot;
    const g = sr.querySelector(`${sel} > .ttg-grip`);
    const l = sr.querySelector(`.session-tab[data-sname="${lastName}"]`).getBoundingClientRect();
    if (g) await window.__touchDrag(g, { x: l.right - 6, y: l.top + l.height / 2 });
  }, [sel, names[names.length - 1]]);
  await sleep(1300);
  const after = await page.evaluate(() => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.session-tab[data-sname]')].map((x) => x.dataset.sname));
  check(`${L}: a drag from the grip moves the session after the last`, after[after.length - 1] === names[0], `${names} → ${after}`);
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function tabPart(browser) {
  const L = 'closed: tapped recents tab';
  const { ctx, page, errors } = await newPage(browser, [382, 678], CLOSED);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  for (const id of [...order()].reverse()) { await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id); await sleep(600); }
  const ids0 = await page.evaluate(() => window.splitManager.toolbar.recent.map((w) => w.id));
  const A = ids0[1];
  const p = await page.evaluate((id) => {
    const tb = window.splitManager.toolbar, rr = tb.shadowRoot, tabs = rr.querySelector('.tabs');
    tabs.scrollLeft = 0;
    const el = rr.querySelectorAll('.rtab:not(.spare) .tab')[tb.recent.findIndex((w) => w.id === id)];
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  }, A);
  await holdAt(page, p.x, p.y);
  await sleep(600);
  const j = await page.evaluate(() => {
    const rr = window.splitManager.toolbar.shadowRoot;
    const g = rr.querySelector('.rtab .ttg-grip');
    return g ? window.__grip(g, g.closest('.rtab')) : null;
  });
  check(`${L}: shows a grip ≥ 28×44, inside the strip and the viewport, on top, dots drawn, no glyph`, !!j && j.w >= 28 && j.h >= 44 && j.inView && j.onTop && j.dots && !j.text.trim(), S(j));
  const nd = await page.evaluate(() => getComputedStyle(window.splitManager.toolbar.shadowRoot.querySelector('.rtab')).getPropertyValue('-webkit-user-drag'));
  check(`${L}: the tab refuses the system's own lift on touch (-webkit-user-drag: none)`, nd === 'none', nd);
  await page.screenshot({ path: `${SHOTS}/grip-webkit-tab.png` });
  const prevented = await page.evaluate(async () => {
    const rr = window.splitManager.toolbar.shadowRoot;
    const g = rr.querySelector('.rtab .ttg-grip');
    const t = rr.querySelector('.tabs').getBoundingClientRect();
    return g ? window.__touchDrag(g, { x: t.right - 8, y: t.top + t.height / 2 }, 16) : null;
  });
  await sleep(1200);
  const ids1 = await page.evaluate(() => window.splitManager.toolbar.recent.map((w) => w.id));
  check(`${L}: a drag from the grip moves the tab later in the strip; its touchstart was cancelled`, ids1.indexOf(A) > ids0.indexOf(A) && prevented === true, `${ids0} → ${ids1} prevented=${prevented}`);
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function tilePart(browser) {
  const L = 'phone browser: pinned bar tile';
  const { ctx, page, errors } = await newPage(browser, [390, 664], null);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate((ids) => { const m = window.splitManager; for (const id of ids) if (!m.pip.allWindowIds().includes(id)) m.pip.addWindow(id, {}); m.pip.setHidden?.(false); }, order().slice(1, 3));
  await sleep(1500);
  const bar = () => page.evaluate(() => [...window.splitManager.pip.shadowRoot.querySelectorAll('.bar .tg-cell .ptile')].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at)).map((t) => t.dataset.window));
  const b0 = await bar();
  const j = await page.evaluate((id) => {
    const t = window.splitManager.pip.shadowRoot.querySelector(`.ptile[data-window="${id}"]`);
    return window.__grip(t?.querySelector('.ttg-grip'), t);
  }, b0[0]);
  check(`${L}: shows a grip (a 44 px target into the frame), inside the tile and the viewport, on top, dots drawn`, gripOK(j), S(j));
  await page.screenshot({ path: `${SHOTS}/grip-webkit-tile.png` });
  await page.evaluate(async ([a, b]) => {
    const sr = window.splitManager.pip.shadowRoot;
    const g = sr.querySelector(`.ptile[data-window="${a}"] .ttg-grip`);
    const t = sr.querySelector(`.ptile[data-window="${b}"]`).getBoundingClientRect();
    const x = Math.min(t.right - 6, innerWidth - 4);
    if (g) await window.__touchDrag(g, { x, y: t.top + t.height / 2 }, 16);
  }, [b0[0], b0[1]]);
  await sleep(1200);
  const b1 = await bar();
  check(`${L}: a drag from the grip moves the tile later in the bar`, b1.indexOf(b0[0]) > 0, `${b0} → ${b1}`);
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

(async () => {
  execFileSync('mkdir', ['-p', SHOTS]);
  let browser;
  try { browser = await pw.webkit.launch(); } catch (e) {
    check('WebKit is available', false, String(e.message).split('\n')[0]);
    process.exit(1);
  }
  try {
    await rowPart(browser, 'closed full-screen list', [382, 678], FULL, false);
    await rowPart(browser, 'fold panel region', [734, 900], PANEL, true);
    await sessionPart(browser);
    await tabPart(browser);
    await tilePart(browser);
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
