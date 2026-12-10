// Verification driver: a pinned tile's label strip is TWO lines (pip-overlay.js .plabel).
// Line 1 is the window's name alone, the full tile width; line 2 is the controls: grip,
// stoplight, time, index and the "⋯" (44px target on touch). Checked at phone size in
// the docked bar and the paged grid, and in a corner-floated box on a desktop page.
// The Last used panel (same component, no grip or "⋯") keeps its one line.
// BREAK=oneline serves pip-overlay.js without the two-line rules: every check about the
// name being above the controls must then fail.
//
// Run exactly like run.sh does, with DRIVER=verify-pinned-two-line.js.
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
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const LONG = 'abcdefghij-klmnopqrst-uvwxyz01'; // 30 chars
const MID = 'abcdefghij-klmnopqrs'; // 20 chars
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const BASE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating' };
const FULL = { ...BASE, panelFull: true };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);

async function newPage(browser, vp, profile, touch, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch });
  if (process.env.BREAK === 'oneline') {
    await ctx.route('**/js/components/pip-overlay.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace(/:host\(:not\(tmuxtogo-last-used\)\) \.plabel[^{]*\{[^}]*\}/g, '');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

let WINS = [];
async function prepare(page) {
  const have = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.length);
  for (let i = have; i < 6; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `pin-${i}`); } catch (e) { /* ignore */ } }
  await sleep(2500);
  WINS = await page.evaluate(() => window.splitManager.focusedUnit.layout.windows.map((w) => w.id));
  try { tmux('rename-window', '-t', WINS[1], LONG); tmux('rename-window', '-t', WINS[2], MID); } catch (e) { /* ignore */ }
  await sleep(2500);
}
const pinN = (page, n) => page.evaluate(([ids]) => {
  const m = window.splitManager, l = m.focusedUnit.layout;
  for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id);
  for (const id of ids) { const w = l.windows.find((x) => x.id === id); m.pip.addWindow(id, { index: w?.index, name: w?.name, session: l.sessionName }); }
}, [WINS.slice(1, 1 + n)]);

// What one tile's label strip looks like: the name's box and text fit, the controls.
const measure = (page, id) => page.evaluate((id) => {
  const sr = window.splitManager.pip.shadowRoot;
  const t = sr.querySelector(`.ptile[data-window="${id}"]`);
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }; };
  const q = (s) => t.querySelector(s);
  const name = q('.plabel .name');
  const cs = (el) => (el ? getComputedStyle(el) : null);
  const vis = (el) => !!el && cs(el).display !== 'none' && el.getBoundingClientRect().width > 0;
  return {
    tile: R(t), label: R(q('.plabel')), name: R(name), text: name?.textContent || '',
    clipped: name ? name.scrollWidth > name.clientWidth + 1 : null, natural: name ? name.scrollWidth : null,
    work: R(q('.plabel .pwork')), age: vis(q('.plabel .work-age')) ? R(q('.plabel .work-age')) : null,
    grip: vis(q('.plabel .ttg-grip')) ? R(q('.plabel .ttg-grip')) : null,
    more: vis(q('.plabel .ttg-more')) ? R(q('.plabel .ttg-more')) : null,
    frame: R(q('.pframe')), nameFont: cs(name)?.fontSize, ellipsis: cs(name)?.textOverflow,
  };
}, id);

function judge(tag, m, { touch }) {
  const nm = m.name, wk = m.work;
  check(`${tag}: the name is on its own line, above the controls row`, !!nm && !!wk && nm.b <= wk.y + 1 && nm.h > 8 && nm.h < 20, JSON.stringify({ name: nm, work: wk }));
  check(`${tag}: the name spans the tile's full width (inside the strip's padding)`, !!nm && !!m.label && nm.w >= m.label.w - 20, JSON.stringify({ name: nm && nm.w, label: m.label && m.label.w }));
  const row = [m.work, m.age, m.grip, m.more].filter(Boolean);
  check(`${tag}: stoplight${touch ? ', grip and "⋯"' : ''} share the controls row, all below the name`, row.every((r) => r.y + r.h / 2 > nm.b - 1) && (!touch || (m.grip && m.more)), JSON.stringify({ work: m.work, grip: m.grip, more: m.more }));
  if (touch) {
    check(`${tag}: the "⋯" keeps a 44px touch target, at the tile's right edge`, !!m.more && m.more.w >= 44 && m.more.r >= m.tile.r - 12, JSON.stringify(m.more));
    check(`${tag}: grip before the stoplight, the "⋯" after it`, !!m.grip && m.grip.x < m.work.x && m.more.x > m.work.x, JSON.stringify({ g: m.grip && m.grip.x, w: m.work.x }));
  }
  check(`${tag}: the strip is two compact rows (≤ 40px) and the frame keeps the rest`, m.label.h <= 40 && m.label.h >= 28 && m.frame.h > m.label.h, JSON.stringify({ label: m.label.h, frame: m.frame.h }));
}

