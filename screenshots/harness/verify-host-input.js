// Verification driver: host input, bridge version 2 (resources/js/host-input.js and
// the key, text and paste commands of resources/js/host-bridge.js).
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every
// message) with hostInput: true in its init profile, at desktop size. A program in
// tmux (a raw-mode python reader in its own window) writes every byte it receives
// to a file, so each check reads exactly what reached the program:
//
//   • hello says bridge 2 and lists the five version-1 commands then key, text,
//     paste; the state has inputTarget; the profile echoes hostInput;
//   • the byte table: every key below, sent as `key`, arrives as the expected bytes
//     in normal and in application cursor mode (the program switches DECCKM and the
//     keypad); and each key a keyboard can press arrives the same as a real key
//     pressed into the terminal — `key` takes the real key's path;
//   • the page's ⌃⌥ chords sent as `key` run the page's action (⌃⌥W the sidebar,
//     ⌃⌥[ copy mode, ⌃⌥S the find bar, ⌃⌥, a rename) and type nothing;
//   • text and paste arrive intact, quotes, dashes and non-ASCII included; paste is
//     wrapped when the program asked for bracketed paste, not otherwise;
//   • inputTarget: the find field, the sidebar (its type-ahead filter) and the
//     rename field report 'field'; closing each reports 'terminal';
//   • hostInput: the terminal does not take keyboard focus by itself (not on load,
//     not after a key, not when a field closes), its input asks for no keyboard
//     (inputmode="none"), the bottom bar stays hidden although picked, the keyboard
//     follower does not scroll; setProfile without the flag gives all of that back
//     with no reload, and with it again takes it away;
//   • at phone size with touch, with hostInput from the first frame: the terminal's
//     input is never focused, hello says 'terminal', keys and text go through;
//   • without hostInput (handler present) and without a host at all: the terminal
//     takes focus on load, no inputmode, the picked bottom bar shows, the follower
//     scrolls — as before.
//
// BREAK=1 serves host-bridge.js with the `key` command stubbed out (answers false,
// does nothing): the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-host-input.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const OUT = '/tmp/hi-keys.bin';
const PROG = '/tmp/hi-keyprint.py';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

// The program: raw mode, the requested modes on, every read appended to OUT.
fs.writeFileSync(PROG, `
import os, sys, tty
out, mode = sys.argv[1], sys.argv[2]
tty.setraw(0)
pre = '\\x1b[?1h\\x1b=' if 'app' in mode else '\\x1b[?1l\\x1b>'
pre += '\\x1b[?2004h' if 'paste' in mode else '\\x1b[?2004l'
os.write(1, (pre + 'KEYS ' + mode + ' ready\\r\\n').encode())
open(out + '.ready', 'w').write(mode)
while True:
    b = os.read(0, 4096)
    if not b:
        break
    with open(out, 'ab') as f:
        f.write(b)
    os.write(1, (b.hex(' ') + '\\r\\n').encode())
`);

