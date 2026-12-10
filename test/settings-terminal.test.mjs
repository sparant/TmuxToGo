// The terminal's settings group (resources/js/settings/terminal.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { historyEntries, tmuxWatcher, NEW_WINDOWS } from '../resources/js/settings/tmux.js';
import { terminalGroup, SCROLL_MODES } from '../resources/js/settings/terminal.js';
import { appearanceGroup, FONT_OTHER, installedFaces } from '../resources/js/settings/appearance.js';
import { MOUSE_MODES } from '../resources/js/mouse-mode.js';
import { FONT_SIZE_KEY, FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_DEFAULT, saveFontSize } from '../resources/js/font-size.js';
import { DARK_THEMES, LIGHT_THEMES, APPEARANCES, APPEARANCE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY, saveTheme, saveAppearance, saveWeight, saveSpacing, SPACING_MAX, SPACING_STEP } from '../resources/js/term-theme.js';
import { FONT_FAMILY_KEY, saveFontFamily } from '../resources/js/font-family.js';
import { LEFT_OPTION_KEY } from '../resources/js/option-alt.js';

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
  const env = { storage: st, win };
  const groups = [{ ...appearanceGroup, entries: () => appearanceGroup.entries(env) }, { ...terminalGroup, entries: () => terminalGroup.entries(env) }];
  return { stateStore, st, manager, s: createSettings({ groups, deps: { stateStore, manager } }) };
};

test('the twelve entries, then the Scrollback section: ids, kinds, scopes, limits', () => {
  const { s } = make();
  const e = s.snapshot().entries;
  // Settings > Terminal > Scrollback: this window's form, the default for new windows, saving it.
  assert.deepEqual(e.slice(12).map((x) => [x.id, x.kind, x.scope, x.section]), [
    ['terminal.scrollbackLines', 'choice', 'tmux', 'Scrollback \u2014 this terminal'],
    ['terminal.scrollbackWindow', 'action', 'tmux', 'Scrollback \u2014 this terminal'],
    ['terminal.historyLimit', 'range', 'tmux', NEW_WINDOWS],
    ['terminal.persistHistory', 'action', 'tmux', NEW_WINDOWS],
  ]);
  assert.equal(e.slice(8, 12).some((x) => 'section' in x), false, 'the rest of the Terminal group has no heading');
  assert.equal(e[13].opensForm, true, 'a host closes its settings to let the form show');
  e.length = 12;
  assert.equal(e.some((x) => x.id === 'terminal.webgl' || /WebGL/.test(x.label)), false, 'WebGL moved to Diagnostics (item 342)');
  // Item 345: the look is the Appearance group (a Theme section and a Terminal section); ids unchanged.
  assert.deepEqual(e.map((x) => [x.group, x.id, x.kind, x.scope, x.section]), [
    ['appearance', 'terminal.appearance', 'choice', 'device', 'Theme'], ['appearance', 'terminal.darkTheme', 'choice', 'device', 'Theme'],
    ['appearance', 'terminal.lightTheme', 'choice', 'device', 'Theme'],
    ['appearance', 'terminal.text', 'toggle', 'device', 'Terminal'],
    ['appearance', 'terminal.fontSize', 'range', 'device', 'Terminal'], ['appearance', 'terminal.fontWeight', 'choice', 'device', 'Terminal'],
    ['appearance', 'terminal.letterSpacing', 'range', 'device', 'Terminal'], ['appearance', 'terminal.fontFamily', 'choice', 'device', 'Terminal'],
    ['terminal', 'terminal.mouseMode', 'choice', 'shared', undefined], ['terminal', 'terminal.scrollMode', 'choice', 'shared', undefined],
    ['terminal', 'terminal.applications', 'action', 'shared', undefined],
    ['terminal', 'terminal.proseMarks', 'toggle', 'device', undefined],
  ]);
  assert.deepEqual(e[0].options.map((o) => o.value), APPEARANCES);
  assert.deepEqual(e[1].options.map((o) => o.value), DARK_THEMES, 'the dark group only');
  assert.deepEqual(e[2].options.map((o) => o.value), LIGHT_THEMES, 'the light group only');
  assert.deepEqual([e[4].min, e[4].max, e[4].step], [FONT_SIZE_MIN, FONT_SIZE_MAX, 1]);
  assert.deepEqual([e[6].min, e[6].max, e[6].step], [0, SPACING_MAX, SPACING_STEP]);
  assert.deepEqual(e[8].options.map((o) => o.value), MOUSE_MODES);
  assert.deepEqual(e[9].options.map((o) => o.value), SCROLL_MODES);
  assert.equal(e[3].label, 'Prose text', 'the one prose switch (items 278, 302), the master, in Appearance > Terminal (item 353)');
  assert.match(e[3].help, /master switch/);
  assert.match(e[3].help, /Applications/);
  assert.match(e[3].help, /own choice wins/);
  assert.match(e[10].help, /Needs Prose text on/, 'Applications says it needs the master on');
  // Font name (the Font sub-control) sits in the Terminal section too, and none of these is in Terminal.
  const { s: s2 } = make({ storage: { [FONT_FAMILY_KEY]: 'Comic Mono' } });
  const fc = s2.snapshot().entries.find((x) => x.id === 'terminal.fontCustom');
  assert.deepEqual([fc.group, fc.section, fc.parent], ['appearance', 'Terminal', 'terminal.fontFamily']);
  const inTerminal = s.snapshot().entries.filter((x) => x.group === 'terminal').map((x) => x.id);
  assert.equal(inTerminal.some((id) => /font|Theme|appearance|letterSpacing/i.test(id)), false, 'the look is not in Terminal any more');
});

