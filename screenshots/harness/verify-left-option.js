// Verification driver for LEFT OPTION SENDS ALT (resources/js/option-alt.js; Settings >
// Terminal > "Left Option sends Alt", on by default).
//
// On a Mac xterm.js treats Option as the key that composes characters (macOptionIsMeta is
// off), so Option+F reached the program as `ƒ`, never as Alt+F (`ESC f`), and TUIs like micro
// never got their Alt keys. Now the LEFT Option sends ESC + the key's base character (from
// ev.code) and the RIGHT Option keeps composing. The node tests (test/option-alt.test.mjs)
// pin the decision; this checks the wiring in a real browser against a real tmux:
//
//   1. the page thinks it is on a Mac (navigator.platform / userAgentData overridden before
//      any page script runs, so xterm.js, os.js and option-alt.js all see one): the setting is
//      in the registry and in the 🖱 menu, ticked.
//   2. in a pane running `cat -v`: left Option+f → ^[f; left Option+Shift+f → ^[F; the real
//      Mac form (a keydown with key 'ƒ', code 'KeyF', altKey after an AltLeft keydown) → ^[f,
//      and that keydown is cancelled so no composition or dead key starts.
//   3. the right Option sends no ESC, and its keydown is left alone, so the browser composes
//      as before (the composed character then arrives as text: `ƒ`, cat -v M-FM-^R).
//   4. a ⌃⌥ chord (⌃⌥T, Terminal > Text) still does its tmuxtogo action and sends nothing.
//   5. the menu row switches it off: no ESC from the left Option; the choice survives a
//      reload; switching it back on sends ESC again.
//   6. not a Mac (no override): the setting is not offered, and Alt+f is xterm.js's own ESC f.
//
// Run exactly like run.sh does, with DRIVER=verify-left-option.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' }).trim();

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// Make the page believe it runs on a Mac before any of its scripts read the platform:
// xterm.js reads navigator.platform once at load (Browser.ts isMac), os.js reads
// userAgentData.platform first, option-alt.js navigator.platform.
const PRETEND_MAC = () => {
  Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel', configurable: true });
  Object.defineProperty(Navigator.prototype, 'userAgentData', {
    get: () => ({ platform: 'macOS', mobile: false, brands: [], getHighEntropyValues: async () => ({ platform: 'macOS' }) }),
    configurable: true,
  });
};

async function until(fn, ms = 8000, step = 150) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(step); }
  return v;
}

// What the pane shows (tmux's own screen: the bytes that reached the program, as cat -v
// prints them and the tty echoes them).
const paneLines = () => tmux('capture-pane', '-p', '-t', 'dev').split('\n').map((l) => l.trimEnd());
// The pane's lines that end in a marker: the tty's echo, then cat -v's line.
async function linesFor(marker) {
  const got = await until(() => { const l = paneLines().filter((x) => x.endsWith(marker)); return l.length >= 2 ? l : null; }, 5000);
  return got || paneLines().filter((x) => x.endsWith(marker));
}

async function openPage(browser, { mac }) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, httpCredentials: { username: 'wt', password: 'wt' } });
  if (mac) await ctx.addInitScript(PRETEND_MAC);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await until(() => page.evaluate(() => !!window.splitManager?.focusedUnit?.terminal?.textarea), 15000);
  await sleep(2500);
  return { ctx, page };
}

// A fresh `cat -v` in the dev session's window (the one the primary region shows).
async function catPane(page) {
  tmux('send-keys', '-t', 'dev', 'C-c', '');
  tmux('send-keys', '-t', 'dev', 'clear; cat -v', 'Enter');
  await until(() => paneLines().some((l) => l.endsWith('cat -v')), 5000);
  await sleep(300);
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
  await sleep(150);
}

// Type a marker and Enter, so cat -v prints the line it collected.
async function endLine(page, marker) {
  await page.keyboard.type(marker);
  await page.keyboard.press('Enter');
  return linesFor(marker);
}

// A keydown as a Mac browser sends it for Option+F: key is the composed character.
// dispatchEvent's answer: false when a listener cancelled it.
const macKeydown = (page, extra = {}) => page.evaluate((x) => {
  const ta = window.splitManager.focusedUnit.terminal.textarea;
  const ev = new KeyboardEvent('keydown', { key: 'ƒ', code: 'KeyF', altKey: true, bubbles: true, cancelable: true, composed: true, ...x });
  const notCancelled = ta.dispatchEvent(ev);
  return { prevented: !notCancelled || ev.defaultPrevented };
}, extra);

const toolbarEval = (page, fn) => page.evaluate(([f]) => {
  const tb = document.querySelector('tmuxtogo-toolbar');
  return eval(f)(tb, tb?.shadowRoot);
}, [fn.toString()]);

