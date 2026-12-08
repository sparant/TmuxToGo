// Worklist item 344: Settings > Terminal and the toolbar menu speak in touch words on a touch screen
// (a coarse pointer, or a page hosted by the iPhone app) and in mouse words elsewhere, from one source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { terminalGroup } from '../resources/js/settings/terminal.js';
import { wording, inputKind } from '../resources/js/touch-wording.js';

const store = { section: () => ({}), patchSection: () => true };
const input = (coarse, host) => {
  globalThis.matchMedia = (q) => ({ matches: coarse && /coarse/.test(q) });
  if (host) globalThis.webtmuxHost = {}; else delete globalThis.webtmuxHost;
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
    assert.deepEqual(mouse.options.map((o) => o.value), ['app', 'buffer', 'adaptive-mode', 'adaptive-probe']);
    for (const e of [mouse, scroll]) {
      for (const t of [e.label, e.help, ...e.options.map((o) => o.label)]) assert.doesNotMatch(t, TOUCHY, t);
    }
    assert.match(mouse.help, /drag scrolls/);
    assert.match(scroll.help, /swiping/);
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
