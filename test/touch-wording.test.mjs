// Worklist item 344: Settings > Terminal and the toolbar menu speak in touch words on a touch screen
// (a coarse pointer, or a page hosted by the iPhone app) and in mouse words elsewhere, from one source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { terminalGroup } from '../resources/js/settings/terminal.js';
import { wording, inputKind, foldMouse, mouseHelpFor, scrollHelpFor } from '../resources/js/touch-wording.js';

const store = { section: () => ({}), patchSection: () => true };
const input = (coarse, host) => {
  globalThis.matchMedia = (q) => ({ matches: coarse && /coarse/.test(q) });
  if (host) globalThis.tmuxToGoHost = {}; else delete globalThis.tmuxToGoHost;
};
const snap = () => {
  const s = createSettings({ groups: [terminalGroup] });
  s.attach?.({ stateStore: store });
  const e = (id) => s.snapshot().entries.find((x) => x.id === id);
  return { mouse: e('terminal.mouseMode'), scroll: e('terminal.scrollMode') };
};
const TOUCHY = /click|wheel|mouse|button|drag selects|\bcopymode on scroll/i;

test('the wording is chosen by the input: coarse pointer or a host is touch, else mouse', () => {
  input(false, false); assert.equal(inputKind(), 'mouse');
  input(true, false); assert.equal(inputKind(), 'touch');
  input(false, true); assert.equal(inputKind(), 'touch');
  input(false, false);
});

test('desktop keeps the mouse wording and the ids and values are unchanged', () => {
  input(false, false);
  const { mouse, scroll } = snap();
  assert.equal(mouse.label, 'Click and drag goes to');
  assert.equal(scroll.label, 'Scroll wheel goes to');
  assert.deepEqual(mouse.options.map((o) => o.value), ['app', 'buffer', 'adaptive-mode', 'adaptive-probe']);
  assert.deepEqual(scroll.options.map((o) => o.value), ['app', 'buffer', 'adaptive-mode', 'adaptive-probe']);
  assert.equal(mouse.options[3].label, 'Auto+ (a drag selects)');
});

test('touch gets touch words in the labels, options and help (no click, wheel or mouse)', () => {
  for (const [coarse, host] of [[true, false], [false, true]]) {
    input(coarse, host);
    const { mouse, scroll } = snap();
    assert.equal(mouse.label, 'Tap goes to');
    assert.equal(scroll.label, 'Swipe goes to');
    assert.deepEqual(mouse.options.map((o) => o.value), ['app', 'buffer', 'adaptive-mode']);
    assert.deepEqual(scroll.options.map((o) => o.value), ['app', 'buffer', 'adaptive-mode', 'adaptive-probe']);
    for (const e of [mouse, scroll]) {
      for (const t of [e.label, e.help, ...e.options.map((o) => o.label)]) assert.doesNotMatch(t, TOUCHY, t);
    }
    assert.match(mouse.help, /^Tap goes to/);
    assert.match(scroll.help, /^Swipe /);
  }
  input(false, false);
});

test('the toolbar menu hints follow the same source and say nothing of click or wheel on touch', () => {
  const t = wording('touch');
  for (const h of [...Object.values(t.mouseHints), ...Object.values(t.scrollHints), t.mouseTitle, t.scrollTitle, t.scrollMenu]) assert.doesNotMatch(h, TOUCHY, h);
  const m = wording('mouse');
  assert.match(m.mouseHints.app, /click and drag/);
  const src = readFileSync(new URL('../resources/js/components/toolbar.js', import.meta.url), 'utf8');
  assert.ok(src.includes('wording().mouseHints') && src.includes('wording().scrollHints'));
  assert.ok(!src.includes("'click+drag:'"), 'no second copy of the mouse titles in the toolbar');
});

