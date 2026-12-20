// Verification driver for panning a tmux window bigger than the phone
// (terminal-pan.js, pan-chip.js, pkg/tmux/view.go). Phone size, real touch input
// via CDP (Input.dispatchTouchEvent).
//
// A second, bigger tmux client (180×50, in a `script` pty) attaches to the same
// session, so under `window-size latest` the window is 180×49 and the page's client
// shows a crop of it. Then:
//   - the chip appears with the right numbers;
//   - a two-finger drag pans (the rows show columns further right);
//   - one finger still scrolls scrollback;
//   - a small pinch changes nothing, a large one changes the font one step;
//   - Show all gives the terminal every column;
//   - Fit to phone makes the window this size and the chip goes away.
//
//   DRIVER=verify-pan.js                 the checks
//   DRIVER=verify-pan.js TTG_PERMIT_WRITE=0   read-only server: the chip and the
//                                        pan work, Fit to phone is not offered
//   DRIVER=verify-pan.js TTG_BREAK=1      the same checks with the feature broken
//                                        in the page (no view, no pan, a loose
//                                        pinch, no Show-all cap): must FAIL.
const { chromium } = require('playwright');
const { execSync, spawn } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const BREAK = process.env.TTG_BREAK === '1';
const READ_ONLY = process.env.TTG_PERMIT_WRITE === '0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (args) => execSync(`tmux -u -S ${SOCK} ${args}`, { encoding: 'utf8' });
let page, cdp;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(fn, ms = 5000, step = 150) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(step); }
  return v;
}

const unit = (fn, arg) => page.evaluate(([f, a]) => {
  const u = window.splitManager?.focusedUnit || window.tmuxtogo;
  return eval(f)(u, a);
}, [fn.toString(), arg]);
const rowText = (r) => unit((u, row) => {
  const b = u.terminal.buffer.active;
  const ln = b.getLine(b.viewportY + row);
  return ln ? ln.translateToString(true) : '';
}, r);
const view = () => unit((u) => u._pan?.view || null);
const chip = () => page.evaluate(() => {
  const el = document.querySelector('.ttg-pan-chip');
  if (!el || el.style.display === 'none') return null;
  const r = el.getBoundingClientRect();
  return { text: el.textContent, x: r.x + r.width / 2, y: r.y + r.height / 2, mode: el.dataset.mode };
});
const edgesShown = () => page.evaluate(() => Object.fromEntries(['left', 'right', 'top', 'bottom'].map((s) => {
  const el = document.querySelector(`.ttg-pan-edge-${s}`);
  return [s, !!el && el.style.display !== 'none'];
})));
const clients = () => tmux(`list-clients -F '#{client_pid} #{client_width}x#{client_height} #{window_width}x#{window_height}'`).trim();
// The big client becomes tmux's latest again (a same-size SIGWINCH does it).
function bigLatest() {
  for (const line of clients().split('\n')) {
    const [pid, size] = line.split(' ');
    if (size === '180x50') execSync(`kill -WINCH ${pid}`);
  }
}

