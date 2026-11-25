// The terminal's settings group (resources/js/settings/terminal.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { historyEntries, tmuxWatcher } from '../resources/js/settings/tmux.js';
import { terminalGroup, SCROLL_MODES, FONT_OTHER, installedFaces } from '../resources/js/settings/terminal.js';
import { MOUSE_MODES } from '../resources/js/mouse-mode.js';
import { FONT_SIZE_KEY, FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_DEFAULT, saveFontSize } from '../resources/js/font-size.js';
import { DARK_THEMES, LIGHT_THEMES, APPEARANCES, APPEARANCE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY, saveTheme, saveAppearance, saveWeight, saveSpacing, SPACING_MAX, SPACING_STEP } from '../resources/js/term-theme.js';
import { FONT_FAMILY_KEY, saveFontFamily } from '../resources/js/font-family.js';

function fakeStore(init = {}) {
  const state = JSON.parse(JSON.stringify(init));
  const writes = [];
  return {
    state, writes,
    section(name) { return state[name] && typeof state[name] === 'object' ? state[name] : {}; },
    patchSection(name, partial) { writes.push({ [name]: partial }); state[name] = { ...this.section(name), ...partial }; return true; },
  };
}
function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
// The SplitManager's setters (they write local storage, as the real ones do) and the
// toolbar's mode setters (they write the shared renderer section through the view).
function fakeManager(store, storage, probe = {}) {
  const calls = [];
  const tb = {
    fontProbe: probe, probes: 0,
    _probeFonts() { this.probes += 1; },
    setMouseMode(m) { calls.push(['mouse', m]); store.patchSection('renderer', { mouseMode: m }); },
    setScrollMode(m) { calls.push(['scroll', m]); store.patchSection('renderer', { scrollMode: m }); },
  };
  return {
    calls, toolbar: tb,
    setFontSize(px) { calls.push(['size', px]); saveFontSize(px, storage); },
    setTermTheme(t) { calls.push(['theme', t]); saveTheme(t, storage); },
    setAppearance(a) { calls.push(['appearance', a]); saveAppearance(a, storage); },
    setFontWeight(w) { calls.push(['weight', w]); saveWeight(w, storage); },
    setLetterSpacing(n) { calls.push(['spacing', n]); saveSpacing(n, storage); },
    setFontFamily(c) { calls.push(['font', c]); saveFontFamily(c, storage); },
  };
}
const PROBE = { 'JetBrains Mono': { installed: true, mono: true }, 'Fira Code': { installed: false, mono: true }, Hack: { installed: true, mono: false } };
const make = ({ store = {}, storage = {}, probe = PROBE, win = {} } = {}) => {
  const stateStore = fakeStore(store);
  const st = fakeStorage(storage);
  const manager = fakeManager(stateStore, st, probe);
  const group = { ...terminalGroup, entries: () => terminalGroup.entries({ storage: st, win }) };
  return { stateStore, st, manager, s: createSettings({ groups: [group], deps: { stateStore, manager } }) };
};

test('the eleven entries, then the Scrollback section: ids, kinds, scopes, limits', () => {
  const { s } = make();
  const e = s.snapshot().entries;
  // Settings > Terminal > Scrollback: this window's form, the default for new windows, saving it.
  assert.deepEqual(e.slice(11).map((x) => [x.id, x.kind, x.scope, x.section]), [
    ['terminal.scrollbackWindow', 'action', 'tmux', 'Scrollback'],
    ['terminal.historyLimit', 'range', 'tmux', 'Scrollback'],
    ['terminal.persistHistory', 'action', 'tmux', 'Scrollback'],
  ]);
  assert.equal(e.slice(0, 11).some((x) => 'section' in x), false, 'the rest of the group has no heading');
  assert.equal(e[11].opensForm, true, 'a host closes its settings to let the form show');
  e.length = 11;
  assert.deepEqual(e.map((x) => [x.id, x.kind, x.scope]), [
    ['terminal.mouseMode', 'choice', 'shared'], ['terminal.scrollMode', 'choice', 'shared'], ['terminal.appearance', 'choice', 'device'],
    ['terminal.darkTheme', 'choice', 'device'], ['terminal.lightTheme', 'choice', 'device'],
    ['terminal.fontSize', 'range', 'device'], ['terminal.fontWeight', 'choice', 'device'], ['terminal.letterSpacing', 'range', 'device'],
    ['terminal.fontFamily', 'choice', 'device'], ['terminal.fontCustom', 'text', 'device'], ['terminal.webgl', 'toggle', 'shared'],
  ]);
  assert.deepEqual(e[0].options.map((o) => o.value), MOUSE_MODES);
  assert.deepEqual(e[1].options.map((o) => o.value), SCROLL_MODES);
  assert.deepEqual(e[2].options.map((o) => o.value), APPEARANCES);
  assert.deepEqual(e[3].options.map((o) => o.value), DARK_THEMES, 'the dark group only');
  assert.deepEqual(e[4].options.map((o) => o.value), LIGHT_THEMES, 'the light group only');
  assert.deepEqual([e[5].min, e[5].max, e[5].step], [FONT_SIZE_MIN, FONT_SIZE_MAX, 1]);
  assert.deepEqual([e[7].min, e[7].max, e[7].step], [0, SPACING_MAX, SPACING_STEP]);
  assert.match(e[10].help, /reload/);
});