async function program(mode) {
  try { fs.unlinkSync(OUT + '.ready'); } catch (e) { /* first start */ }
  const cmd = `python3 ${PROG} ${OUT} ${mode}`;
  const has = tmux('list-windows', '-t', 'dev', '-F', '#{window_name}').split('\n').includes('keys');
  if (has) tmux('respawn-pane', '-k', '-t', 'dev:keys', cmd);
  else tmux('new-window', '-d', '-t', 'dev', '-n', 'keys', cmd);
  tmux('select-window', '-t', 'dev:keys');
  for (let i = 0; i < 50; i++) {
    try { if (fs.readFileSync(OUT + '.ready', 'utf8') === mode) break; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  await sleep(700);   // the page's view of the window settles
  fs.writeFileSync(OUT, '');
}

// What reached the program after `fn`: waits for the bytes to stop coming (a lone
// Esc takes tmux's escape-time, 500 ms).
async function bytesOf(fn, maxMs = 2200) {
  fs.writeFileSync(OUT, '');
  await fn();
  const t0 = Date.now();
  let last = -1, since = Date.now();
  while (Date.now() - t0 < maxMs) {
    const n = fs.statSync(OUT).size;
    if (n !== last) { last = n; since = Date.now(); } else if (n > 0 && Date.now() - since >= 250) break;
    await sleep(40);
  }
  return fs.readFileSync(OUT);
}
const show = (b) => JSON.stringify(Buffer.isBuffer(b) ? b.toString('latin1') : b).replace(/\\u001b/g, '\\e');
const same = (buf, str) => buf.equals(Buffer.from(str, 'utf8'));

// The byte table. [label, key command argument, normal-mode bytes, application-mode
// bytes (undefined: the same), what Playwright presses for the real key (null: no
// real-key comparison — the key's bytes are the page's own addition for host keys)].
// Bytes are what tmux delivers to the program: tmux re-encodes every key for the
// pane's own modes, so the cursor keys change with DECCKM and the rest do not.
const E = '\x1b';
const TABLE = [
  ['ArrowUp', { key: 'ArrowUp' }, `${E}[A`, `${E}OA`, 'ArrowUp'],
  ['ArrowDown', { key: 'ArrowDown' }, `${E}[B`, `${E}OB`, 'ArrowDown'],
  ['ArrowRight', { key: 'ArrowRight' }, `${E}[C`, `${E}OC`, 'ArrowRight'],
  ['ArrowLeft', { key: 'ArrowLeft' }, `${E}[D`, `${E}OD`, 'ArrowLeft'],
  ['Home', { key: 'Home' }, `${E}[1~`, undefined, 'Home'],
  ['End', { key: 'End' }, `${E}[4~`, undefined, 'End'],
  ['PageUp', { key: 'PageUp' }, `${E}[5~`, undefined, 'PageUp'],
  ['PageDown', { key: 'PageDown' }, `${E}[6~`, undefined, 'PageDown'],
  ['Insert', { key: 'Insert' }, `${E}[2~`, undefined, 'Insert'],
  ['Delete', { key: 'Delete' }, `${E}[3~`, undefined, 'Delete'],
  ['F1', { key: 'F1' }, `${E}OP`, undefined, 'F1'],
  ['F2', { key: 'F2' }, `${E}OQ`, undefined, 'F2'],
  ['F3', { key: 'F3' }, `${E}OR`, undefined, 'F3'],
  ['F4', { key: 'F4' }, `${E}OS`, undefined, 'F4'],
  ['F5', { key: 'F5' }, `${E}[15~`, undefined, 'F5'],
  ['F6', { key: 'F6' }, `${E}[17~`, undefined, 'F6'],
  ['F7', { key: 'F7' }, `${E}[18~`, undefined, 'F7'],
  ['F8', { key: 'F8' }, `${E}[19~`, undefined, 'F8'],
  ['F9', { key: 'F9' }, `${E}[20~`, undefined, 'F9'],
  ['F10', { key: 'F10' }, `${E}[21~`, undefined, 'F10'],
  ['F11', { key: 'F11' }, `${E}[23~`, undefined, 'F11'],
  ['F12', { key: 'F12' }, `${E}[24~`, undefined, 'F12'],
  ['Esc', { key: 'Escape' }, E, undefined, 'Escape'],
  ['Tab', { key: 'Tab' }, '\t', undefined, 'Tab'],
  ['Shift-Tab', { key: 'Tab', shift: true }, `${E}[Z`, undefined, 'Shift+Tab'],
  ['Enter', { key: 'Enter' }, '\r', undefined, 'Enter'],
  // Not distinguishable from Enter: xterm.js 5.5 has no extended key reporting.
  ['Shift-Enter', { key: 'Enter', shift: true }, '\r', undefined, 'Shift+Enter'],
  ['Ctrl-Enter', { key: 'Enter', ctrl: true }, '\r', undefined, 'Control+Enter'],
  ['Alt-Enter', { key: 'Enter', alt: true }, `${E}\r`, undefined, 'Alt+Enter'],
  ['Backspace', { key: 'Backspace' }, '\x7f', undefined, 'Backspace'],
  ['Ctrl-Backspace', { key: 'Backspace', ctrl: true }, '\x08', undefined, 'Control+Backspace'],
  ['Alt-Backspace', { key: 'Backspace', alt: true }, `${E}\x7f`, undefined, 'Alt+Backspace'],
  ['Ctrl-C', { key: 'c', ctrl: true }, '\x03', undefined, 'Control+c'],
  ['Ctrl-D', { key: 'd', ctrl: true }, '\x04', undefined, 'Control+d'],
  ['Ctrl-Z', { key: 'z', ctrl: true }, '\x1a', undefined, 'Control+z'],
  ['Ctrl-L', { key: 'l', ctrl: true }, '\x0c', undefined, 'Control+l'],
  ['Ctrl-R', { key: 'r', ctrl: true }, '\x12', undefined, 'Control+r'],
  ['Ctrl-A', { key: 'a', ctrl: true }, '\x01', undefined, 'Control+a'],
  ['Ctrl-E', { key: 'e', ctrl: true }, '\x05', undefined, 'Control+e'],
  ['Ctrl-K', { key: 'k', ctrl: true }, '\x0b', undefined, 'Control+k'],
  ['Ctrl-U', { key: 'u', ctrl: true }, '\x15', undefined, 'Control+u'],
  ['Ctrl-W', { key: 'w', ctrl: true }, '\x17', undefined, 'Control+w'],
  ['Ctrl-Space', { key: ' ', ctrl: true }, '\x00', undefined, 'Control+Space'],
  ['Ctrl-@', { key: '@', ctrl: true }, '\x00', undefined, 'Control+Shift+Digit2'],
  ['Ctrl-[', { key: '[', ctrl: true }, E, undefined, 'Control+BracketLeft'],
  ['Ctrl-\\', { key: '\\', ctrl: true }, '\x1c', undefined, 'Control+Backslash'],
  ['Ctrl-]', { key: ']', ctrl: true }, '\x1d', undefined, 'Control+BracketRight'],
  ['Ctrl-_', { key: '_', ctrl: true }, '\x1f', undefined, 'Control+Shift+Minus'],
  // xterm encodes nothing for these; the page adds the bytes a terminal sends.
  ['Ctrl-^', { key: '^', ctrl: true }, '\x1e', undefined, null],
  ['Ctrl-/', { key: '/', ctrl: true }, '\x1f', undefined, null],
  ['Ctrl-?', { key: '?', ctrl: true }, '\x7f', undefined, null],
  ['Alt-B', { key: 'b', alt: true }, `${E}b`, undefined, 'Alt+b'],
  ['Alt-F', { key: 'f', alt: true }, `${E}f`, undefined, 'Alt+f'],
  ['Alt-D', { key: 'd', alt: true }, `${E}d`, undefined, 'Alt+d'],
  ['Alt-.', { key: '.', alt: true }, `${E}.`, undefined, 'Alt+Period'],
  ['Ctrl-Right', { key: 'ArrowRight', ctrl: true }, `${E}[1;5C`, undefined, 'Control+ArrowRight'],
  ['Ctrl-Left', { key: 'ArrowLeft', ctrl: true }, `${E}[1;5D`, undefined, 'Control+ArrowLeft'],
  // On a Linux client the page sends Alt-←/→ as Ctrl-←/→ (arrow-keys.js; a Mac or
  // an iPhone gets Esc b / Esc f).
  ['Alt-Left', { key: 'ArrowLeft', alt: true }, `${E}[1;5D`, undefined, 'Alt+ArrowLeft'],
  ['Shift-Up', { key: 'ArrowUp', shift: true }, `${E}[1;2A`, undefined, 'Shift+ArrowUp'],
  ['Ctrl-Home', { key: 'Home', ctrl: true }, `${E}[1;5H`, undefined, 'Control+Home'],
  ['Ctrl-End', { key: 'End', ctrl: true }, `${E}[1;5F`, undefined, 'Control+End'],
  ['Ctrl-PageUp', { key: 'PageUp', ctrl: true }, `${E}[5;5~`, undefined, 'Control+PageUp'],
  ['Shift-F6', { key: 'F6', shift: true }, `${E}[17;2~`, undefined, 'Shift+F6'],
  ['Ctrl-F5', { key: 'F5', ctrl: true }, `${E}[15;5~`, undefined, 'Control+F5'],
  ['Alt-F4', { key: 'F4', alt: true }, `${E}[1;3S`, undefined, 'Alt+F4'],
  ['a', { key: 'a' }, 'a', undefined, 'a'],
  ['A (Shift-a)', { key: 'a', shift: true }, 'A', undefined, 'Shift+KeyA'],
  ['|', { key: '|' }, '|', undefined, null],
  ['~', { key: '~' }, '~', undefined, null],
  ['"', { key: '"' }, '"', undefined, null],
  ["'", { key: "'" }, "'", undefined, null],
  ['-', { key: '-' }, '-', undefined, null],
  ['`', { key: '`' }, '`', undefined, null],
  ['é', { key: 'é' }, 'é', undefined, null],
];

const ALL = ['toggleSidebar', 'toggleCopyMode', 'toggleTools', 'openStatus', 'showPanel', 'key', 'text', 'paste'];

// The fake host, as an init script, plus what the hostInput checks need: a picked
// bottom bar, a fake visual viewport (the phone keyboard, as verify-keyboard-follow
// does it) and a count of the follower's page scrolls.
const fakeHost = ({ handler, profile }) => {
  window.__hostMsgs = [];
  if (handler) {
    window.webkit = { messageHandlers: { tmuxToGoHost: {
      postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }),
    } } };
    if (profile) window.__tmuxToGoHostInit = { v: 2, profile };
  }
  try { localStorage.setItem('tmuxtogo-bottom-bar', '1'); } catch (e) { /* none */ }
  const fake = new EventTarget();
  Object.assign(fake, { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1, pageTop: 0 });
  Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
  window.__scrolls = 0;
  // Every time a terminal's xterm input gets the keyboard.
  window.__xtermFocus = 0;
  document.addEventListener('focusin', (e) => {
    if (e.target?.classList?.contains('xterm-helper-textarea')) window.__xtermFocus++;
  }, true);
  const by = window.scrollBy.bind(window), to = window.scrollTo.bind(window);
  window.scrollBy = (...a) => { window.__scrolls++; return by(...a); };
  window.scrollTo = (...a) => { window.__scrolls++; return to(...a); };
};

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const lastState = async (page) => {
  const all = await msgs(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i].m.type === 'state' || all[i].m.type === 'hello') return all[i].m.state;
  return null;
};
async function stateUntil(page, pred, ms = 4000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < ms) {
    s = await lastState(page);
    if (s && pred(s)) return s;
    await sleep(100);
  }
  return s;
}
const cmd = (page, name, arg) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, arg]);
const key = (page, arg) => cmd(page, 'key', arg);
// Where the keyboard is: the xterm input of the focused view, a field, the body.
const focusInfo = (page) => page.evaluate(() => {
  let el = document.activeElement;
  const hosts = [];
  while (el?.shadowRoot?.activeElement) { hosts.push(el.tagName); el = el.shadowRoot.activeElement; }
  const ta = window.splitManager?.focusedView?.terminal?.textarea;
  return {
    xterm: !!el?.classList?.contains('xterm-helper-textarea'), focusedXterm: !!ta && el === ta,
    tag: el?.tagName, hosts, inputmode: ta?.getAttribute('inputmode') ?? null, xtermFocus: window.__xtermFocus,
    bar: (() => { const b = document.querySelector('tmuxtogo-mobile-controls'); return !!b && !b.hidden && b.getBoundingClientRect().height > 0; })(),
  };
});
const follow = async (page) => {
  // The phone keyboard opens and closes; the follower scrolls the page for each when it acts.
  const before = await page.evaluate(() => window.__scrolls);
  await page.evaluate(() => { const vv = window.visualViewport; vv.height = innerHeight - 300; vv.dispatchEvent(new Event('resize')); });
  await sleep(500);
  await page.evaluate(() => window.scrollTo(0, 0));   // (counted: subtract it)
  await page.evaluate(() => { const vv = window.visualViewport; vv.height = innerHeight; vv.dispatchEvent(new Event('resize')); });
  await sleep(200);
  return (await page.evaluate(() => window.__scrolls)) - before - 1;
};

