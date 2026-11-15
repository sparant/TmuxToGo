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
        style: { setProperty: (k, v) => { vars[k] = v; } },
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
    openOverlay() { this.open = true; win.fire('webtmux-expose-open', { open: true }); },
    closeOverlay() { this.open = false; win.fire('webtmux-expose-open', { open: false }); },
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
  assert.equal(vars['--wt-host-inset-top'], '5px');
  assert.equal(vars['--wt-host-inset-bottom'], '34px');
  assert.equal(attrs['data-wt-panel-region'], undefined);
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
  assert.equal(vars['--wt-host-inset-bottom'], '480px');
  assert.equal(vars['--wt-panel-y'], '481px');
  assert.equal(attrs['data-wt-panel-region'], 'bottom');
  assert.equal(attrs['data-wt-panel'], 'none');
  assert.equal(body.children[0].id, 'wt-panel-host');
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
  assert.equal(attrs['data-wt-panel'], 'expose');
  assert.equal(ph.show('preview'), true);
  assert.equal(m.expose.open, false);
  assert.equal(m.pip.hidden, false, 'showing the preview un-hides it');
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
  win.fire('webtmux-sidebar-collapsed', { collapsed: false });
  assert.equal(ph.panel, 'sidebar');
  assert.equal(m.expose.open, false);
  // …and its toggle closes it: the region is empty.
  m.sidebar.collapsed = true;
  win.fire('webtmux-sidebar-collapsed', { collapsed: true });
  assert.equal(ph.panel, 'none');
  // A peek is not a placement.
  win.fire('webtmux-sidebar-collapsed', { collapsed: false, peek: true });
  assert.equal(ph.panel, 'none');
  // Exposé's own button.
  m.expose.openOverlay();
  assert.equal(ph.panel, 'expose');
  m.expose.closeOverlay();
  assert.equal(ph.panel, 'none');
  // A window added to the parked preview.
  win.fire('webtmux-preview-wanted');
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
  assert.equal(vars['--wt-panel-y'], '600px');
  ph.apply(NONE);
  assert.equal(ph.panel, null);
  assert.equal(attrs['data-wt-panel-region'], undefined);
  assert.equal(attrs['data-wt-panel'], undefined);
  assert.equal(vars['--wt-host-inset-bottom'], '0px');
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
  assert.equal(vars['--wt-panel-h'], '470px');
  win.innerHeight = 700;
  win.fire('resize');
  assert.equal(vars['--wt-panel-h'], '219px');
  assert.equal(vars['--wt-host-inset-bottom'], '229px');
});
