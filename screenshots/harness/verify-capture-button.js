// Verification driver: the floating "Capture" pill over a terminal in copy mode.
// Chromium mouse and touch (hasTouch). Run with DRIVER=verify-capture-button.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
const results = [];
function check(name, ok, detail = '') { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); }
async function until(fn, ms = 10000) {
  const end = Date.now() + ms; let v;
  while (Date.now() < end) { try { v = await fn(); } catch (e) { v = null; } if (v) return v; await sleep(200); }
  return v;
}
const mgr = (p, fn, arg) => p.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const caps = () => tmux('list-buffers', '-F', '#{buffer_name}').split('\n').filter((l) => l.startsWith('webtmux-cap-'));

const pill = (p) => p.evaluate(() => {
  const b = document.querySelector('.wt-capture-button');
  if (!b || b.style.display === 'none' || !b.offsetParent) return null;
  const r = b.getBoundingClientRect();
  const t = window.splitManager.focusedUnit.terminalEl.getBoundingClientRect();
  const tb = document.querySelector('webtmux-toolbar')?.getBoundingClientRect();
  const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(b).backgroundColor);
  const parts = m ? m[1].split(',').map(Number) : [];
  return {
    text: b.textContent, title: b.title, aria: b.getAttribute('aria-label') || '', h: r.height, w: r.width, paneW: t.width,
    alpha: parts.length === 4 ? parts[3] : 1,
    inside: r.left >= t.left && r.right <= t.right && r.top >= t.top && r.bottom <= t.bottom,
    topRight: r.right > t.left + t.width / 2 && r.top < t.top + 40,
    clearOfBar: !tb || r.top >= tb.bottom - 1 || r.bottom <= tb.top || r.left >= tb.right || r.right <= tb.left,
  };
});

async function run(label, ctxOpts, tap) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...ctxOpts });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await until(() => mgr(p, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
  await sleep(1500);
  const shellId = tmux('display-message', '-p', '-t', 'scratch:0', '#{window_id}').trim();
  await mgr(p, (m, w) => m.goToWindow(w.id, w.session), { id: shellId, session: 'scratch' });
  await sleep(1500);
  tmux('send-keys', '-t', 'scratch:0', 'echo CAPBTN-LINE', 'Enter');
  await sleep(800);
  for (const b of caps()) tmux('delete-buffer', '-b', b);
  check(`${label}: no button outside copy mode`, (await pill(p)) === null);
  await mgr(p, (m) => m.toggleCopyMode());
  const s = await until(() => pill(p));
  // Item 192: the full label where the terminal region is wide (>= 600 px), "Capture now" on a phone width.
  const wantText = s && s.paneW >= 600 ? 'Capture current window now' : 'Capture now';
  check(`${label}: button visible in copy mode, text "${wantText}"`, !!s && s.text === wantText, JSON.stringify(s));
  if (label === 'touch') check(`${label}: the phone pill stays narrow (item 192)`, !!s && s.w < 140, s && String(s.w));
  check(`${label}: spoken name starts with the label (item 183)`, !!s && s.aria.startsWith('Capture current window now. '), s && s.aria);
  check(`${label}: translucent`, !!s && s.alpha < 1, s && String(s.alpha));
  check(`${label}: inside the pane, top-right`, !!s && s.inside && s.topRight);
  const hit = await p.evaluate(() => { const b = document.querySelector('.wt-capture-button').getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!e && e.classList.contains('wt-capture-button'); });
  check(`${label}: nothing covers the button (sidebar overlay etc.)`, hit);
  check(`${label}: clear of the toolbar`, !!s && s.clearOfBar);
  check(`${label}: tooltip`, !!s && s.title.startsWith("Open this window's buffer as a read-only capture"), s && s.title);
  if (ctxOpts.hasTouch) check(`${label}: touch target >= 44px`, !!s && s.h >= 44, s && String(s.h));
  await tap(p);
  const opened = await until(() => mgr(p, (m) => m.readers.includes(m.focusedView) && !!m.findReader && m.captures.length >= 1));
  check(`${label}: tap opens a focused reader`, !!opened);
  const buf = await until(() => caps().length >= 1);
  check(`${label}: a webtmux-cap-* buffer exists`, !!buf, JSON.stringify(caps()));
  const listed = await mgr(p, (m) => (m.sidebar?.captures || []).length);
  check(`${label}: capture listed`, listed >= 1, String(listed));
  // Item 183: never while a capture view is the focused view, even with the live pane under
  // it still in copy mode.
  const hidden = await until(() => p.evaluate(() => {
    const m = window.splitManager;
    const all = [...document.querySelectorAll('.wt-capture-button')];
    return m.readers.includes(m.focusedView) && all.every((b) => b.style.display === 'none')
      ? { copy: m.units.map((u) => !!u.inCopyMode), n: all.length } : null;
  }));
  check(`${label}: no button while a capture view is focused (item 183)`, !!hidden, JSON.stringify(hidden));
  // back to the live view and out of copy mode: the button is gone
  // The live view under a capture: shown again, then focused (focus() on a covered view focuses its capture).
  await mgr(p, (m) => { m.showLiveView(m.focusedUnit); m.focus(m.focusedUnit); });
  await sleep(500);
  const still = await mgr(p, (m) => !!m.focusedUnit?.layout?.activePaneInMode);
  if (!still) await mgr(p, (m) => m.focusedUnit.enterCopyMode());
  const back = await until(() => pill(p));
  check(`${label}: button back once the live window is focused again (item 183)`, !!back);
  // The tap started a find; on the live view it searches tmux's copy mode, so it ends first.
  const findWasOpen = await mgr(p, (m) => { const was = !!m._findShown; m.closeFind(); return was; });
  console.log(`INFO  ${label}: find open before leaving copy mode: ${findWasOpen}`);
  await mgr(p, (m) => m.focusedUnit.exitCopyMode());
  const gone = await until(async () => (await pill(p)) === null);
  const why = gone ? '' : JSON.stringify(await mgr(p, (m) => ({ copy: m.focusedUnit.inCopyMode, screenFind: !!m.focusedUnit.screenFind,
    inMode: !!m.focusedUnit.layout?.activePaneInMode, find: !!m._findShown, focusedLive: m.units.includes(m.focusedView) })));
  check(`${label}: button gone after leaving copy mode`, !!gone, why);
  await browser.close();
}

(async () => {
  await run('mouse', { viewport: { width: 1400, height: 900 } }, (p) => p.click('.wt-capture-button'));
  await run('touch', { viewport: { width: 420, height: 800 }, hasTouch: true, isMobile: true }, (p) => p.tap('.wt-capture-button'));
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