async function dockedAndGrid(browser, errors) {
  // Docked bar at phone size: a touch page, no host panel.
  {
    const { ctx, page } = await newPage(browser, { width: 390, height: 700 }, BASE, true, errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    await prepare(page);
    await pinN(page, 3);
    await sleep(500);
    await cmd(page, 'setPreviewShown', true);
    await sleep(2500);
    const id = WINS[1];
    const m = await measure(page, id);
    check('docked bar (phone): a pinned tile exists, narrower than the page', !!m.tile && m.tile.w < 390, JSON.stringify(m.tile));
    check('docked bar (phone): the 30-character name is in the strip in full', m.text === LONG, JSON.stringify(m.text));
    check('docked bar (phone): the name is clipped with an ellipsis only if wider than the tile', m.ellipsis === 'ellipsis' && (m.clipped === false || m.name.w >= m.label.w - 20), JSON.stringify({ clipped: m.clipped, w: m.name.w, tile: m.tile.w }));
    check(`docked bar (phone): a 30-char name at ${m.nameFont} fits ${Math.round(m.name.w)}px unclipped, or is clipped only at the tile width`, m.clipped === false || m.name.r <= m.tile.r, '');
    judge('docked bar (phone)', m, { touch: true });
    const other = await measure(page, WINS[2]);
    check('docked bar (phone): a short name also sits on its own line, same strip height', other.name.b <= other.work.y + 1 && Math.abs(other.label.h - m.label.h) < 1, JSON.stringify({ a: other.label.h, b: m.label.h }));
    await page.screenshot({ path: '/src/screenshots/verify/pinned-two-line-docked-phone.png' });
    await ctx.close();
  }
  // The paged grid, closed phone (full screen).
  {
    const { ctx, page } = await newPage(browser, { width: 382, height: 678 }, FULL, true, errors);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    await prepare(page);
    await pinN(page, 4);
    await sleep(400);
    await cmd(page, 'setPreviewShown', true);
    await sleep(2500);
    const m = await measure(page, WINS[1]);
    check('paged grid (phone, ~180px tile): the 30-character name takes the tile width and is ellipsised only past it (full text in the node)', m.text === LONG && m.ellipsis === 'ellipsis' && m.name.w >= m.tile.w - 24 && (m.clipped === false || m.natural > m.name.w), JSON.stringify({ t: m.text, nameW: m.name.w, natural: m.natural, tile: m.tile && m.tile.w }));
    const mid = await measure(page, WINS[2]);
    check('paged grid (phone, ~180px tile): a 20-character name is shown in full on its own line', mid.text === MID && mid.clipped === false && mid.name.b <= mid.work.y + 1, JSON.stringify({ t: mid.text, clipped: mid.clipped, w: mid.name.w, natural: mid.natural }));
    judge('paged grid (phone)', m, { touch: true });
    await page.screenshot({ path: '/src/screenshots/verify/pinned-two-line-grid-phone.png' });
    await ctx.close();
  }
}

async function floated(browser, errors) {
  const { ctx, page } = await newPage(browser, { width: 1200, height: 800 }, null, false, errors);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await prepare(page);
  await pinN(page, 3);
  await sleep(400);
  await page.evaluate(() => window.splitManager.pip.setHidden(false));
  await page.evaluate(([id]) => window.splitManager.pip.setSlot(id, 'br'), [WINS[1]]);
  await sleep(2500);
  const m = await measure(page, WINS[1]);
  check('corner box (desktop): the name above the controls row, full width', !!m.tile && m.name.b <= m.work.y + 1 && m.name.w >= m.label.w - 20, JSON.stringify({ name: m.name, work: m.work }));
  check('corner box (desktop): two compact rows', m.label.h <= 40 && m.label.h >= 28, String(m.label.h));
  const bar = await measure(page, WINS[2]);
  check('docked bar (desktop): the name above the controls row', !!bar.tile && bar.name.b <= bar.work.y + 1, JSON.stringify({ name: bar.name, work: bar.work }));
  await page.screenshot({ path: '/src/screenshots/verify/pinned-two-line-desktop.png' });
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  await dockedAndGrid(browser, errors);
  await floated(browser, errors);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  for (let i = 0; i < 6; i++) { try { tmux('kill-window', '-t', `dev:pin-${i}`); } catch (e) { /* gone */ } }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });
