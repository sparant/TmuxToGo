// The tools group (resources/js/settings/tools.js): the tray's tools as actions.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { toolsGroup } from '../resources/js/settings/tools.js';
import { createHostBridge } from '../resources/js/host-bridge.js';

// A manager and toolbar that record what was called.
function fakeManager({ units = 1, previewCount = 0, recentTotal = 0 } = {}) {
  const log = [];
  const tb = {
    toolsOpen: false, splitMenuOpen: false, previewHasFocused: false, previewHidden: false, previewCount, recentTotal,
    renderRoot: { querySelector: () => null },
    _toggleTools() { log.push('toggleTools'); this.toolsOpen = !this.toolsOpen; },
    openFind() { log.push('openFind'); this.toolsOpen = true; },
    _toggleSaveMenu(mode) { this.saveMode = mode; log.push(`save-${mode}(tray ${this.toolsOpen})`); },
    _toggleHistoryMenu() { log.push(`history(tray ${this.toolsOpen})`); },
    _askClearRecents(anchor) { log.push(['ask', anchor === tb ? 'toolbar' : anchor]); },
  };
  const m = {
    toolbar: tb, units: Array.from({ length: units }, () => ({})),
    shortcuts: { toggle: () => log.push('shortcuts') },
    expose: { toggle: () => log.push('expose') },
    openReader: () => log.push('reader'),
    splitAdd: (dir, o) => log.push(['split', dir, o.span]),
    toggleFocusedInPreview: () => log.push('addFocused'),
    togglePreviewHidden: () => log.push('togglePreview'),
  };
  return { m, tb, log };
}
const make = (o) => {
  const f = fakeManager(o);
  return { ...f, s: createSettings({ groups: [toolsGroup], deps: { manager: f.m } }) };
};

test('the tools, in the tray order, all actions with labels', () => {
  const { s } = make();
  const e = s.snapshot().entries;
  assert.deepEqual(e.map((x) => x.id), ['tools.shortcuts', 'tools.find', 'tools.split', 'tools.expose', 'tools.workQueue', 'tools.reader',
    'tools.saveBuffer', 'tools.transfer', 'tools.history', 'tools.togglePreview', 'tools.clearRecents']);
  assert.ok(e.every((x) => x.kind === 'action' && x.value === null && typeof x.label === 'string' && x.label));
  assert.deepEqual(s.groups, [{ id: 'tools', label: 'Tools' }]);
});

test('each action calls what its tray button calls', () => {
  const { s, log } = make({ previewCount: 1, recentTotal: 3 });
  for (const id of ['tools.shortcuts', 'tools.expose', 'tools.reader', 'tools.togglePreview']) assert.equal(s.run(id), true, id);
  assert.deepEqual(log, ['shortcuts', 'expose', 'reader', 'togglePreview']);
  assert.equal(s.has('tools.addFocused'), false, 'pinning the focused window is not a tool (the sidebar and item menus pin)');
});

test('the forms open the tray first (find, save, scrollback buffer, the split chooser)', () => {
  const { s, log, tb } = make();
  assert.equal(s.run('tools.saveBuffer'), true);
  assert.deepEqual(log, ['toggleTools', 'save-buffer(tray true)']);
  assert.equal(s.run('tools.history'), true);
  assert.deepEqual(log.slice(2), ['history(tray true)'], 'the tray is out already: not folded again');
  tb.toolsOpen = false;
  assert.equal(s.run('tools.find'), true);
  assert.equal(log.at(-1), 'openFind');
  tb.toolsOpen = false;
  assert.equal(s.run('tools.split'), true, 'no value: the page chooser');
  assert.equal(tb.toolsOpen && tb.splitMenuOpen, true);
});