async function tap(x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(400);
}
async function swipe(x, y0, y1, steps = 12) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / steps }] });
    await sleep(25);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
}
// Two fingers from (a0,b0) to (a1,b1) (each a point pair), in steps.
async function two(from, to, steps = 12) {
  const at = (t) => from.map((p, i) => ({ x: p.x + (to[i].x - p.x) * t, y: p.y + (to[i].y - p.y) * t, id: i + 1 }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / steps) });
    await sleep(30);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(900);
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; sb.collapsed = true; sb.requestUpdate?.(); });
  await sleep(800);

  if (BREAK) {
    console.log('BREAK MODE: view ignored, no pan, loose pinch, no Show-all cap');
    await page.evaluate(async () => {
      const pc = await import(TTG_ASSETS + 'js/pan-chip.js');
      const tp = await import(TTG_ASSETS + 'js/terminal-pan.js');
      pc.PanView.prototype.setView = function () {};
      pc.PanView.prototype.panBy = function () { return false; };
      pc.PanView.prototype.capDims = function () {};
      tp.TwoFingerGesture.prototype._pinchStep = function (d) {
        const r = this.ref; if (Math.abs(d - r) > 5) { this.ref = d; return d > r ? 1 : -1; } return 0;
      };
    });
  }

  // A grid wider than the phone, written while the window is 180 wide: each row is
  // 17 ten-column cells "r<row>c<col>".
  const big = spawn('script', ['-q', '-c', `stty cols 180 rows 50; exec tmux -u -S ${SOCK} attach -t dev`, '/dev/null'],
    { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, TERM: 'xterm-256color' } });
  await sleep(1500);
  // tmuxtogo hides tmux's status line when a client attaches; show it, so the
  // arithmetic with it (a client row the window does not get) is exercised.
  tmux('set -g status on');
  await sleep(600);
  console.log('clients:\n' + clients());
  fs.writeFileSync('/tmp/grid.sh',
    'for r in $(seq 1 60); do for i in $(seq 0 16); do printf "%-10s" "r${r}c$((i*10))"; done; echo; done\n');
  tmux(`send-keys -t dev "clear; bash /tmp/grid.sh" Enter`);
  await sleep(2000);

  const cols = await unit((u) => u.terminal.cols), rows = await unit((u) => u.terminal.rows);
  const v0 = await waitFor(async () => { const v = await view(); return v && v.ww === 180 ? v : null; }, 4000);
  console.log('page terminal', cols, 'x', rows, 'view', JSON.stringify(v0));
  const c0 = await waitFor(chip, 3000);
  // tmux's own status line (tmuxtogo hides it on attach; the user may show it)
  // takes rows from the client and from the big client's window alike.
  const sl = v0?.sl ?? 0, wh = 50 - sl;
  const want = `${cols}×${rows - sl} of 180×${wh}`;
  check('the chip appears with the right numbers', !!c0 && c0.text === want, `${JSON.stringify(c0?.text)} want ${JSON.stringify(want)}`);
  const lastRow = rows - 5;   // a grid row near the bottom of the crop (above the prompt)
  const before = (await rowText(lastRow)).trim();
  check('the crop starts at the left edge', /^r\d+c0\b/.test(before), JSON.stringify(before.slice(0, 40)));
  check('edge markers: more on the right, none on the left',
    await (async () => { const e = await edgesShown(); return e.right && !e.left; })(), JSON.stringify(await edgesShown()));

  // Two fingers dragged LEFT 200px: content follows, so columns further right show.
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const sc0 = await page.evaluate(() => window.scrollY);
  await two([{ x: cx + 60, y: cy - 30 }, { x: cx + 60, y: cy + 30 }], [{ x: cx - 140, y: cy - 30 }, { x: cx - 140, y: cy + 30 }]);
  const v1 = await waitFor(async () => { const v = await view(); return v && v.ox > 0 ? v : null; }, 3000);
  const after = (await rowText(lastRow)).trim();
  const firstCol = (s) => { const m = /c(\d+)/.exec(s); return m ? +m[1] : -1; };
  check('a two-finger drag pans the view right', !!v1 && v1.ox >= 15, `ox ${v1?.ox}`);
  check('…and the rows show columns further right', !/^r\d+c0\b/.test(after) && firstCol(after) >= 10,
    `${JSON.stringify(before.slice(0, 30))} -> ${JSON.stringify(after.slice(0, 30))}`);
  check('…and the page did not scroll', (await page.evaluate(() => window.scrollY)) === sc0);
  check('edge marker on the left now', (await edgesShown()).left, JSON.stringify(await edgesShown()));
  check('the font did not change while panning', (await unit((u) => u.fontSize)) === 14, String(await unit((u) => u.fontSize)));

  // A read-only server (TTG_PERMIT_WRITE=0): panning works (above); the chip
  // offers Show all but not Fit to phone, which resizes the window for everyone.
  if (READ_ONLY) {
    const c = await chip();
    if (c) await tap(c.x, c.y);
    const acts = await page.evaluate(() => [...document.querySelectorAll('.ttg-pan-menu [data-action]')].map((b) => b.dataset.action));
    check('read-only: the chip offers Show all and not Fit to phone', acts.includes('showall') && !acts.includes('fit'), JSON.stringify(acts));
    return finish(browser, big);
  }

  // One finger still scrolls scrollback.
  await unit((u) => { u.scrollMode = 'buffer'; });
  await swipe(cx, box.y + box.height * 0.25, box.y + box.height * 0.75);
  check('one finger still scrolls scrollback', await unit((u) => u.inCopyMode), '');
  await unit((u) => { if (u.inCopyMode) u.exitCopyMode(); });
  await sleep(700);

  // Pinch: small does nothing, large steps once (+2px).
  const f0 = await unit((u) => u.fontSize);
  await two([{ x: cx - 50, y: cy }, { x: cx + 50, y: cy }], [{ x: cx - 75, y: cy }, { x: cx + 75, y: cy }]);   // 100 -> 150
  check('a small pinch (100 -> 150px) changes nothing', (await unit((u) => u.fontSize)) === f0, `${f0} -> ${await unit((u) => u.fontSize)}`);
  // 100 -> 180: one step at 160 (+25% and +60px); the next would need 200 and +60px.
  await two([{ x: cx - 50, y: cy }, { x: cx + 50, y: cy }], [{ x: cx - 90, y: cy }, { x: cx + 90, y: cy }]);
  const f1 = await unit((u) => u.fontSize);
  check('a large pinch (100 -> 180px) changes the font one step', f1 === f0 + 2, `${f0} -> ${f1}`);
  await two([{ x: cx - 90, y: cy }, { x: cx + 90, y: cy }], [{ x: cx - 50, y: cy }, { x: cx + 50, y: cy }]); // back
  const f2 = await unit((u) => u.fontSize);
  check('a large pinch in steps back', f2 === f0, `${f1} -> ${f2}`);
  // The font changes resized this client, which made it tmux's latest: give the
  // window back to the big client.
  bigLatest();
  await waitFor(async () => { const v = await view(); return v && v.ww === 180; }, 4000);

  // Show all: tap the chip, then "Show all".
  let c = await waitFor(chip, 3000);
  if (c) await tap(c.x, c.y);
  const item = await page.evaluate(() => {
    const b = document.querySelector('.ttg-pan-menu [data-action="showall"]');
    if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  check('tapping the chip offers Show all', !!item);
  if (item) await tap(item.x, item.y);
  await sleep(1500);
  const sa = await unit((u) => ({ cols: u.terminal.cols, rows: u.terminal.rows, font: u.terminal.options.fontSize }));
  check('Show all gives the terminal the window size (180×50 with the status line)', sa.cols === 180 && sa.rows === 50, JSON.stringify(sa));
  const full = (await rowText(lastRow > 40 ? 40 : 10)).trimEnd();
  check('…every column is visible', /^r\d+c0\b/.test(full.trim()) && /c160\s*$/.test(full), JSON.stringify(full.slice(0, 24) + '…' + full.slice(-14)));
  c = await chip();
  check('…and the chip says so', !!c && c.text === 'Show all ✓', JSON.stringify(c?.text));
  await sleep(800);
  const vsa = await view();
  check('…without growing the window', !!vsa && vsa.ww === 180 && vsa.wh === wh, JSON.stringify(vsa));
  // Back to normal size.
  if (c) await tap(c.x, c.y);
  const back = await page.evaluate(() => {
    const b = document.querySelector('.ttg-pan-menu [data-action="normal"]');
    if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  check('Show all offers the way back', !!back);
  if (back) await tap(back.x, back.y);
  await sleep(1000);
  check('back to the normal size', (await unit((u) => u.terminal.options.fontSize)) === f0, String(await unit((u) => u.terminal.options.fontSize)));
  bigLatest();
  await waitFor(async () => { const v = await view(); return v && v.ww === 180; }, 4000);

  // Fit to phone.
  c = await waitFor(chip, 3000);
  if (c) await tap(c.x, c.y);
  const fit = await page.evaluate(() => {
    const b = document.querySelector('.ttg-pan-menu [data-action="fit"]');
    if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  check('tapping the chip offers Fit to phone', !!fit);
  if (fit) await tap(fit.x, fit.y);
  const vf = await waitFor(async () => { const v = await view(); return v && v.ww === v.cw ? v : null; }, 4000);
  check('Fit to phone makes the window this size', !!vf, JSON.stringify(await view()) + ' / ' + clients().replace(/\n/g, ' | '));
  const gone = await waitFor(async () => !(await chip()), 2000);
  check('…and the chip goes away', gone === true, JSON.stringify(await chip()));

  // Window fits now: a two-finger drag does not pan tmux (and the page has nowhere to go).
  const sy = await page.evaluate(() => window.scrollY);
  await two([{ x: cx + 60, y: cy - 30 }, { x: cx + 60, y: cy + 30 }], [{ x: cx - 140, y: cy - 30 }, { x: cx - 140, y: cy + 30 }]);
  const vn = await view();
  check('with the window fitting, two fingers pan nothing', vn && vn.ox === 0 && (await page.evaluate(() => window.scrollY)) === sy, JSON.stringify(vn));

  return finish(browser, big);
}

async function finish(browser, big) {
  try { big.kill(); } catch (e) {}
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
