// The prose layer's wiring shared by live views and captures (item 306, prose-wiring.js,
// capture-apps.js): the one switch, the per-application "Always monospace" decided by the
// application a capture was taken from, and the point <-> cell translation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachProse, capturePlan, drawnCell, drawnClientX } from '../resources/js/prose-wiring.js';
import { createProseMode } from '../resources/js/prose-mode.js';
import { screenPlan, toCells } from '../resources/js/prose-classify.js';
import { appToKeep, captureAppOf, captureAppStored, noteApp } from '../resources/js/capture-apps.js';

const layer = { applications: [{ key: 'claude', match: [], prose: 'mono' }, { key: 'htop', match: [] }] };

test('a capture of an application set to Always monospace is monospace; others follow the switch', () => {
  const mono = capturePlan({ cols: 80, rows: 10, layer, app: 'claude' });
  assert.equal(mono.regions[0].gate.mono, true);
  assert.match(mono.regions[0].gate.reason, /Always monospace/);
  for (const app of ['htop', 'bash', null]) assert.equal(capturePlan({ cols: 80, rows: 10, layer, app }).regions[0].gate.mono, false);
  assert.equal(capturePlan({ cols: 80, rows: 10, layer: null, app: 'claude' }).regions[0].gate.mono, false);
});

test('a capture has no typing block: the row a live view would keep monospace is prose', () => {
  const rows = ['some words of output', '> typed words here now'].map((s) => toCells(s.padEnd(40)));
  const live = screenPlan(rows, { cursor: { x: 5, y: 1 } });
  assert.ok(live[1].why.includes('typing block'), 'the live view blocks the typed row (else this is blind)');
  const p = capturePlan({ cols: 40, rows: 2 });
  assert.equal(p.info.snapshot, true);
  assert.ok(screenPlan(rows, { regions: p.regions })[1].runs.length > 0);
});

test('the layer takes the one switch it is given', () => {
  const term = { onRender: () => ({ dispose() {} }), onResize: () => ({ dispose() {} }), onSelectionChange: () => ({ dispose() {} }) };
  const mode = createProseMode({ storage: () => null, search: '?prose=0', host: null });
  const prose = attachProse(term, { mode, plan: () => ({}) });
  prose.apply();
  assert.deepEqual(prose.state, { on: false, reason: 'off' });
});

const screen = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 200 }) };
const terminal = { cols: 80, rows: 10, buffer: { active: { viewportY: 30 } } };
// A layer drawing every row at 80% of the cell grid.
const prose = { xToCell: (row, x) => x / 8, cellToX: (row, col) => col * 8 };

test('a finger is mapped to the character drawn under it; a mouse event is already in cells', () => {
  const x = 100 + 8 * 40 + 1; const y = 50 + 25;
  assert.deepEqual(drawnCell({ terminal, screen, prose, x, y, drawn: true, floor: true }), { x: 40, y: 31 });
  assert.deepEqual(drawnCell({ terminal, screen, prose, x, y, floor: true }), { x: 32, y: 31 });
  assert.deepEqual(drawnCell({ terminal, screen, prose: null, x, y, drawn: true, floor: true }), { x: 32, y: 31 });
});

test('what is placed by a cell goes where it is drawn, else on the grid', () => {
  const box = screen.getBoundingClientRect();
  assert.equal(drawnClientX({ prose, cols: 80, row: 0, col: 40, box }), 420);
  assert.equal(drawnClientX({ prose: null, cols: 80, row: 0, col: 40, box }), 500);
  assert.equal(drawnClientX({ prose: { cellToX: () => null }, cols: 80, row: 0, col: 40, box }), 500);
});

test('the application a capture is taken from: the focused pane\'s recognised key, else the command', () => {
  const l = {
    activeWindowId: '@1', activePaneId: '%1', activePaneApp: { key: 'claude' },
    windows: [
      { id: '@1', panes: [{ id: '%1', active: true, command: 'docker' }, { id: '%2', command: 'htop' }] },
      { id: '@2', panes: [{ id: '%3', active: true, command: '2.1.4' }] },
    ],
  };
  assert.equal(captureAppOf([l], { windowId: '@1' }), 'claude');
  assert.equal(captureAppOf([l], { windowId: '@1', paneId: '%1' }), 'claude');
  assert.equal(captureAppOf([l], { windowId: '@1', paneId: '%2' }), 'htop');
  assert.equal(captureAppOf([l], { windowId: '@2', paneId: '%3' }), 'claude');
  assert.equal(captureAppOf([null, l], { windowId: '@9' }), null);
  assert.equal(captureAppStored({ b: 'claude' }, 'b'), 'claude');
  assert.equal(captureAppStored({ b: 'claude' }, ''), null);
});

test('both views are wired through the shared module, not copies of it', () => {
  const read = (f) => readFileSync(new URL(`../resources/js/${f}`, import.meta.url), 'utf8');
  for (const f of ['terminal-unit.js', 'reader-view.js']) {
    assert.match(read(f), /attachProse\(this\.terminal/, f);
    assert.doesNotMatch(read(f), /new ProseLayer/, f);
    assert.match(read(f), /\{ prose: \(\) => this\.prose \}/, `${f}: find highlights follow the layer`);
  }
  assert.match(read('capture-select.js'), /drawnCell\(/);
  // The full-size previews too: the swipe's pages and the preview over a reader pane.
  assert.match(read('swipe-strip.js'), /attachProse\(term/);
  assert.equal((read('reader-view.js').match(/attachProse\(/g) || []).length, 2);
  // Thumbnails stay monospace.
  for (const f of ['components/expose-overlay.js', 'components/pip-overlay.js']) assert.doesNotMatch(read(f), /attachProse|ProseLayer/, f);
});

test('a window not focused now keeps what it was recognised as while its command is the same', () => {
  const layout = (active, app, command = 'docker') => ({
    activeWindowId: active, activePaneId: active === '@1' ? '%1' : '%2', ...(app ? { activePaneApp: { key: app } } : {}),
    windows: [{ id: '@1', panes: [{ id: '%1', active: true, command }] }, { id: '@2', panes: [{ id: '%2', active: true, command: 'bash' }] }],
  });
  const seen = new Map();
  noteApp(seen, layout('@1', 'claude'));
  noteApp(seen, layout('@2', 'shell'));
  assert.equal(captureAppOf([layout('@2', 'shell')], { windowId: '@1' }, seen), 'claude');
  assert.equal(captureAppOf([layout('@2', 'shell', 'ssh')], { windowId: '@1' }, seen), 'ssh');
  assert.equal(captureAppOf([], { windowId: '@1' }, seen), 'claude');
});

test('a preview of the window on screen keeps its typing block', () => {
  const rows = ['some words of output', '> typed words here now'].map((s) => toCells(s.padEnd(40)));
  const p = capturePlan({ cols: 40, rows: 2, cursor: { x: 5, y: 1 } });
  assert.ok(screenPlan(rows, { regions: p.regions, cursor: p.info.cursor })[1].why.includes('typing block'));
});

test('a capture writes to the common state only once its application matters', () => {
  assert.equal(appToKeep({ app: 'shell', read: true }), undefined);
  assert.equal(appToKeep({ app: 'shell' }), undefined);
  assert.equal(appToKeep({ app: 'claude', monoApp: true, read: true }), 'claude');
  assert.equal(appToKeep({ app: 'claude', monoApp: true }), 'claude');
  assert.equal(appToKeep({ app: 'claude', monoApp: true, stored: 'claude', read: true }), undefined);
  assert.equal(appToKeep({ app: 'shell', stored: 'claude', read: true }), 'shell');
  assert.equal(appToKeep({ app: null, stored: 'claude', read: true }), null);
  assert.equal(appToKeep({ app: 'shell', stored: 'claude' }), undefined);
});