test("the scroll modes are terminal-unit.js's list", () => {
  const src = readFileSync(new URL('../resources/js/terminal-unit.js', import.meta.url), 'utf8');
  const m = src.match(/export const SCROLL_MODES = (\[[^\]]*\])/);
  assert.deepEqual(JSON.parse(m[1].replace(/'/g, '"')), SCROLL_MODES);
});

test('defaults as the page reads them', () => {
  const { s } = make();
  assert.deepEqual(s.snapshot().entries.map((x) => x.value),
    ['system', 'soft', 'cream', true, FONT_SIZE_DEFAULT, 'regular', 0, '', 'adaptive-probe', 'adaptive-probe', null, true, null, null, null, null]);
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
    ['terminal.letterSpacing', 3], ['terminal.appearance', 'auto'], ['terminal.darkTheme', 'cream'], ['terminal.lightTheme', 'soft'], ['terminal.darkTheme', 'neon'], ['terminal.fontWeight', 'bold'], ['terminal.mouseMode', 'auto']]) {
    assert.equal(s.set(id, v), false, `${id} = ${v}`);
  }
  assert.equal(manager.calls.length, 0);
});

test('the font list is the probe\'s installed monospaced faces; reading it starts the probe', () => {
  const { s, manager } = make();
  assert.deepEqual(installedFaces(PROBE), ['JetBrains Mono']);
  assert.deepEqual(s.entry('terminal.fontFamily').options.map((o) => o.value), ['', 'system', 'JetBrains Mono', FONT_OTHER]);
  assert.ok(manager.toolbar.probes > 0);
  assert.equal(s.set('terminal.fontFamily', 'JetBrains Mono'), true);
  assert.deepEqual(manager.calls, [['font', 'JetBrains Mono']]);
  assert.equal(s.set('terminal.fontFamily', 'Fira Code'), false, 'not installed here: not offered');
  assert.equal(s.set('terminal.fontFamily', 'system'), true);
  assert.equal(s.get('terminal.fontCustom'), '', 'no custom name while a listed face is in use');
});