// The focused view's cursor as xterm drew it: 'focused' (the block, blinking as configured, as for a
// terminal with the keyboard), 'outline' (xterm's unfocused cursor) or its classes.
const cursorOf = (page) => page.evaluate(() => {
  const c = window.splitManager?.focusedView?.terminal?.element?.querySelector('.xterm-rows .xterm-cursor');
  if (!c) return null;
  const t = window.splitManager.focusedView.terminal;
  const rows = t.element.querySelector('.xterm-rows');
  // Focused: the block, blinking as configured (the blink class, and the row
  // container's focus class that runs its animation).
  const blinks = c.classList.contains('xterm-cursor-blink') && rows.classList.contains('xterm-focus');
  if (c.classList.contains('xterm-cursor-block') && blinks === !!t.options.cursorBlink) return 'focused';
  if (c.classList.contains('xterm-cursor-outline')) return 'outline';
  return `${c.className} rows=${rows.className} blink=${t.options.cursorBlink}`;
});
async function cursorUntil(page, want, ms = 3000) {
  const t0 = Date.now();
  let c = null;
  while (Date.now() - t0 < ms) {
    c = await cursorOf(page);
    if (c === want) return c;
    await sleep(100);
  }
  return c;
}
// The recents strip's tabs as drawn, and the name of the window the focused view shows.
const stripOf = (page) => page.evaluate(() => {
  const sm = window.splitManager;
  const tabs = [...(sm.toolbar?.shadowRoot?.querySelectorAll('.rtab:not(.spare) .tab') || [])]
    .filter((t) => t.getBoundingClientRect().width > 0).map((t) => t.textContent.replace(/\s+/g, ' ').trim());
  const l = sm.focusedUnit?.layout;
  const name = (l?.windows || []).find((w) => w.id === l?.activeWindowId)?.name || null;
  return { tabs, name };
});