// ---- item 352: the help is the SELECTED value's, and auto+ is not a separate tap choice on touch ----
const VALUES = ['app', 'buffer', 'adaptive-mode', 'adaptive-probe'];
const PUNCT = /[;:\u2014\u2013\-()\/]/;
const withValue = (mouseMode, scrollMode) => {
  const sec = { mouseMode, scrollMode };
  const s = createSettings({ groups: [terminalGroup] });
  s.attach?.({ stateStore: { section: () => sec, patchSection: (_n, p) => { Object.assign(sec, p); return true; } } });
  const e = (id) => s.snapshot().entries.find((x) => x.id === id);
  return { s, sec, mouse: () => e('terminal.mouseMode'), scroll: () => e('terminal.scrollMode') };
};

test('touch: every value has its own help, one or two plain sentences, no listed punctuation', () => {
  for (const [coarse, host] of [[true, false], [false, true]]) {
    input(coarse, host);
    const seen = new Set();
    for (const v of ['app', 'buffer', 'adaptive-mode']) {
      const h = withValue(v, 'app').mouse().help;
      assert.doesNotMatch(h, PUNCT, h); assert.doesNotMatch(h, TOUCHY, h);
      assert.ok((h.match(/\./g) || []).length <= 3, h);
      seen.add(h);
    }
    assert.equal(seen.size, 3, 'three different tap helps');
    const sc = new Set();
    for (const v of VALUES) {
      const h = withValue('app', v).scroll().help;
      assert.doesNotMatch(h, PUNCT, h); assert.doesNotMatch(h, TOUCHY, h);
      sc.add(h);
    }
    assert.equal(sc.size, 4, 'four different swipe helps');
    assert.match(withValue('app', 'buffer').scroll().help, /tmux history/);
    assert.match(withValue('app', 'adaptive-probe').scroll().help, /tries the program first/);
    assert.match(withValue('buffer', 'app').mouse().help, /never gets your tap/);
  }
  input(false, false);
});

test('desktop: every value has its own mouse-word help', () => {
  input(false, false);
  const m = new Set(VALUES.map((v) => withValue(v, 'app').mouse().help));
  const w = new Set(VALUES.map((v) => withValue('app', v).scroll().help));
  assert.equal(m.size, 4); assert.equal(w.size, 4);
  assert.match(withValue('app', 'app').mouse().help, /click and drag/);
  assert.match(withValue('adaptive-probe', 'app').mouse().help, /click and drag selects/);
  assert.match(withValue('app', 'app').scroll().help, /wheel/);
});

test('the help changes when the value changes (read at each snapshot)', () => {
  for (const [coarse, host] of [[false, false], [true, false]]) {
    input(coarse, host);
    const t = withValue('app', 'app');
    const a = [t.mouse().help, t.scroll().help];
    t.s.set('terminal.mouseMode', 'buffer'); t.s.set('terminal.scrollMode', 'buffer');
    const b = [t.mouse().help, t.scroll().help];
    assert.notEqual(a[0], b[0]); assert.notEqual(a[1], b[1]);
    assert.equal(t.mouse().value, 'buffer');
  }
  input(false, false);
});

test('touch folds auto+ into Auto for a tap without rewriting the store; desktop keeps four', () => {
  input(true, false);
  const t = withValue('adaptive-probe', 'adaptive-probe');
  assert.equal(t.mouse().value, 'adaptive-mode');
  assert.equal(t.mouse().help, withValue('adaptive-mode', 'app').mouse().help);
  assert.equal(foldMouse('adaptive-probe'), 'adaptive-mode');
  assert.equal(t.scroll().value, 'adaptive-probe', 'swipe keeps all four');
  // choosing the Auto already shown writes nothing: the shared value stays auto+ for the desktop
  t.s.set('terminal.mouseMode', 'adaptive-mode');
  assert.equal(t.sec.mouseMode, 'adaptive-probe');
  // choosing another value writes it
  t.s.set('terminal.mouseMode', 'app');
  assert.equal(t.sec.mouseMode, 'app');
  assert.equal(mouseHelpFor('adaptive-probe', 'touch'), mouseHelpFor('adaptive-mode', 'touch'));
  assert.notEqual(scrollHelpFor('adaptive-probe', 'touch'), scrollHelpFor('adaptive-mode', 'touch'));
  input(false, false);
  assert.equal(withValue('adaptive-probe', 'app').mouse().value, 'adaptive-probe');
  assert.equal(withValue('app', 'app').mouse().options.length, 4);
});