// The 🖱 menu is in the tools tray (⋯): open both, as verify-appearance.js does.
async function openMouseMenu(page) {
  await toolbarEval(page, (tb) => { tb.toolsOpen = true; tb.mouseMenuOpen = true; });
  await until(() => toolbarEval(page, (tb, rr) => !!rr?.querySelector('.mouse-menu')), 3000);
}
const closeMouseMenu = async (page) => {
  await toolbarEval(page, (tb) => { tb.mouseMenuOpen = false; if (tb.toolsOpen) tb._toggleTools(); });
  await sleep(200);
};
const menuRow = (page) => toolbarEval(page, (tb, rr) => {
  const b = rr?.querySelector('.mouse-menu [data-left-option-alt]');
  if (!b) return null;
  const m = rr.querySelector('.mouse-menu').getBoundingClientRect();
  const r = b.getBoundingClientRect();
  return {
    label: b.querySelector('b')?.textContent.trim() || '',
    hint: b.querySelector('.mhint')?.textContent.trim() || '',
    pressed: b.getAttribute('aria-pressed'),
    tick: b.querySelector('.mark')?.textContent.trim() || '',
    inside: r.left >= m.left - 1 && r.right <= m.right + 1 && r.width > 0 && r.height > 0,
  };
});
const settingValue = (page) => page.evaluate(async () => {
  const { settings } = await import(TTG_ASSETS + 'js/settings-registry.js');
  return { present: settings.present('terminal.leftOptionAlt'), value: settings.get('terminal.leftOptionAlt'), stored: localStorage.getItem('tmuxtogo-left-option-alt') };
});