async function newPage(browser, arg, errors, opts = { viewport: { width: 1200, height: 800 } }) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/host-bridge.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = "case 'key': {";
      if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
      body = body.replace(a, "case 'key': return false;\n        case 'key-stubbed': {");
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, arg);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page };
}

async function byteTable(page, mode) {
  await program(mode);
  const got = {};
  for (const [label, arg, normal, app] of TABLE) {
    const want = mode === 'app' && app !== undefined ? app : normal;
    let ok = false;
    const b = await bytesOf(async () => { ok = (await key(page, arg)) === true; });
    got[label] = b;
    check(`${mode}: ${label} arrives as ${show(want)}`, ok && same(b, want), `answered ${ok}, got ${show(b)}`);
  }
  return got;
}

async function realKeys(page, mode, hostBytes) {
  await program(mode);
  await page.evaluate(() => window.splitManager.focusedView.terminal.textarea.focus());
  for (const [label, , , , press] of TABLE) {
    if (!press) continue;
    const b = await bytesOf(() => page.keyboard.press(press));
    check(`${mode}: ${label} as \`key\` = the real key (${press})`, b.equals(hostBytes[label]), `real ${show(b)}, key ${show(hostBytes[label])}`);
  }
  // Leave the keyboard where hostInput keeps it: not in the terminal.
  await page.evaluate(() => document.activeElement?.blur());
}