test("the scroll modes are terminal-unit.js's list", () => {
  const src = readFileSync(new URL('../resources/js/terminal-unit.js', import.meta.url), 'utf8');
  const m = src.match(/export const SCROLL_MODES = (\[[^\]]*\])/);
  assert.deepEqual(JSON.parse(m[1].replace(/'/g, '"')), SCROLL_MODES);
});

test('defaults as the page reads them', () => {
  const { s } = make();
  assert.deepEqual(s.snapshot().entries.map((x) => x.value),
    ['adaptive-probe', 'adaptive-probe', 'system', 'soft', 'cream', FONT_SIZE_DEFAULT, 'regular', 0, '', '', false, null, null, null]);
  assert.equal(make({ win: { webtmux_webgl: true } }).s.get('terminal.webgl'), true, "the server's --enable-webgl seeds it");
  assert.equal(make({ store: { renderer: { webgl: false } }, win: { webtmux_webgl: true } }).s.get('terminal.webgl'), false, 'a stored choice wins');
});

test('mouse and scroll go through the toolbar\'s setters (the focused view writes the shared section)', () => {
  const { s, manager, stateStore } = make();
  assert.equal(s.set('terminal.mouseMode', 'buffer'), true);
  assert.equal(s.set('terminal.scrollMode', 'app'), true);
  assert.deepEqual(manager.calls, [['mouse', 'buffer'], ['scroll', 'app']]);
  assert.deepEqual(stateStore.section('renderer'), { mouseMode: 'buffer', scrollMode: 'app' });
  assert.equal(s.set('terminal.mouseMode', 'buffer'), true);
  assert.equal(manager.calls.length, 2, 'the same mode calls nothing');
});

test('the look goes through the manager\'s setters into this browser\'s storage, never the shared store', () => {
  const { s, manager, st, stateStore } = make();
  assert.equal(s.set('terminal.appearance', 'light'), true);
  assert.equal(s.set('terminal.lightTheme', 'light'), true);
  assert.equal(s.set('terminal.darkTheme', 'classic'), true);
  assert.equal(s.set('terminal.fontSize', 18), true);
  assert.equal(s.set('terminal.fontWeight', 'light'), true);
  assert.equal(s.set('terminal.letterSpacing', 1.5), true);
  assert.deepEqual(manager.calls, [['appearance', 'light'], ['theme', 'light'], ['theme', 'classic'], ['size', 18], ['weight', 'light'], ['spacing', 1.5]]);
  assert.equal(st.m.get(APPEARANCE_KEY), 'light');
  assert.equal(st.m.get(LIGHT_THEME_KEY), 'light');
  assert.equal(st.m.get(DARK_THEME_KEY), 'classic');
  assert.equal(st.m.get(FONT_SIZE_KEY), '18');
  assert.equal(stateStore.writes.length, 0);
});

test('limits: sizes outside 8–32 or off the step are refused, as are unknown themes', () => {
  const { s, manager } = make();
  for (const [id, v] of [['terminal.fontSize', 7], ['terminal.fontSize', 33], ['terminal.fontSize', 14.5], ['terminal.letterSpacing', 0.3],
    ['terminal.letterSpacing', 3], ['terminal.appearance', 'auto'], ['terminal.darkTheme', 'cream'], ['terminal.lightTheme', 'soft'], ['terminal.darkTheme', 'neon'], ['terminal.fontWeight', 'bold'], ['terminal.mouseMode', 'auto'], ['terminal.webgl', 'on']]) {
    assert.equal(s.set(id, v), false, `${id} = ${v}`);
  }
  assert.equal(manager.calls.length, 0);
});

test('the font list is the probe\'s installed monospaced faces; reading it starts the probe', () => {
  const { s, manager } = make();
  assert.deepEqual(installedFaces(PROBE), ['JetBrains Mono']);
  assert.deepEqual(s.entry('terminal.fontFamily').options.map((o) => o.value), ['', 'system', 'JetBrains Mono']);
  assert.ok(manager.toolbar.probes > 0);
  assert.equal(s.set('terminal.fontFamily', 'JetBrains Mono'), true);
  assert.deepEqual(manager.calls, [['font', 'JetBrains Mono']]);
  assert.equal(s.set('terminal.fontFamily', 'Fira Code'), false, 'not installed here: not offered');
  assert.equal(s.set('terminal.fontFamily', 'system'), true);
  assert.equal(s.get('terminal.fontCustom'), '', 'no custom name while a listed face is in use');
});

test('a custom face: named in fontCustom, shown as Other; Other alone keeps it', () => {
  const { s, st } = make();
  assert.equal(s.entry('terminal.fontFamily').options.some((o) => o.value === FONT_OTHER), false, 'Other only while one is in use');
  assert.equal(s.set('terminal.fontFamily', FONT_OTHER), false, 'Other is chosen by naming a face');
  assert.equal(s.set('terminal.fontCustom', '  Comic Mono  '), true);
  assert.equal(st.m.get(FONT_FAMILY_KEY), 'Comic Mono');
  assert.equal(s.get('terminal.fontFamily'), FONT_OTHER);
  assert.equal(s.get('terminal.fontCustom'), 'Comic Mono');
  assert.deepEqual(s.entry('terminal.fontFamily').options.at(-1), { value: FONT_OTHER, label: 'Other: Comic Mono' });
  assert.equal(s.set('terminal.fontFamily', FONT_OTHER), true, 'keeping it is allowed');
  assert.equal(s.set('terminal.fontCustom', ''), true, 'empty: the default');
  assert.equal(s.get('terminal.fontFamily'), '');
  assert.equal(s.set('terminal.fontCustom', 'x'.repeat(81)), false);
});

test('WebGL: stored in the shared renderer section (read when a terminal starts)', () => {
  const { s, stateStore } = make();
  assert.equal(s.set('terminal.webgl', true), true);
  assert.deepEqual(stateStore.writes, [{ renderer: { webgl: true } }]);
  assert.equal(s.get('terminal.webgl'), true);
});

test("the menu's controls write only through the registry (one code path); the setters notify", () => {
  const src = readFileSync(new URL('../resources/js/components/toolbar.js', import.meta.url), 'utf8');
  for (const id of ['terminal.mouseMode', 'terminal.scrollMode', 'terminal.appearance', 'terminal.darkTheme', 'terminal.lightTheme', 'terminal.fontSize', 'terminal.fontWeight',
    'terminal.letterSpacing', 'terminal.fontFamily', 'terminal.fontCustom']) assert.ok(src.includes(`settings.set('${id}'`), id);
  for (const direct of ['manager?.setTermTheme', 'manager?.setAppearance', 'manager?.setFontWeight', 'manager?.setLetterSpacing', 'manager?.stepFontSize', 'manager?.setFontFamily']) {
    assert.equal(src.includes(direct), false, `no menu row calls ${direct} itself`);
  }
  const sm = readFileSync(new URL('../resources/js/split-manager.js', import.meta.url), 'utf8');
  assert.equal((sm.match(/settings\.notify\(\)/g) || []).length >= 3, true, 'setFontSize, setFontFamily and the look notify');
  assert.ok(sm.includes("settings.set('terminal.fontSize'"), 'the size chords go through the registry');
});

test('the scrollback row opens the form (one at a time, again closes it) and says how full the window is', () => {
  const { s, manager } = make();
  const tb = manager.toolbar;
  const log = [];
  tb.historyOpen = false;
  tb.closeToolForms = (except) => log.push(`close-others ${except}`);
  tb._toggleHistoryMenu = () => { tb.historyOpen = !tb.historyOpen; log.push(`history ${tb.historyOpen}`); };
  assert.match(s.entry('terminal.scrollbackWindow').help, /How full this window/, 'before the report: what it is for');
  assert.equal(s.entry('terminal.scrollbackWindow').on, false);
  assert.equal(s.run('terminal.scrollbackWindow'), true);
  assert.deepEqual(log, ['close-others history', 'history true']);
  assert.equal(s.entry('terminal.scrollbackWindow').on, true);
  tb.historyInfo = { panes: [{ size: 1500, limit: 2000, bytes: 1 }] };
  assert.match(s.entry('terminal.scrollbackWindow').help, /Holds 1,500 of 2,000 lines/);
  assert.equal(s.run('terminal.scrollbackWindow'), true);
  assert.equal(tb.historyOpen, false, 'again closes it');
});

test('the scrollback button is gone from the tools; the form is reached from the Terminal settings', () => {
  const src = readFileSync(new URL('../resources/js/components/toolbar.js', import.meta.url), 'utf8');
  assert.equal(src.includes("'tools.history'"), false);
  assert.equal(src.includes('aria-label="Scrollback buffer"'), false);
  assert.ok(src.includes("settings.run('terminal.scrollbackWindow')"), 'the mouse & text menu has the row');
  assert.ok(src.includes("this._hostsGroup('terminal') ? '' : html`<div class=\"save-sep\">"), "a host that draws Terminal draws the new-windows rows");
});
