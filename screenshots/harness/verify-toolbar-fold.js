// Verification driver: the toolbar's folded tools and the ⌃⌥V split chooser.
//
//   1. The page loads with the tools folded behind ⋯; the right edge is, from the
//      edge in, the sidebar toggle, then NORMAL/COPY. The preview show/hide, the
//      shortcuts ⌨ and Recent ▾ are folded tools, not on the folded toolbar.
//   2. Folded, the recents strip fits more tabs at a laptop width than unfolded.
//   3. ⋯ shows the tools and folds them away again; a reload starts folded.
//   4. ⌃⌥V opens the split chooser in the middle of the screen: two choices on one
//      view; Tab / arrows move; Esc and a click outside cancel; keys never reach
//      the terminal while it is up; Enter splits the way chosen.
//   5. Split, it offers four, and a digit picks one (3 = full height, right).
//   6. ⌃⌥V while it is open closes it.
//   7. ⋯ is in the same place, at the same size, folded and out, beside NORMAL.
//   8. The find field is one of the tools: in copy mode it shows only with them
//      out; ⌃⌥S puts them out; folding them closes it.
//
// Run exactly like run.sh does, with DRIVER=verify-toolbar-fold.js.
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const URL = 'http://localhost:8090/';
const W = 1366;
const H = 820;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (args) => execSync(`tmux -u -S /tmp/wt.sock ${args}`, { encoding: 'utf8' });

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const tb = (fn, arg) => page.evaluate(([f, a]) => {
  const n = document.querySelector('tmuxtogo-toolbar');
  return eval(f)(n, n.shadowRoot, a);
}, [fn.toString(), arg]);
const chooser = () => page.evaluate(() => {
  const c = document.querySelector('tmuxtogo-split-chooser');
  const p = c?.shadowRoot?.querySelector('.panel');
  const r = p?.getBoundingClientRect();
  return {
    open: !!c?.open,
    boxes: [...(c?.shadowRoot?.querySelectorAll('.box') || [])].map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
    sel: [...(c?.shadowRoot?.querySelectorAll('.box') || [])].findIndex((b) => b.classList.contains('sel')),
    cx: r ? Math.round(r.left + r.width / 2) : -1,
    cy: r ? Math.round(r.top + r.height / 2) : -1,
  };
});
const chord = async (key) => {
  await page.keyboard.down('Control'); await page.keyboard.down('Alt');
  await page.keyboard.press(key);
  await page.keyboard.up('Alt'); await page.keyboard.up('Control');
};

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, httpCredentials: { username: 'wt', password: 'wt' } });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await mgr((m) => { m.sidebar.collapsed = true; });
  // Plenty of recents to fill a strip.
  for (const w of ['logs', 'htop', 'tests', 'server', 'build', 'editor']) {
    await mgr((m, name) => {
      const p = (m._placements || []).find((x) => (m.focusedUnit.layout.allWindows || []).some((a) => a.id === x.id && a.name === name));
      if (p) m.goToWindow(p.id, p.session);
    }, w);
    await sleep(900);
  }
  // A window in the preview, so the show/hide button is there.
  await chord('KeyI'); await sleep(1000);

  // ---- 1. folded by default; the right edge -----------------------------------
  const edge = await tb((n, rr) => {
    const x = (sel) => { const e = rr.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().left) : -1; };
    return {
      open: n.toolsOpen, split: !!rr.querySelector('.split-wrap'), fold: !!rr.querySelector('.tbtn.fold'),
      side: x('.sidebar-toggle'), hide: x('.pip-toggle[aria-label="Show or hide pinned windows"]'), mode: x('.mode'), fx: x('.tbtn.fold'),
      kbd: x('.tbtn[aria-label="Keyboard shortcuts"]'), recent: x('.label-wrap'),
    };
  });
  await page.screenshot({ path: '/src/screenshots/verify/toolbar-folded.png', clip: { x: 0, y: 0, width: W, height: 60 } });
  check('the tools start folded behind ⋯', edge.open === false && !edge.split && edge.fold, JSON.stringify(edge));
  check('right edge: sidebar toggle, then NORMAL/COPY, then ⋯',
    edge.side > edge.mode && edge.mode > edge.fx && edge.fx > 0, JSON.stringify(edge));
  check('folded: no preview show/hide, ⌨ or Recent ▾ on the toolbar',
    edge.hide === -1 && edge.kbd === -1 && edge.recent === -1, JSON.stringify(edge));

  // ---- 7. ⋯ does not move --------------------------------------------------------
  const foldBox = () => tb((n, rr) => {
    const r = rr.querySelector('.tbtn.fold').getBoundingClientRect();
    const m = rr.querySelector('.mode').getBoundingClientRect();
    return { x: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), gap: Math.round(m.left - r.right) };
  });
  const fb1 = await foldBox();
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(600);
  const fb2 = await foldBox();
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(600);
  check('⋯ is in the same place and size folded and out, next to NORMAL',
    JSON.stringify(fb1) === JSON.stringify(fb2) && fb1.gap < 12, `${JSON.stringify(fb1)} / ${JSON.stringify(fb2)}`);

  // ---- 8. find is one of the tools -------------------------------------------------
  await mgr((m) => m.focusedUnit.terminal.focus());
  await chord('BracketLeft'); await sleep(1500);   // copy mode
  const f1 = await tb((n, rr) => ({ copy: n.copyMode, find: !!rr.querySelector('.find') }));
  check('in copy mode, folded: no find field', f1.copy === true && f1.find === false, JSON.stringify(f1));
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(600);
  check('…out: the find field is there', await tb((n, rr) => !!rr.querySelector('.find')));
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(600);
  check('…folded again: gone', await tb((n, rr) => !rr.querySelector('.find')));
  await chord('BracketLeft'); await sleep(1200);   // normal mode
  await chord('KeyS'); await sleep(800);
  const f2 = await tb((n, rr) => ({ open: n.toolsOpen, find: !!rr.querySelector('.find'), focused: n.findFocused() }));
  check('⌃⌥S puts the tools out with the find field focused', f2.open && f2.find && f2.focused, JSON.stringify(f2));
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(600);
  const f3 = await tb((n, rr) => ({ open: n.toolsOpen, find: !!rr.querySelector('.find'), findOpen: n.findOpen }));
  check('folding them closes the find', !f3.open && !f3.find && !f3.findOpen, JSON.stringify(f3));

  // ---- 2. more recents room folded ----------------------------------------------
  const fitFolded = await mgr((m) => m.recentsFit);
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(800);
  const fitOpen = await mgr((m) => m.recentsFit);
  const unfolded = await tb((n, rr) => ({ open: n.toolsOpen, split: !!rr.querySelector('.split-wrap'), save: !!rr.querySelector('.tbtn[aria-label^="Save pane"]'),
    hide: !!rr.querySelector('.tools .pip-toggle[aria-label="Show or hide pinned windows"]') }));
  check('⋯ shows the tools', unfolded.open && unfolded.split && unfolded.save, JSON.stringify(unfolded));
  check('…the preview show/hide among them', unfolded.hide, JSON.stringify(unfolded));
  check('folded, the strip fits more tabs at a laptop width', fitFolded > fitOpen, `folded ${fitFolded}, open ${fitOpen}`);
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(600);
  check('⋯ again folds them away', (await tb((n, rr) => !n.toolsOpen && !rr.querySelector('.split-wrap'))) === true);
  await tb((n, rr) => rr.querySelector('.tbtn.fold').click()); await sleep(300);
  await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(4000);
  check('a reload starts folded', (await tb((n) => n.toolsOpen)) === false);
  await mgr((m) => { m.sidebar.collapsed = true; }); await sleep(500);

  // ---- 4. the split chooser -------------------------------------------------------
  await mgr((m) => m.focusedUnit.terminal.focus());
  await chord('KeyV'); await sleep(500);
  let c = await chooser();
  check('⌃⌥V opens the split chooser', c.open && c.boxes.length === 2, JSON.stringify(c));
  check('…in the middle of the screen', Math.abs(c.cx - W / 2) < 4 && Math.abs(c.cy - H / 2) < 4, `${c.cx},${c.cy}`);
  check('…the first choice selected', c.sel === 0);
  await page.keyboard.press('Tab'); await sleep(200);
  check('Tab moves to the next', (await chooser()).sel === 1);
  await page.keyboard.press('ArrowRight'); await sleep(200);
  check('→ wraps round', (await chooser()).sel === 0);
  await page.keyboard.press('Shift+Tab'); await sleep(200);
  check('⇧Tab goes back', (await chooser()).sel === 1);
  const before = tmux("capture-pane -p -t dev:editor | tail -1");
  await page.keyboard.press('q'); await page.keyboard.press('z'); await sleep(500);
  check('keys never reach the terminal while it is up', tmux("capture-pane -p -t dev:editor | tail -1") === before);
  await page.keyboard.press('Escape'); await sleep(400);
  c = await chooser();
  check('Esc cancels, nothing split', !c.open && (await mgr((m) => m.units.length)) === 1);
  await chord('KeyV'); await sleep(400);
  await page.mouse.click(30, H - 30); await sleep(400);
  check('a click outside cancels', !(await chooser()).open && (await mgr((m) => m.units.length)) === 1);
  await chord('KeyV'); await sleep(400);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await sleep(2500);
  const s1 = await mgr((m) => ({ n: m.units.length, dir: m.tree?.dir }));
  check('Enter splits the way chosen (top / bottom)', s1.n === 2 && s1.dir === 'col', JSON.stringify(s1));

  // ---- 5. four choices once split ---------------------------------------------------
  await chord('KeyV'); await sleep(400);
  c = await chooser();
  check('split, it offers four', c.boxes.length === 4, JSON.stringify(c.boxes));
  await page.screenshot({ path: '/src/screenshots/verify/split-chooser.png' });
  await page.keyboard.press('3'); await sleep(200);
  check('a digit picks one', (await chooser()).sel === 2);
  await page.keyboard.press('Enter'); await sleep(2500);
  const s2 = await mgr((m) => ({ n: m.units.length, dir: m.tree?.dir }));
  check('…and full height on the right adds a view across the screen', s2.n === 3 && s2.dir === 'row', JSON.stringify(s2));

  // ---- 6. ⌃⌥V closes it -----------------------------------------------------------
  await chord('KeyV'); await sleep(400);
  await chord('KeyV'); await sleep(400);
  check('⌃⌥V while it is open closes it', !(await chooser()).open);

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