async function hostedRun(browser, errors) {
  const label = 'hostInput';
  const { ctx, page } = await newPage(browser, { handler: true, profile: { hostInput: true } }, errors);

  // ---- hello ----
  const hellos = (await msgs(page)).filter((x) => x.m.type === 'hello');
  const h = hellos[0]?.m;
  check(`${label}: hello says bridge 2 and lists the version-1 commands, then key, text, paste`,
    // (Later additions follow them: the settings feature's setSetting, runAction.)
    hellos.length === 1 && h?.bridge === 2 && JSON.stringify(h.commands.slice(0, ALL.length)) === JSON.stringify(ALL), JSON.stringify({ bridge: h?.bridge, commands: h?.commands }));
  // A desktop-wide page opens with the sidebar, which takes the keyboard (its browse):
  // 'field'. Closed, the keyboard goes back to the terminal side.
  check(`${label}: hello's state has inputTarget`, ['terminal', 'field'].includes(h?.state?.inputTarget), JSON.stringify(h?.state));
  let f0 = await focusInfo(page);
  let st = await page.evaluate(() => window.tmuxToGoHost.getState());
  check(`${label}: inputTarget follows the keyboard: 'field' exactly while the sidebar has it`,
    (st.inputTarget === 'field') === f0.hosts.includes('TMUXTOGO-SIDEBAR') && st.inputTarget !== 'none', JSON.stringify({ st, f0 }));
  if (st.inputTarget === 'field') {
    check(`${label}: while the sidebar has the keyboard the cursor is drawn unfocused (outline)`, (await cursorUntil(page, 'outline')) === 'outline', await cursorOf(page));
  }
  if (st.sidebarOpen) await cmd(page, 'toggleSidebar');
  st = await stateUntil(page, (x) => x.sidebarOpen === false && x.inputTarget === 'terminal');
  check(`${label}: with the sidebar closed, inputTarget is 'terminal'`, st?.inputTarget === 'terminal' && st?.sidebarOpen === false, JSON.stringify(st));
  check(`${label}: …and the cursor is drawn focused (the block, blinking as configured) although xterm's input has no DOM focus`,
    (await cursorUntil(page, 'focused')) === 'focused' && !(await focusInfo(page)).xterm, await cursorOf(page));
  check(`${label}: hello's profile echoes hostInput: true`, h?.profile?.hostInput === true, JSON.stringify(h?.profile));
  check(`${label}: window.tmuxToGoHost.version is 2`, await page.evaluate(() => window.tmuxToGoHost?.version === 2));

  // ---- hostInput's effects ----
  let f = await focusInfo(page);
  check(`${label}: the terminal did not take the keyboard on load (its input was never focused)`, !f.xterm && f.xtermFocus === 0, JSON.stringify(f));
  check(`${label}: xterm's input asks for no keyboard (inputmode none)`, f.inputmode === 'none', JSON.stringify(f));
  check(`${label}: the bottom bar stays hidden although this browser picked it`, !f.bar, JSON.stringify(f));
  check(`${label}: the keyboard follower does not scroll the page`, (await follow(page)) === 0);

  // ---- the byte table ----
  const normal = await byteTable(page, 'normal');
  f = await focusInfo(page);
  check(`${label}: after all those keys the terminal's input was still never focused`, !f.xterm && f.xtermFocus === 0, JSON.stringify(f));
  const app = await byteTable(page, 'app');
  await realKeys(page, 'normal', normal);
  await realKeys(page, 'app', app);

  // ---- bad arguments ----
  check(`${label}: key with an unknown name, a string, or nothing answers false`,
    (await key(page, { key: 'NotAKey' })) === false && (await key(page, 'ArrowUp')) === false && (await key(page)) === false
    && (await key(page, { key: 'F13' })) === false);
  check(`${label}: text and paste without a string answer false`,
    (await cmd(page, 'text', '')) === false && (await cmd(page, 'text', 5)) === false
    && (await cmd(page, 'paste', '')) === false && (await cmd(page, 'paste', { t: 'x' })) === false);

  // ---- text and paste ----
  await program('normal');
  const TEXT = `echo "it's — a test" -- --x 'q' é ü 😀 \`ls\` $HOME | ~`;
  let ok = false;
  let b = await bytesOf(async () => { ok = (await cmd(page, 'text', TEXT)) === true; });
  check(`${label}: text arrives byte for byte (straight quotes, dashes, non-ASCII, emoji)`, ok && same(b, TEXT), `answered ${ok}, got ${show(b)}`);
  const PASTE = 'line one\nline "two" — end';
  b = await bytesOf(async () => { ok = (await cmd(page, 'paste', PASTE)) === true; });
  check(`${label}: paste arrives with a terminal's CR line ends, not wrapped (no bracketed paste asked)`,
    ok && same(b, PASTE.replace(/\n/g, '\r')), `answered ${ok}, got ${show(b)}`);
  await program('paste');
  b = await bytesOf(async () => { ok = (await cmd(page, 'paste', PASTE)) === true; });
  check(`${label}: paste is wrapped when the program asked for bracketed paste`,
    ok && same(b, `${E}[200~${PASTE.replace(/\n/g, '\r')}${E}[201~`), `answered ${ok}, got ${show(b)}`);
  b = await bytesOf(async () => { ok = (await cmd(page, 'text', 'typed')) === true; });
  check(`${label}: text is typing, never wrapped as a paste`, ok && same(b, 'typed'), show(b));
  await program('normal');

  // ---- the page's chords, sent as keys ----
  // (The real-key comparison focused the terminal's input on purpose; count from here.)
  const xf = (await focusInfo(page)).xtermFocus;
  const truth = () => page.evaluate(() => ({
    sidebarOpen: !window.splitManager.sidebar.collapsed,
    tmuxInMode: !!window.splitManager.focusedUnit?.layout?.activePaneInMode,
    copyMode: !!window.splitManager.toolbar.copyMode,
  }));
  b = await bytesOf(async () => { ok = (await key(page, { key: 'w', ctrl: true, alt: true })) === true; }, 1200);
  let s = await stateUntil(page, (x) => x.sidebarOpen === true);
  check(`${label}: ⌃⌥W as \`key\` opens the sidebar (the page's chord), and the state says so`, ok && (await truth()).sidebarOpen && s?.sidebarOpen === true, JSON.stringify(s));
  check(`${label}: …and types nothing into the program`, b.length === 0, show(b));
  s = await stateUntil(page, (x) => x.inputTarget === 'field');
  f = await focusInfo(page);
  check(`${label}: the sidebar has the keyboard (its type-ahead filter): inputTarget 'field'`, s?.inputTarget === 'field', JSON.stringify({ s, f }));
  await page.keyboard.type('ed');   // the system keyboard the host yields to, typing into the filter
  await sleep(400);
  const filter = await page.evaluate(() => !!document.querySelector('tmuxtogo-sidebar')?.shadowRoot?.querySelector('.filter-chip'));
  check(`${label}: …typing there filters the sidebar`, filter);
  await key(page, { key: 'w', ctrl: true, alt: true });
  s = await stateUntil(page, (x) => x.sidebarOpen === false && x.inputTarget === 'terminal');
  f = await focusInfo(page);
  check(`${label}: ⌃⌥W again closes it; inputTarget is back to 'terminal'`, !(await truth()).sidebarOpen && s?.sidebarOpen === false && s?.inputTarget === 'terminal', JSON.stringify(s));
  check(`${label}: …without the terminal taking the keyboard`, !f.xterm && f.xtermFocus === xf, JSON.stringify(f));

  b = await bytesOf(async () => { ok = (await key(page, { key: '[', ctrl: true, alt: true })) === true; }, 1200);
  s = await stateUntil(page, (x) => x.copyMode === true, 5000);
  let t = await truth();
  for (let i = 0; i < 20 && !t.tmuxInMode; i++) { await sleep(200); t = await truth(); }
  check(`${label}: ⌃⌥[ as \`key\` enters tmux copy mode, and the state says so`, ok && t.tmuxInMode && s?.copyMode === true, JSON.stringify({ s, t }));
  check(`${label}: …and types nothing into the program`, b.length === 0, show(b));
  b = await bytesOf(() => key(page, { key: 'q' }), 1200);
  s = await stateUntil(page, (x) => x.copyMode === false, 5000);
  t = await truth();
  for (let i = 0; i < 20 && t.tmuxInMode; i++) { await sleep(200); t = await truth(); }
  check(`${label}: q as \`key\` is copy mode's (leaves it), not the program's`, !t.tmuxInMode && s?.copyMode === false && b.length === 0, JSON.stringify({ s, t, b: show(b) }));

  // ---- inputTarget: the find field, a rename field ----
  ok = (await key(page, { key: 's', ctrl: true, alt: true })) === true;
  s = await stateUntil(page, (x) => x.inputTarget === 'field');
  f = await focusInfo(page);
  check(`${label}: ⌃⌥S as \`key\` opens the find bar; its field has the keyboard: inputTarget 'field'`, ok && s?.inputTarget === 'field' && f.tag === 'INPUT', JSON.stringify({ s, f }));
  check(`${label}: …and the cursor is drawn unfocused (outline) while the field has it`, (await cursorUntil(page, 'outline')) === 'outline', await cursorOf(page));
  await page.keyboard.press('Escape');
  s = await stateUntil(page, (x) => x.inputTarget === 'terminal');
  f = await focusInfo(page);
  check(`${label}: Esc closes the find bar: 'terminal' again, and the terminal did not take the keyboard`, s?.inputTarget === 'terminal' && !f.xterm && f.xtermFocus === xf, JSON.stringify({ s, f }));
  check(`${label}: …and the cursor is drawn focused again`, (await cursorUntil(page, 'focused')) === 'focused', await cursorOf(page));

  ok = (await key(page, { key: ',', ctrl: true, alt: true })) === true;
  s = await stateUntil(page, (x) => x.inputTarget === 'field');
  f = await focusInfo(page);
  check(`${label}: ⌃⌥, as \`key\` starts a rename; the rename field has the keyboard: inputTarget 'field'`, ok && s?.inputTarget === 'field' && f.tag === 'INPUT', JSON.stringify({ s, f }));
  await page.keyboard.press('Escape');
  await sleep(300);
  if (!(await truth()).sidebarOpen) { /* closed with the rename */ } else await key(page, { key: 'w', ctrl: true, alt: true });
  s = await stateUntil(page, (x) => x.inputTarget === 'terminal');
  f = await focusInfo(page);
  check(`${label}: Esc ends the rename: 'terminal' again, without the terminal taking the keyboard`, s?.inputTarget === 'terminal' && !f.xterm && f.xtermFocus === xf, JSON.stringify({ s, f }));
  const states = (await msgs(page)).filter((x) => x.m.type === 'state').map((x) => JSON.stringify(x.m.state));
  check(`${label}: no state message repeats the one before it`, states.every((x, i) => i === 0 || x !== states[i - 1]), `${states.length} messages`);

  // ---- hostInput off and on again, no reload ----
  await page.evaluate(() => { window.__noReload = 'kept'; });
  check(`${label}: setProfile without hostInput answers true`, (await page.evaluate(() => window.tmuxToGoHost.setProfile({ toolbar: 'full' }))) === true);
  await sleep(500);
  f = await focusInfo(page);
  check(`${label}, off: the picked bottom bar is back and the terminal's input takes a keyboard again`, f.bar && f.inputmode === null, JSON.stringify(f));
  check(`${label}, off: the keyboard follower scrolls again`, (await follow(page)) > 0);
  await page.evaluate(() => window.splitManager.focusedUnit.focus());
  f = await focusInfo(page);
  check(`${label}, off: the page can focus the terminal again`, f.focusedXterm, JSON.stringify(f));
  check(`${label}, off: the cursor follows DOM focus as before: focused with the input focused`, (await cursorUntil(page, 'focused')) === 'focused', await cursorOf(page));
  await page.evaluate(() => document.activeElement?.blur());
  check(`${label}, off: …and an outline once the input loses focus`, (await cursorUntil(page, 'outline')) === 'outline', await cursorOf(page));
  await page.evaluate(() => window.tmuxToGoHost.setProfile({ toolbar: 'full', hostInput: true }));
  await sleep(500);
  f = await focusInfo(page);
  check(`${label}, on again: the bar hides and the input asks for no keyboard`, !f.bar && f.inputmode === 'none', JSON.stringify(f));
  await page.evaluate(() => { document.activeElement?.blur(); window.splitManager.focusedUnit.focus(); });
  f = await focusInfo(page);
  check(`${label}, on again: the page's focus() leaves the terminal unfocused`, !f.xterm, JSON.stringify(f));
  check(`${label}, on again: …and the cursor is drawn focused`, (await cursorUntil(page, 'focused')) === 'focused', await cursorOf(page));
  check(`${label}: no reload across those profiles`, (await page.evaluate(() => window.__noReload)) === 'kept');
  await page.screenshot({ path: '/src/screenshots/verify/host-input.png' });
  await ctx.close();
}

