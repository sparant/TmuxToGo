// The panel region on a page (resources/js/panel-host.js), with a fake window and
// fake panels shaped like the real sidebar, preview and Exposé as far as it reads
// them. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPanelHost } from '../resources/js/panel-host.js';

function fakeWin(width = 669, height = 951) {
  const listeners = {};
  const vars = {};
  const attrs = {};
  const body = { children: [], appendChild(el) { this.children.push(el); } };
  const win = {
    innerWidth: width, innerHeight: height,
    document: {
      body,
      createElement: (tag) => ({ tag }),
      documentElement: {
        style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; } },
        setAttribute: (k, v) => { attrs[k] = v; },
        removeAttribute: (k) => { delete attrs[k]; },
      },
    },
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    fire: (t, detail) => { for (const fn of listeners[t] || []) fn({ detail }); },
  };
  return { win, vars, attrs, body };
}

// The three panels. The sidebar's and Exposé's own events are fired by hand where
// the page would fire them (the sidebar's after a render, Exposé's synchronously).
function fakeManager(win) {
  const sidebar = { collapsed: false, region: false, _peeking: false };
  const expose = {
    open: false, region: false,
    openOverlay() { this.open = true; win.fire('tmuxtogo-expose-open', { open: true }); },
    closeOverlay() { this.open = false; win.fire('tmuxtogo-expose-open', { open: false }); },
  };
  const pip = { placement: 'normal', hidden: false, resized: 0, setHidden(v) { this.hidden = v; }, regionResized() { this.resized++; } };
  return { sidebar, expose, pip };
}

const BOOK = { insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: { x: 0, y: 481, width: 669, height: 470 }, hinge: { x: 0, y: 471, width: 669, height: 10 } };
const NONE = { ...BOOK, panelRegion: null, hinge: null };

test('no region: the insets go out as they are, nothing else happens', () => {
  const { win, vars, attrs, body } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  ph.apply({ ...NONE, insets: { top: 5, right: 0, bottom: 34, left: 0 } });
  ph.attach(m, () => {});
  assert.equal(vars['--ttg-host-inset-top'], '5px');
  assert.equal(vars['--ttg-host-inset-bottom'], '34px');
  assert.equal(attrs['data-ttg-panel-region'], undefined);
  assert.equal(body.children.length, 0);
  assert.equal(ph.panel, null);
  assert.equal(ph.show('sidebar'), false);
  assert.equal(m.sidebar.region, false);
  assert.equal(m.pip.placement, 'normal');
});

test('a region: widened insets, the host element, panels in region placement, nothing shown', () => {
  const { win, vars, attrs, body } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  let changes = 0;
  ph.apply(BOOK);
  ph.attach(m, () => { changes++; });
  assert.equal(vars['--ttg-host-inset-bottom'], '480px');
  assert.equal(vars['--ttg-panel-y'], '481px');
  assert.equal(attrs['data-ttg-panel-region'], 'bottom');
  assert.equal(attrs['data-ttg-panel'], 'none');
  assert.equal(body.children[0].id, 'ttg-panel-host');
  assert.equal(ph.panel, 'none');
  assert.ok(changes >= 1);
  assert.equal(m.sidebar.region, true);
  assert.equal(m.sidebar.collapsed, true, 'the open sidebar is put away');
  assert.equal(m.expose.region, true);
  assert.equal(m.pip.placement, 'parked');
});

test('showPanel: one panel at a time, each replacing the last', () => {
  const { win, attrs } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  ph.apply(BOOK);
  ph.attach(m);
  assert.equal(ph.show('sidebar'), true);
  assert.equal(m.sidebar.collapsed, false);
  assert.equal(ph.panel, 'sidebar');
  assert.equal(ph.show('preview'), true);
  assert.equal(m.sidebar.collapsed, true);
  assert.equal(m.pip.placement, 'region');
  assert.equal(ph.panel, 'preview');
  m.pip.hidden = true;
  assert.equal(ph.show('expose'), true);
  assert.equal(m.expose.open, true);
  assert.equal(m.pip.placement, 'parked');
  assert.equal(ph.panel, 'expose');
  assert.equal(attrs['data-ttg-panel'], 'expose');
  assert.equal(ph.show('preview'), true);
  assert.equal(m.expose.open, false);
  assert.equal(m.pip.hidden, true, 'showing the preview in the region leaves its hidden flag alone');
  assert.equal(m.pip.placement, 'region');
  assert.equal(ph.show('none'), true);
  assert.equal(m.pip.placement, 'parked');
  assert.equal(m.sidebar.collapsed, true);
  assert.equal(ph.panel, 'none');
  assert.equal(ph.show('keyboard'), false);
  assert.equal(ph.panel, 'none');
});

test('before the page is up showPanel answers false', () => {
  const { win } = fakeWin();
  const ph = createPanelHost({ win });
  ph.apply(BOOK);
  assert.equal(ph.show('sidebar'), false);
});

test('the page opening a panel by its own controls puts it in the region', () => {
  const { win } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  let changes = 0;
  ph.apply(BOOK);
  ph.attach(m, () => { changes++; });
  ph.show('expose');
  // ⌃⌥W: the sidebar opens (its event comes after its render).
  m.sidebar.collapsed = false;
  win.fire('tmuxtogo-sidebar-collapsed', { collapsed: false });
  assert.equal(ph.panel, 'sidebar');
  assert.equal(m.expose.open, false);
  // …and its toggle closes it: the region is empty.
  m.sidebar.collapsed = true;
  win.fire('tmuxtogo-sidebar-collapsed', { collapsed: true });
  assert.equal(ph.panel, 'none');
  // A peek is not a placement.
  win.fire('tmuxtogo-sidebar-collapsed', { collapsed: false, peek: true });
  assert.equal(ph.panel, 'none');
  // Exposé's own button.
  m.expose.openOverlay();
  assert.equal(ph.panel, 'expose');
  m.expose.closeOverlay();
  assert.equal(ph.panel, 'none');
  // A window added to the parked preview.
  win.fire('tmuxtogo-preview-wanted');
  assert.equal(ph.panel, 'preview');
  assert.equal(m.pip.placement, 'region');
  assert.ok(changes >= 6);
});

test('the region going puts every panel back as it was, and coming back resizes', () => {
  const { win, vars, attrs } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  m.sidebar.collapsed = false;   // open before the region
  m.expose.open = true;          // and Exposé up over the page
  ph.apply(NONE);
  ph.attach(m);
  ph.apply(BOOK);
  assert.equal(m.sidebar.collapsed, true);
  assert.equal(m.expose.open, false);
  ph.show('preview');
  // The region moves (the app adjusts it): only the geometry changes.
  ph.apply({ ...BOOK, panelRegion: { x: 0, y: 600, width: 669, height: 351 } });
  assert.equal(ph.panel, 'preview');
  assert.equal(m.pip.resized, 1);
  assert.equal(vars['--ttg-panel-y'], '600px');
  ph.apply(NONE);
  assert.equal(ph.panel, null);
  assert.equal(attrs['data-ttg-panel-region'], undefined);
  assert.equal(attrs['data-ttg-panel'], undefined);
  assert.equal(vars['--ttg-host-inset-bottom'], '0px');
  assert.equal(m.sidebar.region, false);
  assert.equal(m.sidebar.collapsed, false, 'the sidebar is open again');
  assert.equal(m.expose.region, false);
  assert.equal(m.expose.open, true, 'Exposé is back up');
  assert.equal(m.pip.placement, 'normal');
});

test('a viewport resize recomputes the layout', () => {
  const { win, vars } = fakeWin(669, 951);
  const ph = createPanelHost({ win });
  ph.apply(BOOK);
  assert.equal(vars['--ttg-panel-h'], '470px');
  win.innerHeight = 700;
  win.fire('resize');
  assert.equal(vars['--ttg-panel-h'], '219px');
  assert.equal(vars['--ttg-host-inset-bottom'], '229px');
});

test('a viewport resize recomputes the layout with insets alone (no region, no blocked)', () => {
  const { win } = fakeWin(382, 678);
  const ph = createPanelHost({ win });
  ph.apply({ ...NONE, insets: { top: 0, right: 0, bottom: 34, left: 0 } });
  const before = ph.echo.terminal.width;
  win.innerWidth = 466;
  win.fire('resize');
  assert.equal(before, 382);
  assert.equal(ph.echo.terminal.width, 466);
  assert.equal(ph.echo.toolbar.width, 466);
});

test('the layout viewport (the root\'s client size) wins over a stale inner size', () => {
  // iOS WebKit after a rotation (the app's w4-vp-ui4): resize fired with innerWidth still the
  // portrait width while the root was already laid out at the landscape size.
  const { win } = fakeWin(466, 678);
  const ph = createPanelHost({ win });
  ph.apply({ ...NONE, insets: { top: 0, right: 0, bottom: 34, left: 84 } });
  win.innerWidth = 466; win.innerHeight = 466;
  win.document.documentElement.clientWidth = 678;
  win.document.documentElement.clientHeight = 466;
  win.fire('resize');
  assert.deepEqual(ph.echo.viewport, { width: 678, height: 466 });
  assert.equal(ph.echo.terminal.width, 678 - 84);
});

test('the visual viewport\'s resize relayouts too and tells the bridge', () => {
  const { win } = fakeWin(466, 642);
  const vvListeners = [];
  win.visualViewport = { addEventListener: (t, fn) => { if (t === 'resize') vvListeners.push(fn); } };
  const ph = createPanelHost({ win });
  let told = 0;
  ph.onResized = () => { told++; };
  ph.apply({ ...NONE, insets: { top: 0, right: 84, bottom: 34, left: 0 } });
  assert.deepEqual(ph.echo.viewport, { width: 466, height: 642 });
  win.innerHeight = 678;
  for (const fn of vvListeners) fn({});
  assert.deepEqual(ph.echo.viewport, { width: 466, height: 678 });
  assert.equal(told, 1);
  win.fire('resize');
  assert.equal(told, 2);
});

test('without a profile a resize does nothing', () => {
  const { win, vars } = fakeWin(382, 678);
  createPanelHost({ win });
  win.innerWidth = 466;
  win.fire('resize');
  assert.deepEqual(Object.keys(vars), []);
});

// ---- blocked rectangles --------------------------------------------------------------

test('blocked: [] writes nothing new — the same variables and attributes as before', () => {
  const a = fakeWin(466, 562), b = fakeWin(466, 562);
  const pa = createPanelHost({ win: a.win }), pb = createPanelHost({ win: b.win });
  pa.apply({ ...NONE, insets: { top: 82, right: 0, bottom: 0, left: 0 } });
  pb.apply({ ...NONE, insets: { top: 82, right: 0, bottom: 0, left: 0 }, blocked: [] });
  pa.attach(fakeManager(a.win), () => {}); pb.attach(fakeManager(b.win), () => {});
  assert.deepEqual(b.vars, a.vars);
  assert.deepEqual(b.attrs, a.attrs);
  assert.equal(Object.keys(b.vars).some((k) => k.startsWith('--ttg-blk-') || k === '--ttg-toolbar-h'), false);
});

test('blocked: the camera moves the toolbar beside it and the terminals under it; removing it puts all back', () => {
  const { win, vars, attrs } = fakeWin(466, 562);
  win.document.documentElement.style.removeProperty = (k) => { delete vars[k]; };
  const ph = createPanelHost({ win });
  ph.apply({ ...NONE, blocked: [{ x: 382, y: 0, width: 84, height: 82 }] });
  ph.attach(fakeManager(win), () => {});
  assert.equal(attrs['data-ttg-blocked'], '');
  assert.equal(vars['--ttg-toolbar-h'], '82px');
  assert.equal(vars['--ttg-blk-bar-right'], '84px');
  assert.equal(vars['--ttg-host-inset-top'], '0px', 'hung under the 82 px toolbar: at 82');
  assert.deepEqual(ph.echo.terminal, { x: 0, y: 82, width: 466, height: 480 });
  assert.deepEqual(ph.echo.toolbar, { x: 0, y: 0, width: 382, height: 82 });
  ph.apply({ ...NONE, blocked: [] });
  assert.equal(attrs['data-ttg-blocked'], undefined);
  assert.equal(Object.keys(vars).some((k) => k.startsWith('--ttg-blk-') || k === '--ttg-toolbar-h'), false);
  assert.equal(vars['--ttg-host-inset-top'], '0px');
});

test('blocked: a side lens narrows the floating chrome too; the layout follows a resize', () => {
  const listeners = {};
  const { win, vars } = fakeWin(466, 562);
  win.addEventListener = (t, fn) => { (listeners[t] ||= []).push(fn); };
  const ph = createPanelHost({ win });
  ph.apply({ ...NONE, insets: { top: 0, right: 0, bottom: 34, left: 0 }, blocked: [{ x: 429, y: 200, width: 37, height: 37 }] });
  ph.attach(fakeManager(win), () => {});
  assert.equal(vars['--ttg-host-inset-right'], '37px');
  assert.equal(vars['--ttg-host-inset-bottom'], '34px');
  assert.equal(vars['--ttg-blk-maxw'], '429px');
  win.innerWidth = 562; win.innerHeight = 466;    // rotated, profile not yet resent
  for (const fn of listeners.resize) fn();
  assert.deepEqual(ph.echo.viewport, { width: 562, height: 466 });
  assert.equal(ph.echo.blocked[0].terminal, 'right');
});

test('blocked with a region: the region still goes to the panel; the rectangle cuts only the terminal side', () => {
  const { win, vars } = fakeWin();
  const ph = createPanelHost({ win });
  ph.apply({ ...BOOK, blocked: [{ x: 585, y: 0, width: 84, height: 82 }, { x: 600, y: 900, width: 40, height: 40 }] });
  ph.attach(fakeManager(win), () => {});
  assert.equal(vars['--ttg-panel-y'], '481px');
  assert.equal(vars['--ttg-host-inset-bottom'], '480px');
  assert.deepEqual(ph.echo.terminal, { x: 0, y: 82, width: 669, height: 389 });
  assert.deepEqual(ph.echo.blocked.map((b) => [b.toolbar, b.terminal]), [['beside', 'top'], [null, null]]);
  assert.deepEqual(ph.echo.panel, BOOK.panelRegion);
});

test('toolbarPlace panel: the row variables and attribute while the region is shown, all removed with it', () => {
  const { win, vars, attrs } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  ph.apply({ ...BOOK, toolbarPlace: 'panel' });
  ph.attach(m, () => {});
  assert.equal(attrs['data-ttg-toolbar-panel'], '');
  assert.equal(vars['--ttg-bar-y'], '481px');
  assert.equal(vars['--ttg-bar-h'], '44px');
  assert.equal(vars['--ttg-toolbar-h'], '0px');
  assert.equal(vars['--ttg-panel-y'], '525px', 'the panel starts under the row');
  assert.equal(vars['--ttg-host-inset-bottom'], '480px', 'the terminals keep their side');
  assert.deepEqual(ph.echo.toolbar, { x: 0, y: 481, width: 669, height: 44 });
  assert.deepEqual(ph.echo.panel, { x: 0, y: 525, width: 669, height: 426 });
  // The field going (the same region): the row goes back to the terminals.
  ph.apply(BOOK);
  assert.equal(attrs['data-ttg-toolbar-panel'], undefined);
  for (const k of ['--ttg-bar-x', '--ttg-bar-y', '--ttg-bar-w', '--ttg-bar-h', '--ttg-toolbar-h', '--ttg-tray-top']) assert.equal(vars[k], undefined, k);
  assert.equal(vars['--ttg-panel-y'], '481px');
  // …and the region going takes it away too.
  ph.apply({ ...BOOK, toolbarPlace: 'panel' });
  assert.equal(attrs['data-ttg-toolbar-panel'], '');
  ph.apply({ ...NONE, toolbarPlace: 'panel' });
  assert.equal(attrs['data-ttg-toolbar-panel'], undefined);
  assert.equal(vars['--ttg-toolbar-h'], undefined);
});

test('toolbarPlace panel with blocked rectangles on the terminal side: no toolbar row there, the toolbar height stays 0', () => {
  const { win, vars, attrs } = fakeWin();
  const ph = createPanelHost({ win });
  ph.apply({ ...BOOK, toolbarPlace: 'panel', blocked: [{ x: 525, y: 0, width: 144, height: 82 }] });
  ph.attach(fakeManager(win), () => {});
  assert.equal(attrs['data-ttg-blocked'], '');
  assert.equal(vars['--ttg-toolbar-h'], '0px');
  assert.deepEqual(ph.echo.terminal, { x: 0, y: 82, width: 669, height: 389 });
  ph.apply({ ...BOOK, toolbarPlace: 'panel' });
  assert.equal(attrs['data-ttg-blocked'], undefined);
  assert.equal(vars['--ttg-toolbar-h'], '0px', 'still the row in the region');
});

test('the region leaves no trace: a hidden preview, a closed sidebar and Exposé are as they were when it goes', () => {
  const { win } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  m.sidebar.collapsed = true;
  m.pip.hidden = true;
  let unhides = 0;
  m.pip.setHidden = function (v) { unhides++; this.hidden = v; };
  ph.apply(BOOK);
  ph.attach(m, () => {});
  for (const p of ['preview', 'sidebar', 'expose', 'preview']) assert.equal(ph.show(p), true, p);
  assert.equal(unhides, 0, 'the preview is never un-hidden for the region');
  ph.apply(NONE);
  assert.equal(m.pip.hidden, true, 'still hidden');
  assert.equal(m.pip.placement, 'normal');
  assert.equal(m.sidebar.collapsed, true, 'the sidebar closed as before');
  assert.equal(m.expose.open, false, 'Exposé closed as before');
});

// The "Last used" panel: made on first show, hidden when another panel is shown or
// the region goes; refused by a manager that cannot make it.
test('lastUsed: shown, replaced, gone with the region', () => {
  const { win } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  const log = [];
  m.ensureLastUsedPanel = () => {
    m.lastUsedPanel ||= { shown: false, show() { this.shown = true; log.push('show'); }, hide() { if (this.shown) log.push('hide'); this.shown = false; }, regionResized() { log.push('resized'); } };
    return m.lastUsedPanel;
  };
  ph.apply(BOOK);
  ph.attach(m, () => {});
  assert.equal(m.lastUsedPanel, undefined, 'not made before it is asked for');
  assert.equal(ph.show('lastUsed'), true);
  assert.equal(ph.panel, 'lastUsed');
  assert.equal(m.lastUsedPanel.shown, true);
  assert.equal(m.sidebar.collapsed, true);
  assert.equal(m.expose.open, false);
  assert.equal(m.pip.placement, 'parked');
  ph.apply({ ...BOOK, panelRegion: { x: 0, y: 501, width: 669, height: 450 } });
  assert.ok(log.includes('resized'), 'a region resize reaches it');
  assert.equal(ph.show('expose'), true);
  assert.equal(m.lastUsedPanel.shown, false, 'one panel at a time');
  assert.equal(ph.show('lastUsed'), true);
  win.fire('tmuxtogo-sidebar-collapsed', { collapsed: false });
  assert.equal(ph.panel, 'sidebar');
  assert.equal(m.lastUsedPanel.shown, false, 'the sidebar opened by its own button replaces it');
  assert.equal(ph.show('lastUsed'), true);
  ph.apply(NONE);
  assert.equal(m.lastUsedPanel.shown, false, 'gone with the region');
  assert.equal(ph.panel, null);
  assert.equal(ph.show('lastUsed'), false, 'no region: false');
});

test('lastUsed: false from a manager without the panel', () => {
  const { win } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  ph.apply(BOOK);
  ph.attach(m, () => {});
  assert.equal(ph.show('lastUsed'), false);
  assert.equal(ph.panel, 'none');
});

test('toolbarHidden: the attribute and a zero toolbar height wherever the row would be, no row in the echo, all back when it goes', () => {
  const { win, vars, attrs } = fakeWin();
  const ph = createPanelHost({ win });
  ph.apply({ ...NONE, toolbarHidden: true });
  ph.attach(fakeManager(win), () => {});
  assert.equal(attrs['data-ttg-toolbar-hidden'], '');
  assert.equal(vars['--ttg-toolbar-h'], '0px');
  assert.equal(ph.echo.toolbar, null);
  assert.deepEqual(ph.echo.terminal, { x: 0, y: 0, width: 669, height: 951 }, 'the terminals take the row\'s height');
  ph.apply(NONE);
  assert.equal(attrs['data-ttg-toolbar-hidden'], undefined);
  assert.equal(vars['--ttg-toolbar-h'], undefined, 'back to index.html\'s 44px');
  assert.deepEqual(ph.echo.toolbar, { x: 0, y: 0, width: 669, height: 44 });
  // In the region (toolbarPlace panel): no row at the region's top, the panel whole.
  ph.apply({ ...BOOK, toolbarPlace: 'panel', toolbarHidden: true });
  assert.equal(attrs['data-ttg-toolbar-panel'], undefined);
  assert.equal(attrs['data-ttg-toolbar-hidden'], '');
  assert.deepEqual(ph.echo.panel, BOOK.panelRegion);
  assert.equal(vars['--ttg-toolbar-h'], '0px');
  ph.apply({ ...BOOK, toolbarPlace: 'panel' });
  assert.equal(attrs['data-ttg-toolbar-hidden'], undefined);
  assert.equal(vars['--ttg-toolbar-h'], '0px', 'the row in the region again');
  // With blocked rectangles the rule runs with no row.
  ph.apply({ ...NONE, toolbarHidden: true, blocked: [{ x: 585, y: 0, width: 84, height: 82 }] });
  assert.equal(vars['--ttg-toolbar-h'], '0px');
  assert.equal(ph.echo.terminal.y, 82, 'the terminal area starts under the camera');
  ph.apply(NONE);
  assert.equal(vars['--ttg-toolbar-h'], undefined);
});

test('panelOverlay: the panel moves to the rectangle, the terminals keep their insets, the panel is not re-entered', () => {
  const { win, vars } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  ph.apply(BOOK);
  ph.attach(m, () => {});
  ph.show('expose');
  const before = { ...vars };
  let reopened = 0;
  const open0 = m.expose.openOverlay.bind(m.expose);
  m.expose.openOverlay = () => { reopened++; open0(); };
  const close0 = m.expose.closeOverlay.bind(m.expose);
  m.expose.closeOverlay = () => { reopened++; close0(); };
  ph.apply({ ...BOOK, panelRegion: { x: 0, y: 0, width: 669, height: 471 }, panelOverlay: true });
  assert.equal(vars['--ttg-panel-y'], '0px');
  assert.equal(vars['--ttg-panel-h'], '471px');
  for (const s of ['top', 'right', 'bottom', 'left']) assert.equal(vars[`--ttg-host-inset-${s}`], before[`--ttg-host-inset-${s}`], s);
  assert.equal(ph.panel, 'expose');
  assert.equal(m.expose.open, true);
  ph.apply(BOOK);
  assert.equal(vars['--ttg-panel-y'], '481px');
  assert.equal(vars['--ttg-host-inset-bottom'], before['--ttg-host-inset-bottom']);
  assert.equal(reopened, 0, 'Exposé was never closed or reopened');
  assert.deepEqual(ph.echo.terminal, { x: 0, y: 44, width: 669, height: 427 });
});

test('item 227: a window pinned while the app writes the view does not bring Pinned back', () => {
  const { win } = fakeWin();
  const ph = createPanelHost({ win });
  const m = fakeManager(win);
  ph.apply(BOOK);
  ph.attach(m, () => {});
  ph.setViewWriter(true);
  win.fire('tmuxtogo-preview-wanted');
  assert.notEqual(ph.panel, 'preview');
  assert.notEqual(m.pip.placement, 'region');
  ph.setViewWriter(false);
  win.fire('tmuxtogo-preview-wanted');
  assert.equal(ph.panel, 'preview');
});