test('split: the options follow the screen, and a value splits as the chooser does', () => {
  const one = make();
  assert.deepEqual(one.s.entry('tools.split').options.map((o) => o.value), ['row', 'col']);
  assert.equal(one.s.run('tools.split', 'rowSpan'), false, 'across the whole screen only once split');
  assert.equal(one.s.run('tools.split', 'col'), true);
  assert.deepEqual(one.log, [['split', 'col', false]]);
  const two = make({ units: 2 });
  assert.deepEqual(two.s.entry('tools.split').options.map((o) => [o.value, o.label]), [
    ['row', 'Left | right'], ['col', 'Top / bottom'], ['rowSpan', 'Full height, on the right'], ['colSpan', 'Full width, along the bottom']]);
  assert.equal(two.s.run('tools.split', 'colSpan'), true);
  assert.deepEqual(two.log, [['split', 'col', true]]);
  assert.equal(two.s.run('tools.split', 'diagonal'), false);
  assert.equal(two.s.run('tools.expose', 'row'), false, 'an action without options takes no value');
});

test('applies: show/hide needs a window in the preview; clear needs a remembered window', () => {
  const { s, tb, log } = make();
  const e = Object.fromEntries(s.snapshot().entries.map((x) => [x.id, x]));
  assert.deepEqual([e['tools.togglePreview'].applies, e['tools.togglePreview'].reason], [false, 'No pinned windows']);
  assert.deepEqual([e['tools.clearRecents'].applies, e['tools.clearRecents'].reason], [false, 'The strip is empty']);
  assert.equal(s.run('tools.togglePreview'), false);
  assert.equal(s.run('tools.clearRecents'), false);
  assert.equal(log.length, 0);
  tb.previewCount = 2; tb.recentTotal = 4;
  assert.equal(s.entry('tools.togglePreview').applies, true);
  assert.equal(s.entry('tools.clearRecents').applies, true);
});

test('labels follow the state: add or remove, show or hide', () => {
  const { s, tb } = make({ previewCount: 1 });
  assert.equal(s.entry('tools.togglePreview').label, 'Hide pinned windows');
  tb.previewHidden = true;
  assert.equal(s.entry('tools.togglePreview').label, 'Show pinned windows');
});

test('clear asks in the page, at the control that asked or else at the toolbar', () => {
  const { s, log } = make({ recentTotal: 2 });
  const btn = { id: 'x-button' };
  assert.equal(s.run('tools.clearRecents', undefined, { anchor: btn }), true);
  assert.equal(s.run('tools.clearRecents'), true);
  assert.deepEqual(log, [['ask', btn], ['ask', 'toolbar']]);
});

test('an old runAction tools.save opens Save Buffer', () => {
  const { m, log, tb } = fakeManager({});
  const s = createSettings({ groups: [toolsGroup], deps: { manager: m } });
  const b = createHostBridge({ handler: { postMessage: () => {} }, settings: s, schedule: () => {} });
  b.attach(m);
  assert.equal(b.command('runAction', 'tools.save'), true);
  assert.ok(log.some((x) => String(x).startsWith('save-buffer')), String(log));
  assert.equal(s.has('tools.save'), false, 'the old id is no longer listed');
});

test("runAction's value form through the bridge", () => {
  const { m, log } = fakeManager({ units: 2 });
  const s = createSettings({ groups: [toolsGroup], deps: {} });
  const posted = [];
  const b = createHostBridge({ handler: { postMessage: (x) => posted.push(x) }, settings: s, schedule: () => {} });
  b.attach(m);
  assert.equal(b.command('runAction', { id: 'tools.split', value: 'row' }), true);
  assert.equal(b.command('runAction', { id: 'tools.split', value: 'nope' }), false);
  assert.equal(b.command('runAction', 'tools.expose'), true);
  assert.equal(b.command('runAction', { id: 'tools.expose' }), true);
  assert.deepEqual(log, [['split', 'row', false], 'expose', 'expose']);
  const snap = b.getSettings();
  assert.deepEqual(snap.entries.find((e) => e.id === 'tools.split').options.map((o) => o.value), ['row', 'col', 'rowSpan', 'colSpan']);
});