// At phone size with touch (the sidebar starts closed): hostInput from the first
// frame — the terminal's input is never focused, inputTarget is 'terminal' in hello,
// and keys go through.
async function phoneRun(browser, errors) {
  const label = 'phone, hostInput';
  // A fresh strip, as a new tmux server has: the recents checks below start from none.
  for (const o of [stateOption({ hosted: true }), '@ttg_state']) try { tmux('set', '-gu', o); } catch (e) { /* never set */ }
  const { ctx, page } = await newPage(browser, { handler: true, profile: { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], hostInput: true } }, errors,
    { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const h = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
  let f = await focusInfo(page);
  check(`${label}: hello says inputTarget 'terminal'`, h?.state?.inputTarget === 'terminal' && h?.state?.sidebarOpen === false, JSON.stringify(h?.state));
  check(`${label}: the terminal's input was never focused`, f.xtermFocus === 0 && !f.xterm, JSON.stringify(f));
  check(`${label}: …and asks for no keyboard; no bottom bar`, f.inputmode === 'none' && !f.bar, JSON.stringify(f));
  check(`${label}: the cursor is drawn focused (the block, blinking as configured) from the first frame`, (await cursorUntil(page, 'focused')) === 'focused',
    `${await cursorOf(page)}, cursorBlink ${await page.evaluate(() => window.splitManager.focusedView.terminal.options.cursorBlink)}`);
  // With blinking configured, the focused cursor blinks (xterm's blink class, run by
  // the row container's focus class), still without DOM focus.
  const blinkWas = await page.evaluate(() => { const t = window.splitManager.focusedView.terminal; const was = t.options.cursorBlink; t.options.cursorBlink = true; return was; });
  check(`${label}: with cursorBlink on, the focused cursor blinks`, (await cursorUntil(page, 'focused')) === 'focused'
    && (await page.evaluate(() => !!window.splitManager.focusedView.terminal.element.querySelector('.xterm-rows.xterm-focus .xterm-cursor-blink'))), await cursorOf(page));
  await page.evaluate((v) => { window.splitManager.focusedView.terminal.options.cursorBlink = v; }, blinkWas);
  let ok = (await key(page, { key: 's', ctrl: true, alt: true })) === true;
  let s = await stateUntil(page, (x) => x.inputTarget === 'field');
  check(`${label}: with the find field holding the keyboard ('field') the cursor is an outline`,
    ok && s?.inputTarget === 'field' && (await cursorUntil(page, 'outline')) === 'outline', JSON.stringify({ s, c: await cursorOf(page) }));
  await page.keyboard.press('Escape');
  s = await stateUntil(page, (x) => x.inputTarget === 'terminal');
  check(`${label}: back to 'terminal': the cursor is drawn focused again`, s?.inputTarget === 'terminal' && (await cursorUntil(page, 'focused')) === 'focused', JSON.stringify({ s, c: await cursorOf(page) }));
  await program('app');
  for (const [name, arg, want] of [['ArrowUp', { key: 'ArrowUp' }, `${E}OA`], ['Esc', { key: 'Escape' }, E], ['Ctrl-C', { key: 'c', ctrl: true }, '\x03'],
    ['Alt-B', { key: 'b', alt: true }, `${E}b`], ['F5', { key: 'F5' }, `${E}[15~`], ['Shift-Tab', { key: 'Tab', shift: true }, `${E}[Z`]]) {
    const b = await bytesOf(() => key(page, arg));
    check(`${label}: ${name} arrives as ${show(want)}`, same(b, want), show(b));
  }
  const b = await bytesOf(() => cmd(page, 'text', 'ls -la'));
  check(`${label}: text arrives`, same(b, 'ls -la'), show(b));
  f = await focusInfo(page);
  check(`${label}: after keys and text the terminal's input was still never focused`, f.xtermFocus === 0, JSON.stringify(f));
  // The recents strip. In a browser, loading the page attaches to a window, which is
  // not a visit (split-manager.js _applyRestoreTarget). Under a native host it IS
  // (restore-view.js bootIsVisit — the app re-opens the page on every connect, and a
  // strip that started empty read as a one-entry bar), with or without hostInput (the
  // no-hostInput half is in asBeforeRun): a fresh strip starts with the window on
  // screen, and a tap on the terminal keeps it at that one tab.
  let strip = await stripOf(page);
  for (let i = 0; i < 30 && !strip.tabs.length; i++) { await sleep(100); strip = await stripOf(page); }
  check(`${label}: on a fresh server the strip starts with the window on screen (hosted, the attach is a visit)`,
    strip.tabs.length === 1 && !!strip.name && strip.tabs[0].includes(strip.name), JSON.stringify(strip));
  const box = await page.evaluate(() => { const r = window.splitManager.focusedView.terminal.element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 3 }; });
  await page.touchscreen.tap(box.x, box.y);
  for (let i = 0; i < 30; i++) { strip = await stripOf(page); if (strip.tabs.length) break; await sleep(100); }
  check(`${label}: a tap on the terminal is a visit: the strip shows the window's tab`, strip.tabs.length === 1 && !!strip.name && strip.tabs[0].includes(strip.name), JSON.stringify(strip));
  await page.evaluate(() => document.activeElement?.blur());   // the tap focused xterm's input; give it back
  check(`${label}: …and the cursor is still drawn focused after the tap`, (await cursorUntil(page, 'focused')) === 'focused', await cursorOf(page));
  await ctx.close();
}

