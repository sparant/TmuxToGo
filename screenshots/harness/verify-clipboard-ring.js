// Verification driver for the clipboard RING and its PINNED list (copy-buffers.js,
// copy-buffer-store.js, components/sidebar-copy.js, pkg/tmux/ring.go).
//
// The node tests pin the ring's rules and the go tests the tmux side. This is the
// WIRING, in real browsers against a real tmux, with TWO browsers on one server:
//
//   1. a copy lands in the write slot, the mark moves on, tmux holds ttg-clip-<kk>,
//      and the other browser shows the same ring;
//   2. pin MOVES a slot to the separate Pinned list (ttg-pin-<id>, @ttg_pin_order),
//      leaving its slot empty, in both browsers;
//   3. clear one empties one slot; "Next copy here" moves the write slot and the next
//      copy lands there;
//   4. Clear all empties the ring and leaves Pinned alone;
//   5. Pinned: reorder (drag), remove one, Clear Pinned;
//   6. the size setting ("Entries kept" and the registry's Clipboard entries) resizes
//      the ring in both browsers, and shrinking drops the highest slots;
//   6b. hover (Chromium, mouse): a filled ring row, a pinned row and an empty slot each
//      show their hint (the text up to HINT_CHARS, or the empty hint), the entries
//      also preview, the empty slot does not, and moving away restores;
//   7. touch: a row's \u22ef (a hold previews, item 128) opens its menu (Pin, Next copy here, Clear; Pinned: Move
//      up, Move down, Remove), and a tap on a slot's square moves the write slot.
//
// Run in Chromium (mouse), Chromium with touch, and WebKit (mouse and touch). Run
// exactly like run.sh does, with DRIVER=verify-clipboard-ring.js.
const { chromium, webkit } = require('playwright');
const { execFileSync } = require('child_process');
const { holdAt } = require('./hold-touch.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 1500000).unref();

const results = [];
let tag = '';
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${tag}] ${name}${detail ? ' — ' + detail : ''}`);
}

async function waitFor(fn, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await fn(); } catch (e) { v = false; }
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
}

// tmux's side, read straight from tmux.
const bufNames = () => tmux('list-buffers', '-F', '#{buffer_name}').split('\n').filter(Boolean);
const bufText = (n) => { try { return tmux('show-buffer', '-b', n); } catch (e) { return null; } };
const opt = (n) => { try { return tmux('show-options', '-sqv', n).trim(); } catch (e) { return ''; } };
const slotBufs = () => bufNames().filter((n) => /^ttg-clip-\d\d$/.test(n)).sort();
const pinBufs = () => bufNames().filter((n) => n.startsWith('ttg-pin-'));

function resetTmux() {
  for (const n of bufNames()) tmux('delete-buffer', '-b', n);
  for (const o of ['@ttg_clip_size', '@ttg_clip_next', '@ttg_pin_order']) { try { tmux('set-option', '-su', o); } catch (e) { /* unset */ } }
  // A fresh server has nothing to migrate: mark it so, as a ring-aware server would.
  tmux('set-option', '-s', '@ttg_clip_migrated', '1');
}

// ---- the page, one shadow root down -------------------------------------------------
const sb = (P, fn, arg) => P.page.evaluate(([f, a]) => {
  const node = document.querySelector('tmuxtogo-sidebar');
  return node ? eval(f)(node, node.shadowRoot, a) : null;
}, [fn.toString(), arg]);
const store = (P, fn, arg) => P.page.evaluate(async ([f, a]) => {
  const m = await import(TTG_ASSETS + 'js/copy-buffer-store.js');
  return eval(f)(m.copyBuffers, a);
}, [fn.toString(), arg]);

const slotRows = (P) => sb(P, (n, rr) => [...rr.querySelectorAll('.clipboard .ring-list .brow')].map((r) => {
  const t = r.querySelector('.btext');
  const num = t.querySelector('.bnum').textContent;
  return {
    slot: Number(r.dataset.slot),
    text: t.classList.contains('bempty') ? '' : t.textContent.slice(num.length),
    next: r.querySelector('.wslot')?.classList.contains('on') || false,
    focused: r.querySelector('.buf')?.classList.contains('focused') || false,
  };
}));
const pinRows = (P) => sb(P, (n, rr) => [...rr.querySelectorAll('.clipboard .pinned-list .brow')].map((r) => ({
  id: r.dataset.pinned, text: r.querySelector('.btext')?.textContent || '',
})));
const filled = async (P) => (await slotRows(P)).filter((r) => r.text).map((r) => `${r.slot}:${r.text}`);
const nextSlot = async (P) => (await slotRows(P)).find((r) => r.next)?.slot || 0;

async function openPanel(P) {
  await sb(P, (n) => { n.collapsed = false; });
  await waitFor(() => sb(P, (n, rr) => !!rr.querySelector('.clipboard .ring-list .brow')));
  await sleep(300);
}

// Selector helpers the page-side functions below can call (they are evaluated in the
// page, so they cannot close over this file's scope: the source is evaluated with them).
const HELPERS = `var slotBtn = (rr, k) => rr.querySelector('.clipboard .ring-list .brow[data-slot="' + k + '"] .buf');
var slotRow = (rr, k) => rr.querySelector('.clipboard .ring-list .brow[data-slot="' + k + '"]');
var pinRow = (rr, i) => rr.querySelectorAll('.clipboard .pinned-list .brow')[i];`;

// Where an element is on screen (viewport coordinates), by a selector run in the sidebar.
const where = (P, selFn, arg) => sb(P, (n, rr, a) => {
  eval(a.helpers);
  const el = eval(a.sel)(rr, a.arg);
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  const b = el.getBoundingClientRect();
  return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
}, { sel: selFn.toString(), arg, helpers: HELPERS });

// Click an element the way this run's input does: a real mouse, a real touch (Chromium),
// or a synthetic click for WebKit touch (it cannot inject a finger).
async function press(P, selFn, arg) {
  const at = await where(P, selFn, arg);
  if (!at) return false;
  if (P.touch && P.engine === 'chromium') await P.page.touchscreen.tap(at.x, at.y);
  else if (P.touch) await sb(P, (n, rr, a) => { eval(a.helpers); eval(a.sel)(rr, a.arg).click(); }, { sel: selFn.toString(), arg, helpers: HELPERS });
  else { await P.page.mouse.move(at.x, at.y); await P.page.mouse.click(at.x, at.y); }
  await sleep(500);
  return true;
}

// Hover the row first (the × shows on hover), then click the ×.
async function clickKill(P, rowSel, arg) {
  const row = await where(P, rowSel, arg);
  if (!row) return false;
  await P.page.mouse.move(row.x, row.y);
  await sleep(250);
  const k = await where(P, (rr, a) => eval(a.sel)(rr, a.arg)?.querySelector('.kill'), { sel: rowSel.toString(), arg });
  await P.page.mouse.move(k.x, k.y);
  await P.page.mouse.click(k.x, k.y);
  await sleep(500);
  return true;
}


// Open a row's menu by its "⋯" (a hold on a clip now previews it, item 128), then choose an action.
async function holdMenu(P, selFn, arg, action) {
  // A filled row has a "⋯"; an EMPTY slot has none and keeps the touch hold for its menu.
  const hasMore = await sb(P, (n, rr, a) => { eval(a.helpers); return !!eval(a.sel)(rr, a.arg)?.querySelector('.ttg-more'); }, { sel: selFn.toString(), arg, helpers: HELPERS });
  if (hasMore) {
    const ok0 = await press(P, (rr, a) => eval(a.sel)(rr, a.arg)?.querySelector('.ttg-more'), { sel: selFn.toString(), arg });
    if (!ok0) return false;
  } else {
    const at = await where(P, selFn, arg);
    if (!at) return false;
    await holdAt(P.page, at.x, at.y, 750);
  }
  const ok = await waitFor(() => P.page.evaluate((a) => {
    const l = document.querySelector('[data-ttg-imenu]');
    return !!l?.shadowRoot?.querySelector(`.item[data-action="${a}"]`);
  }, action), 3000);
  if (!ok) return false;
  await P.page.evaluate((a) => document.querySelector('[data-ttg-imenu]').shadowRoot.querySelector(`.item[data-action="${a}"]`).click(), action);
  await sleep(500);
  return true;
}
const menuActions = (P) => P.page.evaluate(() => [...(document.querySelector('[data-ttg-imenu]')?.shadowRoot?.querySelectorAll('.item') || [])].map((b) => b.dataset.action));

async function open(browser, engine, touch) {
  const opts = {
    viewport: { width: 1200, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
    hasTouch: touch,
  };
  if (engine === 'chromium') opts.permissions = ['clipboard-read', 'clipboard-write'];
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 20000 });
  await sleep(1500);
  return { page, engine, touch };
}

async function suite(type, engine, touch) {
  tag = `${engine} ${touch ? 'touch' : 'mouse'}`;
  resetTmux();
  const browser = await type.launch();
  const A = await open(browser, engine, touch);
  const B = await open(browser, engine, touch);
  await openPanel(A);
  await openPanel(B);

  // ---- 1. the resting ring -----------------------------------------------------
  let rows = await slotRows(A);
  check('the ring rests at ten empty slots, the write slot on 1',
    rows.length === 10 && rows.every((r) => !r.text) && rows[0].next && rows.filter((r) => r.next).length === 1,
    JSON.stringify(rows.map((r) => r.slot + (r.next ? '>' : ''))));
  check('no Pinned section yet', (await pinRows(A)).length === 0);
  check('the size field says 10', (await sb(A, (n, rr) => rr.querySelector('.csize-in')?.value)) === '10');

  // ---- 2. copies fill slots, the mark moves, tmux and the other browser agree ------
  for (const t of ['R-1', 'R-2', 'R-3']) { await store(A, (c, x) => { c.copy(x); }, t); await sleep(500); }
  check('three copies fill slots 1, 2, 3', JSON.stringify(await filled(A)) === JSON.stringify(['1:R-1', '2:R-2', '3:R-3']), JSON.stringify(await filled(A)));
  check('the write mark moved on to slot 4', (await nextSlot(A)) === 4);
  check('tmux holds them as ttg-clip-01..03', JSON.stringify(slotBufs()) === JSON.stringify(['ttg-clip-01', 'ttg-clip-02', 'ttg-clip-03'])
    && bufText('ttg-clip-02') === 'R-2', JSON.stringify(slotBufs()));
  check('tmux knows the write slot', opt('@ttg_clip_next') === '4', opt('@ttg_clip_next'));
  const bSees = await waitFor(async () => JSON.stringify(await filled(B)) === JSON.stringify(['1:R-1', '2:R-2', '3:R-3']) && (await nextSlot(B)) === 4);
  check('the other browser shows the same ring and the same write slot', bSees, JSON.stringify(await filled(B)));
  check('…without moving its focus', (await slotRows(B)).every((r) => !r.focused));

  // ---- 3. pin moves a slot out of the ring ------------------------------------------
  if (touch) check('tap a row\'s \u22ef: its menu offers Pin, Next copy here, Clear',
    await (async () => {
      await press(A, (rr) => slotBtn(rr, 2)?.querySelector('.ttg-more'));
      await waitFor(async () => (await menuActions(A)).length > 0, 3000);
      const acts = await menuActions(A);
      await A.page.evaluate(() => document.querySelector('[data-ttg-imenu]').shadowRoot.querySelector('.close').click());
      await sleep(400);
      return JSON.stringify(acts) === JSON.stringify(['pin', 'next', 'clear']);
    })());
  if (touch) await holdMenu(A, (rr) => slotBtn(rr, 2), null, 'pin');
  else await press(A, (rr) => rr.querySelector('.clipboard .ring-list .brow[data-slot="2"] .bpin'));
  await sleep(500);
  const pins = await pinRows(A);
  check('Pin moves R-2 to the Pinned list', pins.length === 1 && pins[0].text === 'R-2', JSON.stringify(pins));
  check('…and its ring slot is empty', JSON.stringify(await filled(A)) === JSON.stringify(['1:R-1', '3:R-3']), JSON.stringify(await filled(A)));
  check('…and the write slot did not move', (await nextSlot(A)) === 4);
  check('tmux: ttg-pin-<id> holds it, slot 2 is gone, the order names it',
    pinBufs().length === 1 && bufText(pinBufs()[0]) === 'R-2' && !slotBufs().includes('ttg-clip-02')
      && opt('@ttg_pin_order') === pinBufs()[0].replace('ttg-pin-', ''), `${pinBufs()} ${opt('@ttg_pin_order')}`);
  const bPin = await waitFor(async () => { const p = await pinRows(B); return p.length === 1 && p[0].text === 'R-2'; });
  check('the other browser shows the pin and the empty slot', bPin && JSON.stringify(await filled(B)) === JSON.stringify(['1:R-1', '3:R-3']));


  // ---- 3b. hover: the hint and the preview ---------------------------------------------
  if (!touch && engine === 'chromium') {
    const HINT_CHARS = 600;
    const tipText = () => sb(A, (n, rr) => { const t = rr.querySelector('.ttg-tip'); return t && t.classList.contains('show') ? t.textContent : ''; });
    const previewing = (id) => A.page.evaluate(async (bid) => {
      const v = await import(TTG_ASSETS + 'js/view-item.js');
      const m = window.splitManager;
      return { is: m.previewingItem(v.clipItem(bid, { text: '' })), cur: m._itemPreview?.id || '' };
    }, id);
    const idOf = (rowSel) => sb(A, (n, rr, a) => { eval(a.h); return eval(a.sel)(rr)?.dataset.buf || null; }, { h: HELPERS, sel: rowSel });
    const hoverRow = async (selFn, arg) => {
      const at = await where(A, selFn, arg);
      await A.page.mouse.move(at.x, at.y - 3);
      await A.page.mouse.move(at.x, at.y);
      await sleep(1500);
    };
    const away = async () => { await A.page.mouse.move(5, 5); await sleep(1500); };
    await away();
    check('hover: nothing shown or previewed to start with', (await tipText()) === '' && !(await previewing('x')).cur.startsWith('clip'));

    // A filled ring row: hint with its text, and a preview of that entry.
    const ringId = await idOf('(rr) => slotBtn(rr, 1)');
    await hoverRow((rr) => slotBtn(rr, 1));
    let tip = await tipText();
    check('hover: a filled ring row shows its hint, with its text', /R-1/.test(tip) && /clipboard/.test(tip), JSON.stringify(tip));
    let pv = await previewing(ringId);
    check('hover: …and previews that entry', pv.is === true && pv.cur.endsWith(ringId), JSON.stringify(pv));
    await away();
    check('hover: moving away takes the hint down', (await tipText()) === '', JSON.stringify(await tipText()));
    pv = await previewing(ringId);
    check('hover: …and ends the preview', pv.is === false, JSON.stringify(pv));

    // A pinned row.
    const pinId = await idOf('(rr) => pinRow(rr, 0).querySelector(".buf")');
    await hoverRow((rr) => pinRow(rr, 0).querySelector('.buf'));
    tip = await tipText();
    check('hover: a pinned row shows its hint, with its text', /R-2/.test(tip) && /clipboard/.test(tip), JSON.stringify(tip));
    pv = await previewing(pinId);
    check('hover: …and previews that entry', pv.is === true && pv.cur.endsWith(pinId), JSON.stringify(pv));
    await away();
    check('hover: moving away restores (no hint, no preview)', (await tipText()) === '' && (await previewing(pinId)).is === false);

    // An empty slot: the empty hint, and nothing to preview.
    const stale = (await previewing(ringId)).cur;
    await hoverRow((rr) => slotBtn(rr, 9));
    tip = await tipText();
    check('hover: an empty slot shows the empty hint', /Slot 9 is empty/.test(tip), JSON.stringify(tip));
    pv = await previewing(ringId);
    check('hover: …and previews nothing', pv.is === false && (await previewing(pinId)).is === false && pv.cur === stale, JSON.stringify({ pv, stale }));
    await away();

    // A long entry: the hint carries the text only up to HINT_CHARS, then an ellipsis.
    const long = 'L'.repeat(HINT_CHARS) + 'TAIL-BEYOND-LIMIT';
    await store(A, (c, t) => { c.copy(t); }, long);
    await sleep(700);
    const longSlot = (await slotRows(A)).find((r) => r.text.startsWith('LLLL')).slot;
    await hoverRow((rr, k) => slotBtn(rr, k), longSlot);
    tip = await tipText();
    check('hover: a long entry\'s hint holds its first 600 characters and an ellipsis, not the rest',
      tip.includes('L'.repeat(HINT_CHARS)) && tip.includes('…') && !tip.includes('TAIL-BEYOND-LIMIT'), `${tip.length} chars`);
    await away();
    await store(A, (c) => { c.remove(c.focusId); });
    await sleep(600);
  }

  // ---- 4. clear one ----------------------------------------------------------------
  if (touch) await holdMenu(A, (rr) => slotBtn(rr, 1), null, 'clear');
  else await clickKill(A, (rr) => slotRow(rr, 1));
  check('clear one empties just slot 1', JSON.stringify(await filled(A)) === JSON.stringify(['3:R-3']), JSON.stringify(await filled(A)));
  check('tmux: ttg-clip-01 is gone, ttg-clip-03 stays', JSON.stringify(slotBufs()) === JSON.stringify(['ttg-clip-03']), JSON.stringify(slotBufs()));
  check('…and the other browser follows', await waitFor(async () => JSON.stringify(await filled(B)) === JSON.stringify(['3:R-3'])));

  // ---- 5. next copy here ---------------------------------------------------------------
  if (touch) await holdMenu(A, (rr) => slotBtn(rr, 7), null, 'next');
  else await press(A, (rr) => rr.querySelector('.clipboard .ring-list .brow[data-slot="7"] .wslot'));
  check('Next copy here moves the write slot to 7', (await nextSlot(A)) === 7, String(await nextSlot(A)));
  check('tmux knows', opt('@ttg_clip_next') === '7', opt('@ttg_clip_next'));
  check('the other browser shows the mark on 7', await waitFor(async () => (await nextSlot(B)) === 7));
  await store(B, (c) => { c.copy('R-4'); });
  await sleep(700);
  check('a copy (made in the OTHER browser) lands in slot 7, and the mark moves to 8',
    (await filled(A)).includes('7:R-4') && (await nextSlot(A)) === 8 && bufText('ttg-clip-07') === 'R-4',
    `${await filled(A)} next=${await nextSlot(A)}`);
  // A tap on the marker, for touch: move it back to 4.
  await press(A, (rr) => rr.querySelector('.clipboard .ring-list .brow[data-slot="4"] .wslot'));
  check('a tap on a slot\'s square moves the write slot', (await nextSlot(A)) === 4 && opt('@ttg_clip_next') === '4');

  // ---- 6. clear all leaves Pinned ----------------------------------------------------
  await press(A, (rr) => rr.querySelector('.clipboard .recent-h .clear-btn'));
  const asked = await sb(A, (n, rr) => rr.querySelector('.ttg-confirm')?.textContent.trim() || '');
  check('Clear all asks first, and says Pinned stays', /Pinned/.test(asked), asked);
  await sb(A, (n, rr) => { [...rr.querySelectorAll('.ttg-confirm button')].find((b) => /Clear all/.test(b.textContent))?.click(); });
  await sleep(700);
  check('Clear all empties the ring', (await filled(A)).length === 0, JSON.stringify(await filled(A)));
  check('…and Pinned is untouched', (await pinRows(A)).length === 1 && (await pinRows(A))[0].text === 'R-2');
  check('tmux: no slots left, the pin remains', slotBufs().length === 0 && pinBufs().length === 1, `${slotBufs()} ${pinBufs()}`);
  check('the other browser: empty ring, pin kept', await waitFor(async () => (await filled(B)).length === 0 && (await pinRows(B)).length === 1));

  // ---- 7. Pinned: reorder, remove, clear ------------------------------------------------
  await store(A, (c) => { c.copy('R-5'); });
  await sleep(600);
  const slotOfR5 = (await slotRows(A)).find((r) => r.text === 'R-5').slot;
  if (touch) await holdMenu(A, (rr, k) => slotBtn(rr, k), slotOfR5, 'pin');
  else await press(A, (rr, k) => rr.querySelector(`.clipboard .ring-list .brow[data-slot="${k}"] .bpin`), slotOfR5);
  await waitFor(async () => (await pinRows(A)).length === 2);
  check('a second pin lands after the first', JSON.stringify((await pinRows(A)).map((p) => p.text)) === JSON.stringify(['R-2', 'R-5']));
  if (touch) {
    await holdMenu(A, (rr) => pinRow(rr, 1).querySelector('.buf'), null, 'up');
  } else {
    // Drag the second pinned row onto the first (HTML5 drag and drop, driven by events).
    await sb(A, (n, rr) => {
      const [a, b] = rr.querySelectorAll('.clipboard .pinned-list .brow');
      const dt = new DataTransfer();
      const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
      fire(b, 'dragstart'); fire(a, 'dragover'); fire(a, 'drop'); fire(b, 'dragend');
    });
    await sleep(600);
  }
  check('reordering Pinned puts R-5 first', JSON.stringify((await pinRows(A)).map((p) => p.text)) === JSON.stringify(['R-5', 'R-2']), JSON.stringify(await pinRows(A)));
  const order = (await pinRows(A)).map((p) => p.id).join(',');
  check('tmux keeps the new order', opt('@ttg_pin_order') === order, `${opt('@ttg_pin_order')} vs ${order}`);
  check('the other browser shows the new order', await waitFor(async () => JSON.stringify((await pinRows(B)).map((p) => p.text)) === JSON.stringify(['R-5', 'R-2'])));
  if (touch) await holdMenu(A, (rr) => pinRow(rr, 0).querySelector('.buf'), null, 'remove');
  else await clickKill(A, (rr) => pinRow(rr, 0));
  check('Remove drops one pinned entry', JSON.stringify((await pinRows(A)).map((p) => p.text)) === JSON.stringify(['R-2']), JSON.stringify(await pinRows(A)));
  check('tmux: one pin left', pinBufs().length === 1, String(pinBufs()));
  await press(A, (rr) => rr.querySelector('.clipboard .pinned-h .clear-pins-btn'));
  await sb(A, (n, rr) => { [...rr.querySelectorAll('.ttg-confirm button')].find((b) => /Clear Pinned/.test(b.textContent))?.click(); });
  await sleep(700);
  check('Clear Pinned empties the list', (await pinRows(A)).length === 0);
  check('tmux: no pins, no order', pinBufs().length === 0 && opt('@ttg_pin_order') === '', `${pinBufs()} ${opt('@ttg_pin_order')}`);
  check('the other browser: no Pinned section', await waitFor(async () => (await pinRows(B)).length === 0));

  // ---- 8. the size setting ----------------------------------------------------------------
  await sb(A, (n, rr) => {
    const input = rr.querySelector('.csize-in');
    input.value = '6';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(700);
  check('"Entries kept" 6 gives six slots', (await slotRows(A)).length === 6, String((await slotRows(A)).length));
  check('tmux: @ttg_clip_size is 6', opt('@ttg_clip_size') === '6', opt('@ttg_clip_size'));
  check('the other browser has six slots too', await waitFor(async () => (await slotRows(B)).length === 6));
  const viaRegistry = await A.page.evaluate(async () => {
    const m = await import(TTG_ASSETS + 'js/settings-registry.js');
    const ok = m.settings.set('sidebar.clipboardEntries', 12);
    return { ok, value: m.settings.get('sidebar.clipboardEntries') };
  });
  await sleep(700);
  check('the registry setting "Clipboard entries" resizes the ring to 12',
    viaRegistry.ok === true && viaRegistry.value === 12 && (await slotRows(A)).length === 12 && opt('@ttg_clip_size') === '12', JSON.stringify(viaRegistry));
  // Fill slot 9, then shrink to 8: the highest slots go.
  await press(A, (rr) => rr.querySelector('.clipboard .ring-list .brow[data-slot="9"] .wslot'));
  await store(A, (c) => { c.copy('R-HIGH'); });
  await sleep(600);
  check('setup: a copy in slot 9', bufText('ttg-clip-09') === 'R-HIGH');
  await sb(A, (n, rr) => {
    const input = rr.querySelector('.csize-in');
    input.value = '8';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(800);
  check('shrinking to 8 drops slot 9 here and in tmux', (await slotRows(A)).length === 8 && !(await filled(A)).some((x) => x.includes('R-HIGH')) && !slotBufs().includes('ttg-clip-09'),
    `${(await slotRows(A)).length} ${slotBufs()}`);
  check('…and in the other browser', await waitFor(async () => (await slotRows(B)).length === 8 && !(await filled(B)).some((x) => x.includes('R-HIGH'))));
  check('the size is clamped: 2 becomes 5',
    await (async () => {
      await sb(A, (n, rr) => { const i = rr.querySelector('.csize-in'); i.value = '2'; i.dispatchEvent(new Event('change', { bubbles: true })); });
      await sleep(600);
      return (await slotRows(A)).length === 5 && opt('@ttg_clip_size') === '5';
    })());

  // ---- 9. a reload rebuilds the ring from tmux --------------------------------------------
  await store(A, (c) => { c.copy('R-KEEP'); });
  await sleep(600);
  await A.page.evaluate(() => { try { sessionStorage.clear(); } catch (e) { /* none */ } });
  await A.page.reload({ waitUntil: 'domcontentloaded' });
  await A.page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 20000 });
  await sleep(2500);
  await openPanel(A);
  check('a reload (with the tab store cleared) rebuilds the ring from tmux',
    await waitFor(async () => (await filled(A)).some((x) => x.endsWith('R-KEEP')) && (await slotRows(A)).length === 5), JSON.stringify(await filled(A)));

  await browser.close();
}

async function main() {
  await suite(chromium, 'chromium', false);
  await suite(chromium, 'chromium', true);
  await suite(webkit, 'webkit', false);
  await suite(webkit, 'webkit', true);
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