test("the tray's buttons run the tools through the registry (one code path)", () => {
  const src = readFileSync(new URL('../resources/js/components/toolbar.js', import.meta.url), 'utf8');
  for (const id of ['tools.shortcuts', 'tools.expose', 'tools.reader', 'tools.saveBuffer', 'tools.transfer', 'tools.history', 'tools.togglePreview', 'tools.clearRecents', 'tools.split']) {
    // Save Buffer and Transfer Files share one tray case that runs its own id.
    assert.ok(src.includes(`settings.run('${id}'`) || (id === 'tools.saveBuffer' || id === 'tools.transfer') && src.includes('settings.run(id)'), id);
  }
  for (const direct of ['shortcuts?.toggle()', 'expose?.toggle()', 'openReader?.()', 'toggleFocusedInPreview()', 'togglePreviewHidden()', 'splitAdd(']) {
    assert.equal(src.includes(direct), false, `no tray button calls ${direct} itself`);
  }
  const sm = readFileSync(new URL('../resources/js/split-manager.js', import.meta.url), 'utf8');
  assert.ok(sm.includes("settings.run('tools.find')"), '⌃⌥S opens the find field through tools.find');
});

test('each tool names a system symbol; Show / Hide follows the state', () => {
  const { s, tb } = make({ previewCount: 1 });
  const sym = () => Object.fromEntries(s.snapshot().entries.map((x) => [x.id, x.symbol]));
  assert.deepEqual(sym(), {
    'tools.shortcuts': 'keyboard', 'tools.find': 'magnifyingglass', 'tools.split': 'rectangle.split.2x1',
    'tools.expose': 'square.grid.2x2', 'tools.workQueue': 'list.bullet.rectangle', 'tools.reader': 'text.alignleft', 'tools.saveBuffer': 'square.and.arrow.down', 'tools.transfer': 'arrow.left.arrow.right',
    'tools.history': 'clock.arrow.circlepath', 'tools.togglePreview': 'eye.slash',
    'tools.clearRecents': 'xmark.circle',
  });
  tb.previewHidden = true;
  assert.equal(sym()['tools.togglePreview'], 'eye');
});

test('hostControl: find, Exposé and the pinned toggle name the host button that stands for them', () => {
  const { s } = make();
  const hc = Object.fromEntries(s.snapshot().entries.filter((x) => x.hostControl).map((x) => [x.id, x.hostControl]));
  assert.deepEqual(hc, { 'tools.find': 'find', 'tools.expose': 'expose', 'tools.workQueue': 'workQueue', 'tools.togglePreview': 'pinned' });
});

test('on: find, Exposé, and the save and scrollback forms while shown; the others carry no mark', () => {
  const { s, m, tb } = make();
  const on = () => Object.fromEntries(s.snapshot().entries.filter((x) => 'on' in x).map((x) => [x.id, x.on]));
  assert.deepEqual(on(), { 'tools.find': false, 'tools.expose': false, 'tools.workQueue': false, 'tools.saveBuffer': false, 'tools.transfer': false, 'tools.history': false });
  m.expose.open = true;
  tb.saveOpen = true; tb.saveMode = 'buffer';
  assert.deepEqual(on(), { 'tools.find': false, 'tools.expose': true, 'tools.workQueue': false, 'tools.saveBuffer': false, 'tools.transfer': false, 'tools.history': false }, 'a form is shown only with the tray out');
  tb.toolsOpen = true;
  assert.equal(on()['tools.saveBuffer'], true);
  tb.saveMode = 'transfer';
  assert.deepEqual([on()['tools.saveBuffer'], on()['tools.transfer']], [false, true], 'each tool marks only its own half');
  tb.saveOpen = false; tb.historyOpen = true;
  assert.deepEqual(on(), { 'tools.find': false, 'tools.expose': true, 'tools.workQueue': false, 'tools.saveBuffer': false, 'tools.transfer': false, 'tools.history': true });
  tb.findVisible = true;
  assert.equal(on()['tools.find'], true);
  tb.findVisible = false;
  const rev = s.snapshot().rev;
  tb.historyOpen = false;
  assert.equal(s.snapshot().rev, rev + 1, 'a form closing changes the snapshot: the host is told');
});

