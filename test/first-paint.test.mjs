// The first-paint block at the top of index.html (the loading screen): its theme table
// is a copy of term-theme.js THEMES' background/foreground, kept honest here, and the
// inline script is run under node with a stub document. Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { THEMES, THEME_DEFAULT, THEME_KEY, DARK_THEMES, LIGHT_THEMES } from '../resources/js/term-theme.js';

const html = readFileSync(new URL('../resources/index.html', import.meta.url), 'utf8');

// The inline script that holds the FIRST-PAINT-THEMES table.
function inlineScript() {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const s = scripts.find((x) => x.includes('FIRST-PAINT-THEMES'));
  assert.ok(s, 'index.html has the first-paint script');
  return s;
}

function expectedTable() {
  return Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, [t.xterm.background, t.xterm.foreground]]));
}

test('the inline theme table is term-theme.js THEMES (background, foreground) exactly', () => {
  const m = inlineScript().match(/var THEMES = (\{.*\});/);
  assert.ok(m, 'the table is one line: var THEMES = {...};');
  const want = expectedTable();
  assert.deepEqual(JSON.parse(m[1]), want,
    'index.html first-paint table is out of date with term-theme.js; replace its line with:\n' +
    `      var THEMES = ${JSON.stringify(want)};`);
});

test('the inline theme groups are term-theme.js DARK_THEMES and LIGHT_THEMES', () => {
  const s = inlineScript();
  const list = (a) => '[' + a.map((n) => `'${n}'`).join(', ') + ']';
  assert.ok(s.includes(`var DARK_THEMES = ${list(DARK_THEMES)};`), 'replace the line with: var DARK_THEMES = ' + list(DARK_THEMES) + ';');
  assert.ok(s.includes(`var LIGHT_THEMES = ${list(LIGHT_THEMES)};`), 'replace the line with: var LIGHT_THEMES = ' + list(LIGHT_THEMES) + ';');
});

test('the inline storage key and default are term-theme.js THEME_KEY and THEME_DEFAULT', () => {
  const s = inlineScript();
  assert.match(s, new RegExp(`var THEME_KEY = '${THEME_KEY}';`));
  assert.match(s, new RegExp(`var THEME_DEFAULT = '${THEME_DEFAULT}';`));
});

test('the first-paint block comes before anything that loads from the network', () => {
  const block = html.indexOf('FIRST-PAINT-THEMES');
  for (const tag of ['<script src=', '<script defer', '<link rel="stylesheet"', 'rel="stylesheet"', '<script type="importmap"', '<script type="module"']) {
    const i = html.indexOf(tag);
    if (i >= 0) assert.ok(block < i, `${tag} comes after the first-paint block`);
  }
  // …and nothing in <head> holds up the paint: no parser-blocking external script and
  // no stylesheet that is not media-swapped.
  const head = html.slice(0, html.indexOf('</head>'));
  for (const m of head.matchAll(/<script\b[^>]*\bsrc=[^>]*>/g)) assert.match(m[0], /\b(defer|async|type="module")\b/, m[0]);
  for (const m of head.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)) assert.match(m[0], /media="print"/, m[0]);
  // The loader is the first thing in <body>, and its kick-off right after it.
  const body = html.slice(html.indexOf('<body'));
  assert.ok(body.indexOf('id="ttg-loader"') < body.indexOf('id="app"'));
  assert.ok(body.indexOf('__ttgLoader.shown()') < body.indexOf('id="app"'));
});

test('no backtick or regex literal in the inline script (html/template parses it)', () => {
  const s = inlineScript();
  assert.ok(!s.includes('`'));
});