async function macPart(browser) {
  const { ctx, page } = await openPage(browser, { mac: true });

  // ---- 1. a Mac, and the setting is offered, on ----------------------------------------
  const plat = await page.evaluate(() => navigator.platform);
  check('the page believes it is on a Mac (navigator.platform)', plat === 'MacIntel', plat);
  const s0 = await settingValue(page);
  check('the setting is in the registry, on by default, with nothing stored yet', s0.present === true && s0.value === true && s0.stored === null, JSON.stringify(s0));
  await openMouseMenu(page);
  const row = await menuRow(page);
  check('the 🖱 menu has the row "Left Option sends Alt", ticked', row?.label === 'Left Option sends Alt' && row.pressed === 'true' && row.tick === '✓', JSON.stringify(row));
  check('…saying what the right Option still does', /right Option/.test(row?.hint || ''), row?.hint);
  check('…drawn inside the menu', row?.inside === true);
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.locator('tmuxtogo-toolbar [data-left-option-alt]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/left-option-menu.png` });
  await closeMouseMenu(page);

  // ---- 2. the left Option sends Alt ------------------------------------------------------
  await catPane(page);
  await page.keyboard.down('AltLeft');
  await page.keyboard.press('f');
  await page.keyboard.up('AltLeft');
  let l = await endLine(page, '.1.');
  check('left Option+f reaches the program as ESC f (cat -v ^[f)', l.some((x) => x.endsWith('^[f.1.')), JSON.stringify(l));

  await page.keyboard.down('AltLeft');
  await page.keyboard.down('Shift');
  await page.keyboard.press('KeyF');
  await page.keyboard.up('Shift');
  await page.keyboard.up('AltLeft');
  l = await endLine(page, '.2.');
  check('left Option+Shift+f reaches it as ESC F (^[F)', l.some((x) => x.endsWith('^[F.2.')), JSON.stringify(l));

  await page.keyboard.down('AltLeft');
  const k3 = await macKeydown(page);
  await page.keyboard.up('AltLeft');
  l = await endLine(page, '.3.');
  check("the real Mac form (key 'ƒ', code KeyF, after AltLeft) sends ESC f, not ƒ", l.some((x) => x.endsWith('^[f.3.')) && !l.some((x) => x.includes('M-F')), JSON.stringify(l));
  check('…and its keydown is cancelled, so no composed character or dead key starts', k3.prevented === true, JSON.stringify(k3));

  await page.keyboard.down('AltLeft');
  const k3d = await macKeydown(page, { key: 'Dead', code: 'KeyE' });
  await page.keyboard.up('AltLeft');
  l = await endLine(page, '.3d.');
  check("a dead key (key 'Dead', code KeyE) sends ESC e and is cancelled", l.some((x) => x.endsWith('^[e.3d.')) && k3d.prevented === true, JSON.stringify({ l, k3d }));

  // ---- 3. the right Option keeps composing ----------------------------------------------
  await page.keyboard.down('AltRight');
  await page.keyboard.press('f');
  const k4 = await macKeydown(page);
  await page.keyboard.up('AltRight');
  // What a Mac does next for a keydown nobody cancelled: the composed character arrives as text.
  if (!k4.prevented) await page.keyboard.insertText('ƒ');
  l = await endLine(page, '.4.');
  check('right Option+f sends no ESC', l.length >= 1 && !l.some((x) => x.includes('^[')), JSON.stringify(l));
  check('…its keydown is left to the browser (not cancelled), so it composes as before', k4.prevented === false, JSON.stringify(k4));
  check('…and the composed ƒ reaches the program as ƒ (cat -v M-FM-^R)', l.some((x) => x === 'M-FM-^R.4.'), JSON.stringify(l));

  // ---- 4. a ⌃⌥ chord is still tmuxtogo's -----------------------------------------------
  const text0 = await page.evaluate(async () => (await import(TTG_ASSETS + 'js/settings-registry.js')).settings.get('terminal.text'));
  await page.keyboard.down('Control');
  await page.keyboard.down('AltLeft');
  await page.keyboard.press('KeyT');
  await page.keyboard.up('AltLeft');
  await page.keyboard.up('Control');
  const text1 = await until(async () => { const v = await page.evaluate(async () => (await import(TTG_ASSETS + 'js/settings-registry.js')).settings.get('terminal.text')); return v !== text0 ? { v } : null; }, 3000);
  l = await endLine(page, '.5.');
  check('⌃⌥T still does its tmuxtogo action (Prose text flips)', !!text1 && text1.v !== text0, `${text0} -> ${text1?.v}`);
  check('…and sends nothing to the pane', l.some((x) => x === '.5.') && !l.some((x) => x.includes('^[') || x.includes('^T')), JSON.stringify(l));
  await page.keyboard.down('Control');
  await page.keyboard.down('AltLeft');
  await page.keyboard.press('KeyT');
  await page.keyboard.up('AltLeft');
  await page.keyboard.up('Control');
  await sleep(300);

  // ---- 5. switched off from the menu ----------------------------------------------------
  await openMouseMenu(page);
  await page.locator('tmuxtogo-toolbar [data-left-option-alt]').click();
  await sleep(300);
  const rowOff = await menuRow(page);
  const sOff = await settingValue(page);
  check('clicking the row switches it off: unticked, stored in this browser', rowOff?.pressed === 'false' && rowOff.tick === '' && sOff.value === false && sOff.stored === '0', JSON.stringify({ rowOff, sOff }));
  await closeMouseMenu(page);
  await page.evaluate(() => window.splitManager.focusedUnit.terminal.focus());
  await page.keyboard.down('AltLeft');
  await page.keyboard.press('f');
  const k6 = await macKeydown(page);
  await page.keyboard.up('AltLeft');
  l = await endLine(page, '.6.');
  check('off: left Option+f sends no ESC', l.length >= 1 && !l.some((x) => x.includes('^[')), JSON.stringify(l));
  check('off: its keydown is left to the browser to compose', k6.prevented === false, JSON.stringify(k6));

  await page.reload({ waitUntil: 'domcontentloaded' });
  await until(() => page.evaluate(() => !!window.splitManager?.focusedUnit?.terminal?.textarea), 15000);
  await sleep(2500);
  await openMouseMenu(page);
  const rowReload = await menuRow(page);
  check('the choice survives a reload (row unticked)', rowReload?.pressed === 'false', JSON.stringify(rowReload));
  await page.locator('tmuxtogo-toolbar [data-left-option-alt]').click();
  await sleep(300);
  const rowOn = await menuRow(page);
  check('clicking again switches it back on', rowOn?.pressed === 'true' && (await settingValue(page)).stored === '1', JSON.stringify(rowOn));
  await closeMouseMenu(page);
  await catPane(page);
  await page.keyboard.down('AltLeft');
  await page.keyboard.press('b');
  await page.keyboard.up('AltLeft');
  l = await endLine(page, '.7.');
  check('on again: left Option+b sends ESC b (^[b)', l.some((x) => x.endsWith('^[b.7.')), JSON.stringify(l));

  await ctx.close();
}

async function linuxPart(browser) {
  // ---- 6. not a Mac -----------------------------------------------------------------------
  const { ctx, page } = await openPage(browser, { mac: false });
  const s = await settingValue(page);
  check('not a Mac: the setting is not offered', s.present === false, JSON.stringify(s));
  await openMouseMenu(page);
  check('…and the 🖱 menu has no row for it', (await menuRow(page)) === null);
  await closeMouseMenu(page);
  await catPane(page);
  await page.keyboard.down('AltRight');
  await page.keyboard.press('f');
  await page.keyboard.up('AltRight');
  const l = await endLine(page, '.8.');
  check("…and Alt+f (either Alt) is xterm.js's own ESC f, as before", l.some((x) => x.endsWith('^[f.8.')), JSON.stringify(l));
  await ctx.close();
}

async function main() {
  const browser = await chromium.launch();
  await macPart(browser);
  await linuxPart(browser);
  tmux('send-keys', '-t', 'dev', 'C-c', '');
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('DRIVER ERROR', e); process.exit(1); });
