// Verification driver for the sidebar's PREVIEW PIN: hovering a window row shows a
// pin just left of its ×, and the pin puts that window in the live preview (or takes
// it out). A pinned row keeps its pin drawn without hover.
//
//   1. Hovering a row draws the pin, left of the ×, not overlapping it or the name.
//   2. Clicking the pin adds THAT window (not the focused one) to the preview bar,
//      without switching to it.
//   3. The pin then shows "on" with no hover; other rows' pins stay hidden.
//   4. Ctrl+Alt+I on the focused window lights that window's pin too (one source).
//   5. Clicking an "on" pin removes the window from the preview.
//   6. A tile's own ✕ in the preview clears the pin.
//
// Run exactly like run.sh does, with DRIVER=verify-preview-pin.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const el = (tag) => (fn, arg) => page.evaluate(([t, f, a]) => {
  const n = document.querySelector(t);
  return eval(f)(n, n.shadowRoot, a);
}, [tag, fn.toString(), arg]);
const sidebar = el('tmuxtogo-sidebar');
const pip = el('tmuxtogo-pip');
const inPreview = () => pip((n) => n._wins.map((w) => w.windowId));

// Every window row: id, whether its pin is drawn and "on", and boxes.
const rows = () => sidebar((n, rr) => [...rr.querySelectorAll('.window-tab.has-pin')].map((b) => {
  const pin = b.querySelector('.pin');
  const kill = b.querySelector('.kill');
  const pr = pin.getBoundingClientRect();
  const kr = kill.getBoundingClientRect();
  return {
    id: b.dataset.win,
    shown: getComputedStyle(pin).display !== 'none',
    on: pin.classList.contains('on'),
    pressed: pin.getAttribute('aria-pressed'),
    pin: { l: pr.left, r: pr.right, t: pr.top, b: pr.bottom },
    kill: { l: kr.left, r: kr.right, t: kr.top, b: kr.bottom },
  };
}));

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 }, httpCredentials: { username: 'wt', password: 'wt' } });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
  await sleep(1500);
  // Start from an empty preview.
  await pip((n) => { for (const w of [...n._wins]) n.removeWindow(w.windowId); });
  if (await sidebar((n) => n.collapsed)) { await page.keyboard.press('Control+Alt+w'); await sleep(700); }
  await sidebar((n) => { n.pinned = true; });
  await sleep(400);

  const active = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  let rs = await rows();
  check('window rows carry a pin', rs.length >= 2, `${rs.length} rows`);
  check('no pin is drawn before hover', rs.every((r) => !r.shown), JSON.stringify(rs.map((r) => r.shown)));
  const target = rs.find((r) => r.id !== active);

  // ---- 1. hover draws it, left of the × -------------------------------------
  const sel = `.window-tab[data-win="${target.id}"]`;
  const box = await sidebar((n, rr, s) => { const r = rr.querySelector(s).getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; }, sel);
  await page.mouse.move(box.x, box.y);
  await sleep(300);
  let t = (await rows()).find((r) => r.id === target.id);
  check('hovering a row draws its pin', t.shown);
  check('…left of the ×, not overlapping it', t.pin.r <= t.kill.l + 0.5 && t.pin.l < t.kill.l, JSON.stringify({ pin: t.pin, kill: t.kill }));
  check('…on the same line as the ×', Math.abs((t.pin.t + t.pin.b) / 2 - (t.kill.t + t.kill.b) / 2) < 2);
  await page.screenshot({ path: '/src/screenshots/verify/preview-pin-hover.png', clip: { x: Math.max(0, t.pin.l - 220), y: t.pin.t - 30, width: 300, height: 80 } });

  // ---- 2. click pins THAT window ------------------------------------------
  await page.mouse.click((t.pin.l + t.pin.r) / 2, (t.pin.t + t.pin.b) / 2);
  await sleep(500);
  check('clicking the pin adds that window to the preview', (await inPreview()).includes(target.id), JSON.stringify(await inPreview()));
  check('…and not the focused one', !(await inPreview()).includes(active));
  const still = await page.evaluate(() => window.splitManager.focusedUnit.layout.activeWindowId);
  check('…without switching to it', still === active, `${active} -> ${still}`);

  // ---- 3. "on" without hover ----------------------------------------------
  await page.mouse.move(5, 400);
  await sleep(400);
  rs = await rows();
  t = rs.find((r) => r.id === target.id);
  check('a pinned row keeps its pin drawn without hover', t.shown && t.on && t.pressed === 'true');
  check('…other rows’ pins stay hidden', rs.filter((r) => r.id !== target.id).every((r) => !r.shown && !r.on));
  await page.screenshot({ path: '/src/screenshots/verify/preview-pin-on.png' });

  // ---- 4. Ctrl+Alt+I lights the focused row's pin --------------------------
  await page.evaluate(() => window.splitManager.toggleFocusedInPreview());
  await sleep(400);
  const a = (await rows()).find((r) => r.id === active);
  check('Ctrl+Alt+I lights the focused window’s pin', a && a.on, JSON.stringify(a));

  // ---- 5. clicking an "on" pin unpins -------------------------------------
  await sidebar((n, rr, s) => rr.querySelector(s + ' .pin').click(), sel);
  await sleep(400);
  check('clicking a lit pin removes the window from the preview', !(await inPreview()).includes(target.id), JSON.stringify(await inPreview()));
  t = (await rows()).find((r) => r.id === target.id);
  check('…and the pin goes dark', !t.on && t.pressed === 'false');

  // ---- 6. the tile's own ✕ clears the pin ----------------------------------
  await pip((n, rr, id) => n.removeWindow(id), active);
  await sleep(400);
  const a2 = (await rows()).find((r) => r.id === active);
  check('removing from the preview itself clears the pin', a2 && !a2.on);

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error('DRIVER CRASH', e); process.exit(2); });