// A toolbar where a host lists the tools (toolbar.js formsAlone): forms alone, no tray.
function aloneToolbar() {
  const f = fakeManager({ previewCount: 1, recentTotal: 2 });
  const { tb, log } = f;
  Object.assign(tb, {
    formsAlone: true, saveOpen: false, historyOpen: false, findOpen: false, clearAsk: false,
    _toggleSaveMenu(mode) { this.saveMode = mode; this.saveOpen = !this.saveOpen; log.push(`save ${this.saveOpen}`); },
    _toggleHistoryMenu() { this.historyOpen = !this.historyOpen; log.push(`history ${this.historyOpen}`); },
    openFind() { this.closeToolForms('find'); this.findOpen = true; log.push('openFind'); },
    closeFind() { this.findOpen = false; log.push('closeFind'); },
    closeToolForms(except) {
      log.push(`close-others ${except}`);
      if (except !== 'save') this.saveOpen = false;
      if (except !== 'history') this.historyOpen = false;
      if (except !== 'split') this.splitMenuOpen = false;
      if (except !== 'find') this.findOpen = false;
      if (except !== 'clear') this.clearAsk = false;
    },
    askClearRecentsAlone() { this.clearAsk = true; log.push('clearAsk'); },
  });
  Object.defineProperty(tb, 'findVisible', { get() { return this.findOpen; } });
  f.m.closeFind = () => tb.closeFind();
  return { ...f, s: createSettings({ groups: [toolsGroup], deps: { manager: f.m } }) };
}

test('a host lists the tools: each form shows alone, never the tray; choosing it again closes it', () => {
  const { s, tb, log } = aloneToolbar();
  for (const [id, flag] of [['tools.saveBuffer', 'saveOpen'], ['tools.transfer', 'saveOpen'], ['tools.history', 'historyOpen'], ['tools.find', 'findOpen'], ['tools.split', 'splitMenuOpen']]) {
    assert.equal(s.run(id), true, id);
    assert.equal(tb[flag], true, `${id} shows its form`);
    if ('on' in s.entry(id)) assert.equal(s.entry(id).on, true, `${id}: on follows its form`);
    for (const other of ['saveOpen', 'historyOpen', 'findOpen', 'splitMenuOpen'].filter((x) => x !== flag)) {
      assert.equal(!!tb[other], false, `${id}: one form at a time (${other})`);
    }
    assert.equal(s.run(id), true);
    assert.equal(!!tb[flag], false, `${id} again closes it`);
  }
  assert.equal(tb.toolsOpen, false, 'the tray never came out');
  assert.equal(log.includes('toggleTools'), false);
});

test('a host lists the tools: clearing the strip asks in a form of its own, not at a page control', () => {
  const { s, tb, log } = aloneToolbar();
  assert.equal(s.run('tools.clearRecents'), true);
  assert.equal(tb.clearAsk, true);
  assert.equal(log.some((x) => Array.isArray(x) && x[0] === 'ask'), false);
  // From the page's own ✕ (a control asked): anchored there, as always.
  assert.equal(s.run('tools.clearRecents', undefined, { anchor: { id: 'x' } }), true);
  assert.deepEqual(log.at(-1), ['ask', { id: 'x' }]);
});

test('hostHandles: find is handled by the host when it has hostFind; the page opens nothing then', () => {
  const { m, tb, log } = fakeManager();
  let takes = false, answer = true;
  m.requestFind = () => { log.push('requestFind'); return answer; };
  const s = createSettings({ groups: [toolsGroup], deps: { manager: m, hostTakes: (n) => takes && n === 'hostFind', toHost: () => { log.push('toHost'); return true; } } });
  assert.equal(s.entry('tools.find').hostHandles, 'hostFind');
  assert.equal(s.run('tools.find'), true);
  assert.deepEqual(log, ['openFind'], 'no host find: the page opens its field');
  takes = true;
  log.length = 0;
  assert.equal(s.run('tools.find'), true);
  assert.deepEqual(log, ['requestFind'], 'the host finds: requestFind, nothing opens in the page');
  answer = false;
  log.length = 0;
  assert.equal(s.run('tools.find'), true);
  assert.deepEqual(log, ['requestFind', 'openFind'], 'requestFind answered false: the page opens its own field');
  assert.equal(tb.toolsOpen, true);
});

test('hostHandles without hostRun: the bridge posts hostTool', () => {
  const sent = [];
  const g = { id: 'x', label: 'X', entries: () => [{ id: 'x.go', label: 'Go', kind: 'action', scope: 'device', hostHandles: 'hostGo', run: () => { sent.push('page'); return true; } }] };
  const s = createSettings({ groups: [g], deps: { hostTakes: (n) => n === 'hostGo', toHost: (id, h) => { sent.push([id, h]); return true; } } });
  assert.equal(s.run('x.go'), true);
  assert.deepEqual(sent, [['x.go', 'hostGo']]);
});

// ---- tools.pinnedBar: present only while the docked bar shows beside the terminal ----
function withPip({ docked = true, edge = 'bottom', thick = 200 } = {}) {
  const store = { pip: { previewEdge: edge } };
  const writes = [];
  const stateStore = {
    section: (n) => store[n] || {},
    patchSection: (n, p) => { writes.push({ [n]: p }); store[n] = { ...(store[n] || {}), ...p }; return true; },
  };
  const f = fakeManager({ previewCount: 1 });
  const pip = {
    barDocked: docked, _thick: thick, calls: [],
    _thickLimit: (px) => px,
    setEdge(e) { this.calls.push(['setEdge', e]); stateStore.patchSection('pip', { previewEdge: e }); },
    setBarThick(px) { this.calls.push(['setBarThick', px]); this._thick = px; },
  };
  f.m.pip = pip;
  const s = createSettings({ groups: [toolsGroup], deps: { manager: f.m, stateStore } });
  return { s, pip, store, writes };
}

test('Pinned bar position: absent unless the docked bar is on screen, and refused then', () => {
  const { s, pip } = withPip({ docked: false });
  assert.ok(!s.snapshot().entries.some((e) => e.id === 'tools.pinnedBar'));
  assert.equal(s.entry('tools.pinnedBar'), null);
  assert.equal(s.present('tools.pinnedBar'), false);
  assert.equal(s.run('tools.pinnedBar', 'top'), false);
  assert.deepEqual(pip.calls, []);
  pip.barDocked = true;
  const ids = s.snapshot().entries.map((e) => e.id);
  assert.equal(ids.indexOf('tools.pinnedBar'), ids.indexOf('tools.clearRecents') - 1, 'after the pinned tools, before clearing the strip');
  const rev = s.snapshot().rev;
  pip.barDocked = false;
  assert.ok(s.snapshot().rev > rev, 'its going is a change a host is pushed');
});

test('Pinned bar position: Move to top / bottom / left / right, the current edge on', () => {
  const { s } = withPip({ edge: 'left' });
  const e = s.entry('tools.pinnedBar');
  assert.equal(e.label, 'Pinned bar position');
  assert.equal(e.kind, 'action');
  assert.equal(e.symbol, 'rectangle.leftthird.inset.filled');
  assert.deepEqual(e.options, [
    { value: 'top', label: 'Move to top', on: false }, { value: 'bottom', label: 'Move to bottom', on: false },
    { value: 'left', label: 'Move to left', on: true }, { value: 'right', label: 'Move to right', on: false },
    { value: 'float', label: 'Float over the terminal' },
  ]);
});

test('Pinned bar position: a choice moves the bar through the setting\'s writer; reset only off the default', () => {
  const { s, pip, store } = withPip({ edge: 'bottom', thick: 260 });
  assert.equal(s.entry('tools.pinnedBar').options.at(-1).value, 'reset');
  assert.equal(s.run('tools.pinnedBar', 'right'), true);
  assert.deepEqual(pip.calls, [['setEdge', 'right']]);
  assert.equal(store.pip.previewEdge, 'right');
  assert.deepEqual(s.entry('tools.pinnedBar').options.map((o) => o.on === true), [false, false, false, true, false, false]);
  assert.equal(s.run('tools.pinnedBar', 'reset'), true);
  assert.deepEqual(pip.calls.at(-1), ['setBarThick', 200]);
  assert.ok(!s.entry('tools.pinnedBar').options.some((o) => o.value === 'reset'), 'at the default: no reset');
  assert.equal(s.run('tools.pinnedBar', 'middle'), false);
  assert.equal(s.run('tools.pinnedBar'), false, 'a choice is needed');
});
