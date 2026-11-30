// Verification driver: the windows sidebar lists the readers' captures and the
// marks — what the copy panel used to — and keeps the clipboard at its bottom.
//
//   1. The default view: every window's captures and marks below the windows,
//      grouped by window, whatever session the sidebar is looking at.
//   2. ⌃⌥G opens the sidebar with the keyboard on a mark; ↓ previews the next row;
//      ⌃⌥G there closes it.
//   3. A reader's capture is listed first in its window's group, the marks after.
//   4. The tree: each window's captures and marks beneath its row; a window whose
//      session is folded away has them listed below the tree instead.
//   5. The clipboard is the last section in both views.
//   6. Item 183: "Capture current window now" is offered only while a live window is
//      focused; "Clear all captures" asks, then deletes every capture and closes its view.
//
// Run exactly like run.sh does, with DRIVER=verify-sidebar-marks.js.
const { chromium } = require('playwright');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const OUT = '/src/screenshots/out';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const side = (fn, arg) => page.evaluate(([f, a]) => {
  const n = document.querySelector('webtmux-sidebar');
  return eval(f)(n, n.shadowRoot, a);
}, [fn.toString(), arg]);

async function chord(key) {
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press(key);
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
}

// Mark the line in view of a window, from the focused view.
async function markIn(id, session) {
  await mgr((m, a) => m.goToWindow(a.id, a.session), { id, session });
  await sleep(1500);
  const before = await mgr((m) => m.marks.marks.length);
  await mgr((m) => m.markHere());
  for (let i = 0; i < 20; i++) {
    await sleep(200);
    if ((await mgr((m) => m.marks.marks.length)) > before) break;
  }
  return mgr((m, w) => m.marks.marks.filter((x) => x.windowId === w).map((x) => x.id), id);
}