test('Other font is a sub-control of Font: Other… always offered, the name field only while Other is chosen', () => {
  const { s, st, manager } = make();
  const ids = () => s.snapshot().entries.map((x) => x.id);
  const font = () => s.entry('terminal.fontFamily');
  assert.deepEqual(font().options.at(-1), { value: FONT_OTHER, label: 'Other\u2026' }, 'always offered');
  assert.equal(ids().includes('terminal.fontCustom'), false, 'hidden unless Other');
  assert.equal(ids().includes('terminal.fontFamily'), true);
  assert.equal(s.set('terminal.fontFamily', FONT_OTHER), true, 'choosing Other…');
  assert.equal(s.get('terminal.fontFamily'), FONT_OTHER);
  const e = s.snapshot().entries;
  const i = e.findIndex((x) => x.id === 'terminal.fontCustom');
  assert.equal(e[i - 1].id, 'terminal.fontFamily', 'directly under Font');
  assert.equal(e[i].parent, 'terminal.fontFamily');
  assert.equal(e[i].label, 'Font name');
  assert.equal(e[i].help, 'The name of any font installed on this device');
  assert.equal(e.some((x) => x.label === 'Other font'), false, 'no separate Other font row');
  assert.deepEqual(manager.calls, [], 'choosing Other… alone changes no font');
  assert.equal(s.set('terminal.fontCustom', '  Comic Mono  '), true, 'a name is stored');
  assert.equal(st.m.get(FONT_FAMILY_KEY), 'Comic Mono');
  assert.equal(s.get('terminal.fontCustom'), 'Comic Mono');
  assert.equal(s.get('terminal.fontFamily'), FONT_OTHER);
  assert.equal(s.set('terminal.fontFamily', FONT_OTHER), true, 'keeping it is allowed');
  assert.equal(s.set('terminal.fontFamily', ''), true, 'Default after Other clears the name');
  assert.equal(st.m.get(FONT_FAMILY_KEY) || '', '');
  assert.equal(s.get('terminal.fontFamily'), '');
  assert.equal(ids().includes('terminal.fontCustom'), false, 'hidden again');
  assert.equal(s.set('terminal.fontCustom', 'x'.repeat(81)), false);
});