// A stub page: documentElement.style, a #ttg-loader with its three lines, storage,
// performance, timers that only run when asked, and a host handler that records.
function page({ stored, local = {}, systemDark = true, hostAppearance, storageThrows = false, host = false, at = 300 } = {}) {
  const props = {};
  const classes = new Set();
  const nodes = { 'ttg-loader-main': { textContent: '' }, 'ttg-loader-phase': { textContent: '' }, 'ttg-loader-error': { textContent: '' } };
  let removed = false;
  const loader = {
    querySelector: (sel) => nodes[sel.slice(1)] || null,
    classList: { add: (c) => classes.add(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    get parentNode() { return removed ? null : { removeChild: () => { removed = true; } }; },
  };
  const timers = [];
  const listeners = {};
  const posted = [];
  const clock = { t: at };
  const win = {
    localStorage: {
      getItem: (k) => { if (storageThrows) throw new Error('denied'); if (k in local) return local[k]; return k === THEME_KEY ? (stored ?? null) : null; },
    },
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    requestAnimationFrame: (f) => timers.push({ f, at: clock.t }),
    matchMedia: () => ({ matches: systemDark }),
    ...(hostAppearance ? { __tmuxToGoHostInit: { v: 1, profile: { appearance: hostAppearance } } } : {}),
    ...(host ? { webkit: { messageHandlers: { tmuxToGoHost: { postMessage: (m) => posted.push(m) } } } } : {}),
  };
  const ctx = {
    window: win,
    document: {
      documentElement: { style: { setProperty: (k, v) => { props[k] = v; } } },
      getElementById: (id) => (id === 'ttg-loader' && !removed ? loader : null),
    },
    performance: { now: () => clock.t },
    setTimeout: (f, ms) => { timers.push({ f, at: clock.t + (ms || 0) }); return timers.length; },
    clearTimeout: () => {},
    matchMedia: win.matchMedia,
  };
  win.performance = ctx.performance;
  vm.runInNewContext(inlineScript(), ctx);
  const advance = (to) => {
    clock.t = to;
    for (let ran = true; ran;) {
      ran = false;
      timers.sort((a, b) => a.at - b.at);
      const i = timers.findIndex((x) => x.at <= to);
      if (i >= 0) { const [x] = timers.splice(i, 1); x.f(); ran = true; }
    }
  };
  return { win, props, nodes, classes, posted, listeners, advance, removed: () => removed };
}

test('a stored theme paints the loader and the terminal variables in its colours', () => {
  const p = page({ local: { 'tmuxtogo-theme-light': 'linen', 'tmuxtogo-appearance': 'light' } });
  assert.equal(p.props['--ttg-loader-bg'], THEMES.linen.xterm.background);
  assert.equal(p.props['--ttg-loader-fg'], THEMES.linen.xterm.foreground);
  assert.equal(p.props['--term-bg'], THEMES.linen.xterm.background);
  assert.equal(p.props['--term-fg'], THEMES.linen.xterm.foreground);
  assert.equal(p.win.__ttgLoader.theme, 'linen');
});

test('appearance picks the group: system follows the OS, a host overrides, legacy values migrate', () => {
  const bg = (n) => THEMES[n].xterm.background;
  assert.equal(page({ systemDark: false }).props['--term-bg'], bg('cream'), 'follow OS, light OS: light default');
  assert.equal(page({ systemDark: true }).props['--term-bg'], bg('soft'));
  assert.equal(page({ systemDark: false, local: { 'tmuxtogo-appearance': 'dark' } }).props['--term-bg'], bg('soft'));
  assert.equal(page({ systemDark: true, local: { 'tmuxtogo-appearance': 'light', 'tmuxtogo-theme-light': 'parchment' } }).props['--term-bg'], bg('parchment'));
  assert.equal(page({ systemDark: true, hostAppearance: 'light' }).props['--term-bg'], bg('cream'), 'the host wins over the OS');
  assert.equal(page({ systemDark: false, hostAppearance: 'dark', local: { 'tmuxtogo-theme-dark': 'classic' } }).props['--term-bg'], bg('classic'));
  assert.equal(page({ systemDark: true, local: { 'tmuxtogo-theme-dark': 'powershell' } }).props['--term-bg'], bg('powershell'));
  assert.equal(page({ systemDark: false, stored: 'linen' }).win.__ttgLoader.theme, 'linen', 'legacy light theme');
  assert.equal(page({ systemDark: true, stored: 'linen' }).win.__ttgLoader.theme, 'soft', 'legacy light theme, dark OS');
});

test('nothing stored, an unknown name, or storage that throws: the default theme', () => {
  const def = THEMES[THEME_DEFAULT].xterm.background;
  for (const opts of [{}, { stored: 'nope' }, { stored: 'constructor' }, { storageThrows: true }]) {
    const p = page(opts);
    assert.equal(p.props['--ttg-loader-bg'], def, JSON.stringify(opts));
    assert.equal(p.win.__ttgLoader.theme, THEME_DEFAULT);
  }
});

test('the clock ticks once a second from navigation start; the phase shows after 2 s', () => {
  const p = page({ at: 300 });
  p.win.__ttgLoader.shown();
  p.advance(300);
  assert.equal(p.nodes['ttg-loader-main'].textContent, 'Loading…');
  assert.equal(p.nodes['ttg-loader-phase'].textContent, '');
  p.advance(1200);
  assert.equal(p.nodes['ttg-loader-main'].textContent, 'Loading… 1 s');
  p.advance(2100);
  assert.equal(p.nodes['ttg-loader-main'].textContent, 'Loading… 2 s');
  assert.equal(p.nodes['ttg-loader-phase'].textContent, 'Loading the page code…');
  p.win.__ttgLoader.setPhase('connecting');
  assert.equal(p.nodes['ttg-loader-phase'].textContent, 'Connecting to the server…');
  p.win.__ttgLoader.setPhase('tmux');
  p.advance(3100);
  assert.equal(p.nodes['ttg-loader-main'].textContent, 'Loading… 3 s');
  assert.equal(p.nodes['ttg-loader-phase'].textContent, 'Waiting for tmux…');
});

test('finish fades the loader out and removes it; later calls change nothing', () => {
  const p = page();
  p.win.__ttgLoader.shown();
  p.win.__ttgLoader.finish();
  assert.ok(p.classes.has('ttg-loader-out'));
  assert.equal(p.win.__ttgLoader.done, true);
  p.advance(1000);
  assert.ok(p.removed());
  p.win.__ttgLoader.fail('late');
  p.win.__ttgLoader.setPhase('tmux');
  assert.equal(p.win.__ttgLoader.phase, 'code');
});

test('a module that fails to load is named; a lost socket steps the loader aside', () => {
  const p = page();
  p.win.__ttgLoader.shown();
  for (const fn of p.listeners.error) fn({ target: { tagName: 'SCRIPT', type: 'module', getAttribute: () => './js/tmuxtogo.js' } });
  assert.match(p.nodes['ttg-loader-error'].textContent, /did not load \(\.\/js\/tmuxtogo\.js/);
  assert.ok(!p.classes.has('ttg-loader-aside'), 'nothing to show behind it: keeps covering');
  // A font or stylesheet that fails is not fatal.
  const q = page();
  for (const fn of q.listeners.error) fn({ target: { tagName: 'LINK', getAttribute: () => 'x.css' } });
  assert.equal(q.nodes['ttg-loader-error'].textContent, '');
  // The socket: aside, so the page's own connection state shows; reopening covers again.
  const r = page();
  r.win.__ttgLoader.fail('The server closed the connection. Retrying…', true);
  assert.ok(r.classes.has('ttg-loader-aside'));
  r.win.__ttgLoader.setPhase('tmux');
  assert.ok(!r.classes.has('ttg-loader-aside'));
  assert.equal(r.nodes['ttg-loader-error'].textContent, '');
});

test('tmux slow to draw: the loader steps aside after 8 s of waiting', () => {
  const p = page({ at: 1000 });
  p.win.__ttgLoader.shown();
  p.win.__ttgLoader.setPhase('tmux');
  p.advance(8900);
  assert.ok(!p.classes.has('ttg-loader-aside'));
  p.advance(9100);
  assert.ok(p.classes.has('ttg-loader-aside'));
});

test('a native host is told once the loader is on screen, with the colours; a browser posts nothing', () => {
  const p = page({ stored: 'classic', host: true, at: 120 });
  p.win.__ttgLoader.shown();
  assert.equal(p.posted.length, 0, 'not before the frame');
  p.advance(140);
  assert.deepEqual(JSON.parse(JSON.stringify(p.posted)), [{ type: 'loading', t: 140, theme: 'tmuxtogo', background: '#000000', foreground: '#eaeaea' }]);
  const b = page({});
  b.win.__ttgLoader.shown();
  b.advance(500);
  assert.equal(b.posted.length, 0);
});

test('ready carries the connect steps: each the first time, in order, ending at drawn', () => {
  const p = page({ host: true, at: 100 });
  const l = p.win.__ttgLoader;
  l.setPhase('connecting');
  p.advance(250); l.setPhase('tmux');
  p.advance(300); l.mark('first layout');
  p.advance(320); l.mark('landing held');
  p.advance(900); l.mark('first layout'); l.mark('landed'); l.mark('first output');
  p.advance(950); l.finish();
  l.mark('late');
  const ready = p.posted.find((m) => m.type === 'ready');
  assert.deepEqual(JSON.parse(JSON.stringify(ready.steps)), [
    ['socket opening', 100], ['socket open', 250], ['first layout', 300], ['landing held', 320],
    ['landed', 900], ['first output', 900], ['drawn', 950],
  ]);
});