// The groups the sidebar draws below the windows: [{title, rows: [id…]}].
const below = () => side((n, rr) => {
  const out = [];
  for (const el of rr.querySelectorAll('.marks > *')) {
    if (el.classList.contains('mgroup')) out.push({ title: el.textContent.trim(), rows: [] });
    else if (el.dataset.mark && out.length) out.at(-1).rows.push(el.dataset.mark);
  }
  return out;
});

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  fs.mkdirSync(OUT, { recursive: true });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);
  await side((n) => { n.collapsed = true; if (n.treeView) n.toggleTree(); });
  await sleep(500);

  // Two windows in two sessions.
  const dir = await mgr((m) => ({
    own: m.logicalSession(m.focusedUnit),
    all: (m.focusedUnit.layout.allWindows || []).map((w) => ({ id: w.id, session: w.session })),
  }));
  const a = dir.all.find((w) => w.session === dir.own);
  const b = dir.all.find((w) => w.session !== dir.own && w.id !== a?.id);
  check('setup: a window in this session and one in another', !!a && !!b, JSON.stringify({ a, b }));
  const marksB = await markIn(b.id, b.session);
  const marksA = await markIn(a.id, a.session);
  check('setup: a mark in each', marksA.length === 1 && marksB.length === 1, JSON.stringify({ marksA, marksB }));
  await sleep(3800);   // let the marks' peek go

  // ---- 1. the default view ------------------------------------------------------
  await chord('KeyW'); await sleep(700);
  let g = await below();
  check('the default view lists every window\'s marks below the windows, by window',
    g.length === 2 && g.some((x) => x.rows.includes(marksA[0])) && g.some((x) => x.rows.includes(marksB[0])),
    JSON.stringify(g));
  check('…the most recently marked window first', g[0]?.rows.includes(marksA[0]), JSON.stringify(g));
  const order1 = await side((n, rr) => {
    const top = (sel) => Math.round(rr.querySelector(sel)?.getBoundingClientRect().top ?? -1);
    return { windows: top('.window-tabs'), marks: top('.marks-h'), clip: top('.clip-h'),
      // The side|bottom view row (.view-row, a35e24a) is the panel's own control and
      // closes the list; the last SECTION is the one before it (as verify-copybuffers).
      last: [...(rr.querySelector('.sidebar-content')?.children || [])]
        .filter((el) => !el.classList.contains('view-row')).pop()?.className || '' };
  });
  check('…between the windows and the clipboard, which is last',
    order1.windows >= 0 && order1.marks > order1.windows && order1.clip > order1.marks && /note/.test(order1.last),
    JSON.stringify(order1));
  await page.screenshot({ path: `${OUT}/sidebar-marks-default.png` });

  // ---- 2. ⌃⌥G -------------------------------------------------------------------
  await side((n) => { n.collapsed = true; }); await sleep(400);
  await mgr((m) => m.focusedUnit.terminal.focus());
  await chord('KeyG'); await sleep(700);
  const rows1 = g.flatMap((x) => x.rows);
  let k = await side((n, rr) => ({ open: !n.collapsed, on: rr.activeElement?.dataset?.mark || '' }));
  check('⌃⌥G opens the sidebar with the keyboard on the first row', k.open && k.on === rows1[0], JSON.stringify({ k, rows1 }));
  await page.keyboard.press('ArrowDown'); await sleep(900);
  k = await side((n, rr) => ({ on: rr.activeElement?.dataset?.mark || '', previewing: n.previewMarkId }));
  check('↓ moves to the next row and previews it', k.on === rows1[1] && k.previewing === rows1[1], JSON.stringify(k));
  await chord('KeyG'); await sleep(600);
  check('⌃⌥G on a mark closes the sidebar', (await side((n) => n.collapsed)) === true);
  check('…and puts the preview back', (await side((n) => n.previewMarkId)) === '');

  // ---- 3. a capture heads its window's group -----------------------------------
  await mgr((m, w) => m.goToWindow(w.id, w.session), a); await sleep(1200);
  await mgr((m) => m.openReader());
  // The peek lasts 3.2 s from the capture; look well inside it (this used to look
  // at ~3.18 s, 25 ms before it ended, and failed as soon as a reader opened slower).
  await sleep(800);
  const peeked = await side((n) => n._peeking);
  await sleep(1700);
  const capId = await mgr((m) => (m.captures.length ? `cap:${m.captures.at(-1).id}` : ''));
  check('setup: a reader of the first window', !!capId, capId);
  // ⌃⌥R floats the sidebar in ('buffer captured'); ⌃⌥W reaches for it.
  check('⌃⌥R peeks the sidebar', peeked === true);
  await chord('KeyW'); await sleep(700);
  g = await below();
  const ga = g.find((x) => x.rows.includes(marksA[0]));
  check('its capture is listed in its window\'s group, with the window\'s mark',
    !!ga && ga.rows.includes(capId), JSON.stringify(g));
  const gb = g.find((x) => x.rows.includes(marksB[0]));

  // ---- 4. the tree --------------------------------------------------------------
  await side((n) => n.toggleTree()); await sleep(900);
  const tree = await side((n, rr, w) => {
    const under = (id, sess) => {
      // The tree lists a window's group after its session's list grid, named for the row
      // (item 233: the rows are cells of a paged grid).
      const tab = rr.querySelector(`.window-tab[data-win="${id}"][data-sess="${sess}"]`);
      const box = tab && rr.querySelector(`.mtree[data-win="${id}"][data-sess="${sess}"]`);
      return box?.classList.contains('mtree') ? [...box.querySelectorAll('[data-mark]')].map((e) => e.dataset.mark) : null;
    };
    return {
      a: under(w.a.id, w.a.session),
      b: under(w.b.id, w.b.session),
      rest: [...rr.querySelectorAll('.marks [data-mark]')].map((e) => e.dataset.mark),
      note: rr.querySelector('.marks-h ~ .mempty')?.textContent.trim() || '',
      trees: rr.querySelectorAll('.mtree').length,
    };
  }, { a, b });
  check('in the tree, a window\'s captures and marks are beneath its row, as the group lists them',
    JSON.stringify(tree.a) === JSON.stringify(ga.rows), JSON.stringify({ tree, ga }));
  check('…in another session\'s window too', JSON.stringify(tree.b) === JSON.stringify(gb.rows), JSON.stringify({ tree, gb }));
  check('…and none of them again below the tree', tree.rest.length === 0 && /beneath their windows/.test(tree.note),
    JSON.stringify(tree));
  await page.screenshot({ path: `${OUT}/sidebar-marks-tree.png` });

  await side((n, rr, s) => n.toggleSessionCollapsed(s), b.session); await sleep(700);
  const folded = await side((n, rr) => ({
    rest: [...rr.querySelectorAll('.marks [data-mark]')].map((e) => e.dataset.mark),
    groups: [...rr.querySelectorAll('.marks .mgroup')].map((e) => e.textContent.trim()),
  }));
  check('a window folded away has its marks listed below the tree instead',
    JSON.stringify(folded.rest) === JSON.stringify(gb.rows) && folded.groups.length === 1, JSON.stringify(folded));
  await side((n, rr, s) => n.toggleSessionCollapsed(s), b.session); await sleep(500);

  // ---- 5. the clipboard is last in the tree too --------------------------------
  const order2 = await side((n, rr) => ({
    tree: Math.round(rr.querySelector('.tree')?.getBoundingClientRect().bottom ?? -1),
    clip: Math.round(rr.querySelector('.clip-h')?.getBoundingClientRect().top ?? -1),
    // The side|bottom view row (.view-row, a35e24a) is the panel's own control and
      // closes the list; the last SECTION is the one before it (as verify-copybuffers).
      last: [...(rr.querySelector('.sidebar-content')?.children || [])]
        .filter((el) => !el.classList.contains('view-row')).pop()?.className || '',
  }));
  check('in the tree the clipboard is still last', order2.clip > order2.tree && /note/.test(order2.last),
    JSON.stringify(order2));

  // ↓ from a row in the tree walks the marks as drawn, beneath their windows.
  await side((n) => { n._copy.markCursor = ''; });
  await chord('KeyG'); await sleep(700);
  const walk = [];
  for (let i = 0; i < 3; i++) {
    walk.push(await side((n, rr) => rr.activeElement?.dataset?.mark || ''));
    await page.keyboard.press('ArrowDown'); await sleep(500);
  }
  const drawn = await side((n, rr) => [...rr.querySelectorAll('[data-mark]')].map((e) => e.dataset.mark));
  // The keys start on the focused capture's row when a capture is focused (item 183), else the first.
  const fc = await side((n) => n.focusedCapture);
  const s0 = fc && drawn.includes(fc) ? drawn.indexOf(fc) : 0;
  check('the keys walk the rows in the order the tree draws them, from the current capture',
    JSON.stringify(walk) === JSON.stringify([...drawn, ...drawn].slice(s0, s0 + 3)), JSON.stringify({ walk, drawn, fc }));
  await page.keyboard.press('Escape'); await sleep(500);

  await side((n) => { if (n.treeView) n.toggleTree(); });

  // ---- 6. Capture current window now; Clear all captures (item 183) --------------
  await mgr((m) => m.openReader()); await sleep(1500);
  await side((n) => { n.collapsed = false; }); await sleep(600);
  let c6 = await side((n, rr) => ({
    focusedCap: n.focusedCapture,
    current: rr.querySelector('.cap-row.current')?.dataset.mark ?? null,
    capBtn: rr.querySelector('.capture-btn')?.textContent.trim() ?? null,
    clear: rr.querySelector('.clear-caps-btn')?.textContent.trim() ?? null,
    caps: (n.captures || []).length,
  }));
  check('a capture view focused: no Capture button in the panel', !!c6.focusedCap && c6.capBtn === null, JSON.stringify(c6));
  check('…and its row is the current one, as the Windows list fills its current window', !!c6.focusedCap && c6.current === c6.focusedCap, JSON.stringify(c6));
  check('"Clear all captures" is offered while there are captures', c6.clear === 'Clear all captures' && c6.caps >= 2, JSON.stringify(c6));
  // The live view under a capture: shown again, then focused (focus() on a covered view focuses its capture).
  await mgr((m) => { m.showLiveView(m.units[0]); m.focus(m.units[0]); }); await sleep(600);
  c6 = await side((n, rr) => ({ focusedCap: n.focusedCapture, capBtn: rr.querySelector('.capture-btn')?.textContent.trim() ?? null }));
  check('a live window focused: the button reads "Capture current window now"', c6.focusedCap === '' && c6.capBtn === 'Capture current window now', JSON.stringify(c6));
  await mgr((m) => { const r = m.captures.at(-1); m._showCapture(r); }); await sleep(800);
  const openBefore = await mgr((m) => m.readers.length);
  await side((n, rr) => rr.querySelector('.clear-caps-btn').click()); await sleep(400);
  const asked6 = await side((n, rr) => rr.querySelector('.wt-confirm')?.textContent.trim() || '');
  check('Clear all captures asks first', /Delete all \d+ captures\?/.test(asked6) && (await mgr((m) => m.captures.length)) >= 2, asked6);
  await side((n, rr) => { [...rr.querySelectorAll('.wt-confirm button')].find((b) => /Clear all captures/.test(b.textContent))?.click(); });
  await sleep(800);
  c6 = await mgr((m) => ({ caps: m.captures.length, readers: m.readers.length, listed: (m.sidebar.captures || []).length,
    clear: !!m.sidebar.shadowRoot.querySelector('.clear-caps-btn'), focusedLive: m.units.includes(m.focusedView) }));
  check('…then every capture is deleted and its open view closes', openBefore >= 1 && c6.caps === 0 && c6.readers === 0 && c6.listed === 0,
    JSON.stringify({ openBefore, ...c6 }));
  check('…and the button goes with them; a live window has the focus', !c6.clear && c6.focusedLive, JSON.stringify(c6));
  await page.screenshot({ path: `${OUT}/sidebar-captures-cleared.png` });

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
