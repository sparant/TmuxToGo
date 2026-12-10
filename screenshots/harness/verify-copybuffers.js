// Verification driver for the CLIPBOARD — the ring and Pinned list at the bottom of
// the windows sidebar (components/sidebar-copy.js). The node tests
// (test/copy-buffers.test.mjs) pin the ring's rules; everything here is the
// WIRING — that those rules are reachable from the controls a person touches, in
// a real browser, against a real tmux (verify-clipboard-ring.js covers the ring's
// slots, Pinned and the size in depth, across two browsers):
//
//   1. ⌃⌥⇧= opens the sidebar with the keyboard in the clipboard (and, there,
//      closes it); it rests at ten empty slots, below everything else.
//   2. A real ⌘C over a real xterm selection fills the write slot AND the system
//      clipboard (the two halves of "the focused entry is the clipboard").
//   3. Copying again fills the next slot, the write mark moving on.
//   4. Clicking a row makes it the clipboard, so ⌘V in the pane types THAT one.
//   5. A row's × clears just that slot; Clear all asks, then empties the ring.
//   6. The toolbar's mode pill counts the entries, and clicking it flips
//      copy/normal mode — there is no panel for it to open any more.
//   7. There is one panel on the right edge: the clipboard is the sidebar's last
//      section, below the windows and the marks.
//   8. The ring survives a reload (per-tab store, rebuilt from tmux).
//
// Run exactly like run.sh does, with DRIVER=verify-copybuffers.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// Every control lives one shadow root down, so document.querySelector never sees it.
const el = (tag) => (fn, arg) => page.evaluate(([t, f, a]) => {
  const node = document.querySelector(t);
  if (!node) return null;
  return eval(f)(node, node.shadowRoot, a);
}, [tag, fn.toString(), arg]);

const winPanel = el('tmuxtogo-sidebar');
const copyPanel = winPanel;
const toolbar = el('tmuxtogo-toolbar');
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

// The ring's FILLED rows, as the user sees them: preview text, which one is focused,
// and which slot it is.
const rows = () => copyPanel((n, rr) => [...rr.querySelectorAll('.clipboard .ring-list .brow')].map((row) => {
  const t = row.querySelector('.btext');
  const num = t.querySelector('.bnum')?.textContent || '';
  return {
    slot: Number(row.dataset.slot),
    text: t.classList.contains('bempty') ? '' : t.textContent.slice(num.length).trim(),
    focused: row.querySelector('.buf')?.classList.contains('focused') || false,
    onClipboard: row.querySelector('.clip')?.classList.contains('on') || false,
  };
}));
const filledRows = async () => (await rows()).filter((r) => r.text);

const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

// Print a marker into a pane, then select it in xterm exactly as a drag would and
// press ⌘C — the real key handler, on a real selection, over real tmux output.
async function copyMarker(mark) {
  tmux('send-keys', '-t', 'dev', `echo ${mark}`, 'Enter');
  await sleep(900);
  const selected = await mgr((m, want) => {
    const t = m.focusedUnit.terminal;
    const buf = t.buffer.active;
    // Search from the bottom: the marker was just printed, and the ECHOED COMMAND
    // line above it contains the same string.
    for (let y = buf.length - 1; y >= 0; y--) {
      const line = buf.getLine(y)?.translateToString(true) || '';
      const i = line.indexOf(want);
      if (i === -1 || /echo/.test(line)) continue;
      t.select(i, y, want.length);
      t.focus();
      return t.getSelection();
    }
    return null;
  }, mark);
  if (selected !== mark) return { selected, copied: false };
  await page.keyboard.press('Control+c');
  await sleep(500);
  return { selected, copied: true };
}

async function openPanel() {
  const open = await copyPanel((n) => !n.collapsed && !n._peeking);
  if (!open) { await page.keyboard.press('Control+Alt+Shift+Equal'); await sleep(500); }
}