test('a name already in use that is not listed shows as Other with its field; a listed face hides it', () => {
  const { s } = make({ storage: { [FONT_FAMILY_KEY]: 'Comic Mono' } });
  assert.equal(s.get('terminal.fontFamily'), FONT_OTHER);
  assert.equal(s.snapshot().entries.some((x) => x.id === 'terminal.fontCustom' && x.value === 'Comic Mono'), true);
  assert.equal(s.set('terminal.fontFamily', 'JetBrains Mono'), true);
  assert.equal(s.snapshot().entries.some((x) => x.id === 'terminal.fontCustom'), false);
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

// A manager whose focused terminal shows window @3 (index 3, "ssh").
function windowed(tb, win = { id: '@3', index: 3, name: 'ssh' }) {
  const asked = [];
  const m = { toolbar: tb, focusedUnit: { layout: { activeWindowId: win.id, windows: [win] } }, requestHistoryInfo: () => { asked.push(m.focusedUnit.layout.activeWindowId); return true; } };
  return { m, asked };
}

test('the scrollback of THIS terminal is read live from tmux for the focused window, and named in its heading', () => {
  const tb = { historyInfo: null };
  const { m, asked } = windowed(tb);
  const stateStore = fakeStore();
  const s = createSettings({ groups: [terminalGroup], deps: { stateStore, manager: m } });
  let e = s.snapshot().entries.find((x) => x.id === 'terminal.scrollbackLines');
  assert.equal(e.value, null, 'nothing is known before tmux answers');
  assert.equal(e.applies, false);
  assert.ok(asked.length >= 1 && asked.every((x) => x === '@3'), 'asked at once for the focused window');
  assert.equal(e.section, 'Scrollback \u2014 this terminal (window 3: ssh)', 'the heading says it is per terminal');
  // A report about ANOTHER window is not this one's.
  tb.historyInfo = { windowId: '@9', panes: [{ size: 1, limit: 7000, bytes: 1 }] };
  e = s.snapshot().entries.find((x) => x.id === 'terminal.scrollbackLines');
  assert.equal(e.value, null, "another window's report is not shown as this one's");
  // This window's panes: the smallest limit is its value; the options keep an odd current one.
  tb.historyInfo = { windowId: '@3', panes: [{ size: 10, limit: 5000, bytes: 1 }, { size: 20, limit: 8000, bytes: 1 }] };
  e = s.snapshot().entries.find((x) => x.id === 'terminal.scrollbackLines');
  assert.equal(e.value, 5000);
  assert.ok(e.options.some((o) => o.value === 5000), 'the current size is always one of the choices');
  assert.equal(e.applies, true);
  // The focus moves to window @4 while the settings are open: asked again, value dropped.
  m.focusedUnit = { layout: { activeWindowId: '@4', windows: [{ id: '@4', index: 4, name: 'logs' }] } };
  e = s.snapshot().entries.find((x) => x.id === 'terminal.scrollbackLines');
  assert.equal(e.value, null);
  assert.equal(e.section, 'Scrollback \u2014 this terminal (window 4: logs)');
  assert.equal(asked.at(-1), '@4');
});

test('choosing a size asks to rebuild THIS window (confirmation first) and stores nothing', () => {
  const calls = [];
  const tb = { historyInfo: { windowId: '@3', panes: [{ size: 1, limit: 2000, bytes: 1 }] }, askWindowResize(v) { calls.push(v); return true; } };
  const { m } = windowed(tb);
  const stateStore = fakeStore();
  const st = fakeStorage();
  const group = { ...terminalGroup, entries: () => terminalGroup.entries({ storage: st }) };
  const s = createSettings({ groups: [group], deps: { stateStore, manager: m } });
  assert.equal(s.set('terminal.scrollbackLines', 10000), true);
  assert.deepEqual(calls, [10000], 'the toolbar puts the question up; the window is rebuilt only after the user confirms');
  assert.deepEqual(stateStore.writes, [], 'no shared state (@ttg_state) is written');
  assert.equal(st.m.size, 0, 'no local storage / view profile is written');
  // Read-only servers: the entry does not apply.
  m.readOnly = true;
  assert.equal(s.snapshot().entries.find((x) => x.id === 'terminal.scrollbackLines').applies, false);
});

test('the scrollback entries are not part of any stored or exported settings', () => {
  for (const f of ['look-storage.js', 'state-store.js', 'view-profile.js']) {
    let src = '';
    try { src = readFileSync(new URL(`../resources/js/${f}`, import.meta.url), 'utf8'); } catch { continue; }
    assert.equal(/scrollback(Lines|Window)|historyLimit|history-limit/.test(src), false, `${f} holds no scrollback size`);
  }
});

test('Left Option sends Alt: only where Option composes and no host has the keyboard; on by default, this browser\'s', () => {
  const stateStore = fakeStore();
  const local = fakeStorage();
  const look = fakeStorage();
  let applies = true;
  const group = { ...terminalGroup, entries: () => terminalGroup.entries({ storage: look, local, optionApplies: () => applies }) };
  const s = createSettings({ groups: [group], deps: { stateStore, manager: fakeManager(stateStore, look) } });
  const ids = s.snapshot().entries.map((x) => x.id);
  assert.equal(ids.indexOf('terminal.leftOptionAlt'), ids.indexOf('terminal.proseMarks') + 1, 'after the text settings, before the Scrollback section');
  const e = s.entry('terminal.leftOptionAlt');
  assert.deepEqual([e.label, e.kind, e.scope, e.value], ['Left Option sends Alt', 'toggle', 'device', true]);
  assert.match(e.help, /right Option/);
  assert.equal(s.set('terminal.leftOptionAlt', false), true);
  assert.equal(local.m.get(LEFT_OPTION_KEY), '0', 'in this browser\'s local storage');
  assert.equal(look.m.size, 0, 'not in the view profile\'s look');
  assert.deepEqual(stateStore.writes, [], 'not in the shared store');
  assert.equal(s.get('terminal.leftOptionAlt'), false);
  assert.equal(s.set('terminal.leftOptionAlt', 'yes'), false, 'a toggle takes a boolean');
  assert.equal(s.set('terminal.leftOptionAlt', true), true);
  assert.equal(local.m.get(LEFT_OPTION_KEY), '1');
  // Not a Mac, or a native host: not there at all.
  applies = false;
  assert.equal(s.entry('terminal.leftOptionAlt'), null);
  assert.equal(s.snapshot().entries.some((x) => x.id === 'terminal.leftOptionAlt'), false);
  assert.equal(s.set('terminal.leftOptionAlt', false), false);
});
