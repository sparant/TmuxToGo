// Verification driver for Mark on a phone: long-press selects a word and the bubble's
// [Mark] marks that line; a find's current match gets the same bubble ([Mark]) that moves
// with next/prev and goes when the find closes (driven as a host drives it, hostFind*).
//
// Real touch input via CDP, in a phone-sized touch context. The clipboard is
// checked by reading it back (permissions granted), and pastes by what lands at
// the shell prompt.
//
// Run exactly like run.sh does, with DRIVER=verify-mark-bubble.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page, cdp;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const unit = (fn, arg) => page.evaluate(([f, a]) => {
  const u = window.splitManager?.focusedUnit || window.tmuxtogo;
  return eval(f)(u, a);
}, [fn.toString(), arg]);
const selection = () => unit((u) => u.terminal.getSelection());
const inCopy = () => unit((u) => u.inCopyMode);
const lines = () => unit((u) => {
  const b = u.terminal.buffer.active, out = [];
  for (let i = 0; i < u.terminal.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) || '');
  return out;
});
const clip = () => page.evaluate(() => navigator.clipboard.readText());
const setClip = (s) => page.evaluate((t) => navigator.clipboard.writeText(t), s);
const bubble = () => page.evaluate(() => {
  const el = document.querySelector('.ttg-touch-bubble');
  if (!el) return null;
  return { actions: Array.from(el.querySelectorAll('button')).map((b) => b.dataset.action), text: el.textContent };
});

async function geom() {
  const box = await page.locator('.xterm-screen').first().boundingBox();
  const { rows, cols } = await unit((u) => ({ rows: u.terminal.rows, cols: u.terminal.cols }));
  return { box, cellW: box.width / cols, cellH: box.height / rows };
}
async function cellPoint(row, col) {
  const { box, cellW, cellH } = await geom();
  return { x: box.x + (col + 0.5) * cellW, y: box.y + (row + 0.5) * cellH };
}
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
async function tapAt(x, y) {
  await touch('touchStart', [{ x, y }]); await sleep(40); await touch('touchEnd', []); await sleep(250);
}
async function tapSelector(sel) {
  await page.locator(sel).first().scrollIntoViewIfNeeded();
  await sleep(200);
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error('no ' + sel);
  await tapAt(b.x + b.width / 2, b.y + b.height / 2);
}
async function longPress(p) {
  await touch('touchStart', [{ x: p.x, y: p.y }]);
  await sleep(650);
  await touch('touchEnd', []);
  await sleep(450);
}
function rowOf(ls, needle) { for (let i = ls.length - 1; i >= 0; i--) if (ls[i].includes(needle) && !ls[i].includes('echo')) return i; return -1; }
const markTexts = () => page.evaluate(() => (window.splitManager.marks?.marks || []).map((m) => m.text));
const sm = (expr) => page.evaluate(`(() => { const sm = window.splitManager; return ${expr}; })()`);

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    permissions: ['clipboard-read', 'clipboard-write'],
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.evaluate(() => { window.splitManager.sidebar.collapsed = true; });
  await sleep(600);

  await unit((u) => u.terminal.focus());
  await page.keyboard.type('clear; echo SEL-LINE-ONE alpha; echo FIND-TARGET-AA one; echo filler; echo FIND-TARGET-BB two');
  await page.keyboard.press('Enter');
  await sleep(1500);
  let ls = await lines();
  const row = rowOf(ls, 'SEL-LINE-ONE');
  check('marker line is on screen', row >= 0, JSON.stringify(ls.slice(0, 5)));
  check('no marks to start', (await markTexts()).length === 0);

  // 1. Select, bubble shows Mark, tap it.
  await longPress(await cellPoint(row, 4));
  check('a long-press selects the word', (await selection()) === 'SEL-LINE-ONE', JSON.stringify(await selection()));
  let b = await bubble();
  check('the bubble offers Copy, Copy and Paste, and Mark (Copy and Paste replaces Paste on a selection, item 122)', !!b && b.actions.join() === 'copy,copypaste,mark', JSON.stringify(b));
  await tapSelector('.ttg-touch-bubble button[data-action=mark]');
  await sleep(2500);
  let mt = await markTexts();
  check('Mark marks the selection\'s line', mt.length === 1 && mt[0].includes('SEL-LINE-ONE'), JSON.stringify(mt));
  const m0 = await sm('sm.marks.marks[0]');
  check('the mark has a capture, listed in Captures', !!m0?.cap && (await sm('sm.captures.length')) >= 1 && (await sm('sm.sidebar.captures.length')) >= 1, JSON.stringify(m0));
  check('…and the selection is cleared', !(await selection()));
  await sm('(sm.jumpToMark(sm.marks.marks[0].id, { focus: false }), 1)');
  await sleep(800);
  check('…and it is jumpable (the reader holds it)', await sm('sm.readers.some((r) => r.holdsMark(sm.marks.marks[0].id))'));
  await page.evaluate(() => { const sm = window.splitManager; sm.marks.remove(sm.marks.marks.map((m) => m.id)); for (const c of [...sm.captures]) sm.deleteCapture(`cap:${c.id}`); });
  await sleep(800);
  check('(cleanup) back to the live view, no marks', (await markTexts()).length === 0 && !(await sm('!!sm.findReader')));

  // 2. Find: the bubble at the current match, moving with next/prev.
  await unit((u) => { if (u.inCopyMode) u.exitCopyMode(); });
  await sleep(400);
  check('no find bubble before a find', !(await bubble()));
  await sm('(sm.hostFindOpen(), sm.hostFindSet({ query: "FIND-TARGET" }), 1)');
  const bubbleAt = async (ms = 5000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const r = await page.evaluate(() => { const e = document.querySelector('.ttg-touch-bubble'); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, actions: [...e.querySelectorAll('button')].map((x) => x.dataset.action) }; });
      if (r) return r;
      await sleep(150);
    }
    return null;
  };
  const f1 = await bubbleAt();
  check('a find with a match shows one bubble with Mark', !!f1 && f1.actions.join() === 'mark', JSON.stringify(f1));
  check('only one bubble', (await page.locator('.ttg-touch-bubble').count()) === 1);
  const idx1 = await sm('sm.find.index');
  await sm('(sm.hostFindStep(-1), 1)');
  await sleep(1500);
  const f2 = await bubbleAt();
  const idx2 = await sm('sm.find.index');
  check('next/prev moves the bubble with the current match', idx1 !== idx2 && !!f2 && Math.abs(f2.top - f1.top) > 4, JSON.stringify({ idx1, idx2, f1, f2 }));
  const cur = await sm('sm.find.buffer.lines[sm.find.current.line]');
  if (process.env.VERBOSE) console.log('SCREEN', JSON.stringify(await lines()), JSON.stringify(f2), await unit((u) => u.terminal.buffer.active.viewportY));
  await tapSelector('.ttg-touch-bubble button[data-action=mark]');
  await sleep(2500);
  mt = await markTexts();
  check('tapping Mark marks the current match\'s line', mt.length === 1 && mt[0].trim() === String(cur).trim() && /FIND-TARGET-(AA|BB)/.test(mt[0]), JSON.stringify({ mt, cur }));
  await sm('(sm.hostFindClose(), 1)');
  await sleep(800);
  check('the bubble is gone when find closes', !(await bubble()));
  await page.evaluate(() => { const sm = window.splitManager; sm.marks.remove(sm.marks.marks.map((m) => m.id)); for (const c of [...sm.captures]) sm.deleteCapture(`cap:${c.id}`); });

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