// The page as before: with a handler but no hostInput, and with no host at all.
async function asBeforeRun(browser, label, arg, errors) {
  for (const o of [stateOption({ hosted: true }), stateOption(), '@ttg_state']) try { tmux('set', '-gu', o); } catch (e) { /* never set */ }
  const { ctx, page } = await newPage(browser, arg, errors);
  const f = await focusInfo(page);
  check(`${label}: the terminal takes the keyboard on load`, f.focusedXterm && f.xtermFocus > 0, JSON.stringify(f));
  check(`${label}: its cursor is drawn focused (DOM focus), as before`, (await cursorUntil(page, 'focused')) === 'focused', await cursorOf(page));
  let strip = await stripOf(page);
  if (arg.handler) {
    for (let i = 0; i < 30 && !strip.tabs.length; i++) { await sleep(100); strip = await stripOf(page); }
    check(`${label}: on a fresh server the strip starts with the window on screen (hosted, the attach is a visit)`,
      strip.tabs.length === 1 && !!strip.name && strip.tabs[0].includes(strip.name), JSON.stringify(strip));
  } else {
    check(`${label}: on a fresh server the strip starts empty (in a browser an attach is not a visit)`, strip.tabs.length === 0, JSON.stringify(strip));
  }
  check(`${label}: its input has no inputmode`, f.inputmode === null, JSON.stringify(f));
  check(`${label}: the picked bottom bar shows`, f.bar, JSON.stringify(f));
  check(`${label}: the keyboard follower scrolls`, (await follow(page)) > 0);
  if (arg.handler) {
    const h = (await msgs(page)).find((x) => x.m.type === 'hello')?.m;
    check(`${label}: the profile echoes hostInput: false`, h?.profile?.hostInput === false, JSON.stringify(h?.profile));
    const st = await page.evaluate(() => window.tmuxToGoHost.getState());
    check(`${label}: inputTarget with the terminal focused is 'terminal'`, st?.inputTarget === 'terminal', JSON.stringify(st));
  } else {
    check(`${label}: no window.tmuxToGoHost`, await page.evaluate(() => !('tmuxToGoHost' in window)));
  }
  await ctx.close();
}

(async () => {
  fs.mkdirSync('/src/screenshots/verify', { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}: the key command is stubbed out`);
  await hostedRun(browser, errors);
  await phoneRun(browser, errors);
  await asBeforeRun(browser, 'handler, no hostInput', { handler: true, profile: { toolbar: 'full' } }, errors);
  await asBeforeRun(browser, 'no host', { handler: false }, errors);
  try { tmux('kill-window', '-t', 'dev:keys'); } catch (e) { /* gone */ }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
