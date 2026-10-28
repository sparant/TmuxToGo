// Verification driver for the ⌃⌥L switcher bar.
//
//   1. One tap flips to the last window, a second (separate) tap flips back — no bar.
//   2. Two taps in one hold open the bar: a box per recent window, the third one
//      selected, previewed in the view, while the view really stays where it was.
//   3. Releasing the chord leaves the bar up; ←/→ move the selection. Only five boxes
//      show at once, and the row slides when the selection walks past an end.
//   4. Enter switches to the selected window, and it goes to the front of the order:
//      the next single tap flips back to where the walk started, and the one after
//      that returns to the chosen window.
//   5. Escape closes the bar and puts the view back; the order is untouched.
//   6. Clicking a box switches to that window.
//   7. Clicking outside the bar discards it.
//   8. Keys typed while the bar is up never reach the terminal.
//
// Run exactly like run.sh does, with DRIVER=verify-mru-switcher.js.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const OUT = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

// The window the focused view REALLY shows, as tmux reports it (not the preview).
const active = () => mgr((m) => {
  const u = m.focusedUnit;
  const w = (u.layout?.windows || []).find((x) => x.id === u.layout?.activeWindowId);
  return w ? w.name : '?';
});
const bar = () => mgr((m) => {
  const el = m.mruSwitcher;
  const boxes = [...el.shadowRoot.querySelectorAll('.box')];
  return {
    open: !!el.open,
    names: boxes.map((b) => b.textContent.trim()),
    sel: boxes.findIndex((b) => b.classList.contains('sel')),
    more: [...el.shadowRoot.querySelectorAll('.more')].map((x) => x.textContent.trim()),
    previewing: m.hover.windowId
      ? ((m._placements || []).find((w) => w.id === m.hover.windowId)?.name || m.hover.windowId)
      : '',
  };
});

async function chord(fn) {
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await fn();
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
}
const tap = () => chord(() => page.keyboard.press('KeyL'));
const tapTwice = () => chord(async () => {
  await page.keyboard.press('KeyL');
  await sleep(400);
  await page.keyboard.press('KeyL');
  await sleep(400);
});

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  fs.mkdirSync(OUT, { recursive: true });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await mgr((m) => { m.sidebar.collapsed = true; });

  // Seed a known order by visiting the dev session's windows in index order:
  // newest first is then tests, server, build, editor.
  const ids = await mgr((m) => (m.focusedUnit.layout?.windows || []).map((w) => w.id));
  for (const id of ids) { await mgr((m, i) => m.goToWindow(i, ''), id); await sleep(1200); }
  check('setup: on tests', (await active()) === 'tests', await active());

  // 1. single taps
  await tap(); await sleep(1500);
  const b1 = await bar();
  check('one tap flips to the last window', (await active()) === 'server', await active());
  check('…with no bar', !b1.open, JSON.stringify(b1));
  await tap(); await sleep(1500);
  check('a second tap flips back', (await active()) === 'tests', await active());

  // 2. two taps in one hold
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyL'); await sleep(400);
  await page.keyboard.press('KeyL'); await sleep(1500);
  let b = await bar();
  check('two taps in one hold open the bar', b.open, JSON.stringify(b));
  check('…the five most recent windows as boxes, newest first', b.names.join(',') === 'tests,server,build,editor,htop', b.names.join(','));
  check('…and a count of the rest past the right end', b.more.join(' ') === '› +4', b.more.join(' '));
  check('…the third selected', b.sel === 2, `sel=${b.sel}`);
  check('…and previewed', b.previewing === 'build', b.previewing);
  check('…while the view really stays on the start', (await active()) === 'tests', await active());
  await page.screenshot({ path: `${OUT}/mru-switcher-open.png` });

  // 3. release keeps it; arrows move
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await sleep(500);
  b = await bar();
  check('releasing the chord leaves the bar up', b.open, JSON.stringify(b));
  await page.keyboard.press('ArrowRight'); await sleep(800);
  b = await bar();
  check('→ moves the selection on', b.sel === 3 && b.previewing === 'editor', JSON.stringify(b));
  await page.keyboard.press('ArrowLeft'); await sleep(800);
  b = await bar();
  check('← moves it back', b.sel === 2 && b.previewing === 'build', JSON.stringify(b));
  for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); await sleep(300); }
  await sleep(600);
  b = await bar();
  check('walking past the right end slides the row by one', b.names[0] === 'server' && b.names[4] === 'logs' && b.sel === 4, JSON.stringify(b));
  check('…with a count at each end', b.more.join(' ') === '‹ +1 › +3', b.more.join(' '));
  check('…previewing the sixth window', b.previewing === 'logs', b.previewing);
  await page.screenshot({ path: `${OUT}/mru-switcher-slid.png` });
  for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowLeft'); await sleep(300); }
  await sleep(600);
  b = await bar();
  check('walking back keeps the row until the left end', b.names[0] === 'server' && b.sel === 1 && b.previewing === 'build', JSON.stringify(b));

  // 8. typing is swallowed
  const before = execSync("tmux -S /tmp/wt.sock capture-pane -p -t dev:3 | tail -3").toString();
  await page.keyboard.type('zzqq');
  await sleep(600);
  const after = execSync("tmux -S /tmp/wt.sock capture-pane -p -t dev:3 | tail -3").toString();
  check('keys typed while the bar is up never reach the terminal', before === after && !after.includes('zzqq'), JSON.stringify(after));
  check('…and the bar is still up', (await bar()).open);

  // 4. Enter commits and re-ranks
  await page.keyboard.press('Enter'); await sleep(1500);
  b = await bar();
  check('Enter closes the bar', !b.open && !b.previewing, JSON.stringify(b));
  check('…and switches to the selection', (await active()) === 'build', await active());
  await tap(); await sleep(1500);
  check('the next tap flips back to where the walk started', (await active()) === 'tests', await active());
  await tap(); await sleep(1500);
  check('…and the one after returns to the chosen window', (await active()) === 'build', await active());

  // 5. Escape discards
  await tapTwice(); await sleep(1200);
  b = await bar();
  check('setup: bar open again from build', b.open && b.names[0] === 'build', JSON.stringify(b));
  await page.keyboard.press('Escape'); await sleep(1500);
  b = await bar();
  check('Escape closes the bar and the preview', !b.open && !b.previewing, JSON.stringify(b));
  check('…the view is back where it was', (await active()) === 'build', await active());
  await tap(); await sleep(1500);
  check('…and the order is untouched (one tap → tests)', (await active()) === 'tests', await active());
  await tap(); await sleep(1500);

  // 6. click a box
  await tapTwice(); await sleep(1200);
  b = await bar();
  const target = b.names[3];
  const box = await page.evaluateHandle(() => window.splitManager.mruSwitcher.shadowRoot.querySelectorAll('.box')[3]);
  await box.asElement().click();
  await sleep(1500);
  check('clicking a box switches to that window', !(await bar()).open && (await active()) === target, `${target} / ${await active()}`);

  // 7. click outside
  const start = await active();
  await tapTwice(); await sleep(1200);
  check('setup: bar open', (await bar()).open);
  await page.mouse.click(300, 600);
  await sleep(1500);
  b = await bar();
  check('clicking outside discards the bar', !b.open && !b.previewing, JSON.stringify(b));
  check('…and the view stays put', (await active()) === start, `${start} / ${await active()}`);

  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