// Is the keyboard in the clipboard?
const keysInClipboard = () => copyPanel((n, rr) => !!rr.activeElement?.closest?.('.clipboard'));

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    httpCredentials: { username: 'wt', password: 'wt' },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);

  // ---- 1. the clipboard, its chord, and its resting state ----------------------
  const gone = await page.evaluate(() => !!document.querySelector('tmuxtogo-copy-sidebar'));
  check('there is no copy panel of its own any more', gone === false);
  await winPanel((n) => { n.collapsed = true; });
  await sleep(400);

  await page.keyboard.press('Control+Alt+Shift+Equal');
  await sleep(600);
  check('⌃⌥⇧= opens the sidebar with the keyboard in the clipboard',
    (await copyPanel((n) => !n.collapsed)) === true && (await keysInClipboard()) === true);

  const start = await rows();
  check('it rests at ten empty slots, nothing focused',
    start.length === 10 && start.every((r) => !r.text && !r.focused), JSON.stringify(start.map((r) => r.slot)));

  const controls = await copyPanel((n, rr) => ({
    toggle: !!rr.querySelector('.mode-toggle'),
    actions: [...rr.querySelectorAll('.clipboard .actions .mode-btn')].map((b) => b.textContent.trim()),
    clear: rr.querySelector('.clipboard .recent-h .clear-btn'),
    clearDisabled: rr.querySelector('.clipboard .recent-h .clear-btn')?.disabled,
  }));
  check('no copy/normal button in the sidebar — the toolbar pill is that button', controls.toggle === false);
  check('"Clear all" is there, inert with nothing to clear, and so is "Paste clipboard"',
    controls.clearDisabled === true && controls.actions.length === 1 && /Paste clipboard/.test(controls.actions[0]),
    JSON.stringify(controls.actions));

  await page.keyboard.press('Control+Alt+Shift+Equal');
  await sleep(500);
  check('⌃⌥⇧= in the clipboard closes the sidebar again', (await copyPanel((n) => n.collapsed)) === true);

  // ---- 2. a real copy fills the write slot AND the clipboard -------------------
  const one = await copyMarker('CB-ONE');
  check('setup: a real xterm selection of the first marker', one.copied, JSON.stringify(one));
  await openPanel();
  let r = await filledRows();
  check('the copy lands in slot 1, focused',
    r.length === 1 && r[0].slot === 1 && r[0].text === 'CB-ONE' && r[0].focused, JSON.stringify(r));
  check('and it is on the system clipboard', (await clipboard()) === 'CB-ONE');
  check('the focused row is the one marked as the clipboard', r[0].onClipboard === true);

  // ---- 3. the next copy fills the next slot ------------------------------------
  const two = await copyMarker('CB-TWO');
  check('setup: a second selection', two.copied, JSON.stringify(two));
  r = await filledRows();
  check('copying again fills slot 2, newest focused',
    r.length === 2 && r[0].text === 'CB-ONE' && r[1].text === 'CB-TWO' && r[1].focused && !r[0].focused,
    JSON.stringify(r.map((x) => x.slot + ':' + x.text + (x.focused ? '*' : ''))));
  check('the clipboard follows the newest', (await clipboard()) === 'CB-TWO');

  // ---- 4. clicking a row chooses what ⌘V pastes ------------------------------
  await copyPanel((n, rr) => { rr.querySelector('.clipboard .ring-list .brow[data-slot="1"] .buf').click(); });
  await sleep(400);
  r = await filledRows();
  check('clicking the older row focuses it', r[0].focused && !r[1].focused);
  check('…and puts it on the clipboard', (await clipboard()) === 'CB-ONE');

  // Paste it into the pane for real and read back what the shell saw.
  tmux('send-keys', '-t', 'dev', 'clear', 'Enter');
  await sleep(600);
  await mgr((m) => m.focusedUnit.terminal.focus());
  await page.keyboard.press('Control+v');
  await sleep(1200);
  const pane = tmux('capture-pane', '-p', '-t', 'dev');
  check('⌘V in the pane types the FOCUSED entry', pane.includes('CB-ONE') && !pane.includes('CB-TWO'),
    pane.trim().split('\n').slice(-2).join(' / '));
  await page.keyboard.press('Control+u');   // clear the pasted line off the prompt
  await sleep(300);

  // ---- 5. × and Clear all ---------------------------------------------------------
  await copyPanel((n, rr) => { rr.querySelector('.clipboard .ring-list .brow[data-slot="2"] .buf .kill').click(); });
  await sleep(400);
  r = await filledRows();
  check('a row\'s × clears just that slot', r.length === 1 && r[0].text === 'CB-ONE', JSON.stringify(r.map((x) => x.text)));

  await copyPanel((n, rr) => { rr.querySelector('.clipboard .recent-h .clear-btn').click(); });
  await sleep(400);
  const asked = await copyPanel((n, rr) => rr.querySelector('.ttg-confirm')?.textContent.trim() || '');
  check('Clear all asks before destroying anything', /Clear the 1 entry/.test(asked), asked);
  await copyPanel((n, rr) => {
    [...rr.querySelectorAll('.ttg-confirm button')].find((b) => /Clear all/.test(b.textContent))?.click();
  });
  await sleep(400);
  r = await filledRows();
  check('Clear all empties the ring', r.length === 0, JSON.stringify(r.map((x) => x.text)));
  check('…and the system clipboard is untouched', (await clipboard()) === 'CB-ONE');

  // ---- 7. the toolbar pill ----------------------------------------------------
  await winPanel((n) => { n.collapsed = true; });
  await sleep(400);
  // Two entries so the count badge has something to report.
  const three = await copyMarker('CB-THREE');
  check('setup: a third selection copied', three.copied, JSON.stringify(three));
  const four = await copyMarker('CB-FOUR');
  check('setup: a fourth selection copied', four.copied, JSON.stringify(four));
  await sleep(3800);   // let the copy's peek go
  const pill = await toolbar((n, rr) => {
    const b = rr.querySelector('.mode');
    return { text: b?.textContent.trim() || '', badge: b?.querySelector('.bufn')?.textContent || '' };
  });
  check('the toolbar pill shows the mode and the buffer count',
    /NORMAL|COPY/.test(pill.text) && pill.badge === '2', JSON.stringify(pill));
  const modeBefore = await mgr((m) => !!m.focusedUnit?.layout?.activePaneInMode);
  await toolbar((n, rr) => { rr.querySelector('.mode').click(); });
  await sleep(1500);
  const modeAfter = await mgr((m) => !!m.focusedUnit?.layout?.activePaneInMode);
  check('clicking the pill really flips the pane\'s tmux mode',
    modeAfter !== modeBefore, `${modeBefore} -> ${modeAfter}`);
  check('…and opens nothing', (await copyPanel((n) => n.collapsed)) === true);
  const pillNow = await toolbar((n, rr) => rr.querySelector('.mode')?.textContent.trim() || '');
  check('…and the pill says the new mode', modeAfter ? /COPY/.test(pillNow) : /NORMAL/.test(pillNow), pillNow);
  await toolbar((n, rr) => { rr.querySelector('.mode').click(); });
  await sleep(1200);

  // ---- 8. the clipboard is the sidebar's last section -------------------------
  await openPanel();
  const order = await copyPanel((n, rr) => {
    const top = (sel) => { const e = rr.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().top) : null; };
    return { windows: top('.window-tabs'), marks: top('.marks-h'), clip: top('.clip-h'),
      // The side|bottom view row (.view-row, a35e24a) is the panel's own control and
      // closes the list; the last SECTION is the one before it.
      last: [...(rr.querySelector('.sidebar-content')?.children || [])]
        .filter((el) => !el.classList.contains('view-row')).pop()?.className || '' };
  });
  check('the clipboard is below the windows and the marks, at the bottom',
    order.windows !== null && order.marks !== null && order.clip !== null && order.marks > order.windows && order.clip > order.marks && /note/.test(order.last),
    JSON.stringify(order));

  // ---- 8. the ring survives a reload ---------------------------------------
  const beforeReload = (await filledRows()).map((x) => `${x.slot}:${x.text}`);
  check('setup: two entries to carry across the reload', beforeReload.length === 2,
    JSON.stringify(beforeReload));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(4500);
  await openPanel();
  const afterReload = (await filledRows()).map((x) => `${x.slot}:${x.text}`);
  check('the ring survives a reload, slots and all',
    JSON.stringify(afterReload) === JSON.stringify(beforeReload),
    `${JSON.stringify(beforeReload)} -> ${JSON.stringify(afterReload)}`);

  await browser.close();
  const bad = results.filter((r2) => !r2.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
