// The page never opens or closes the windows sidebar by writing `collapsed` itself where a
// native host's view may decide it (worklist item 177): the person's close and open go through
// the sidebar's dismissPanel / revealPanel / toggleCollapsed, which the view gate turns into the
// app's intents (view-gate.js), and the bridge's own applying runs inside gate.run
// (host-bridge.js). A close written directly was undone by the app's next view: the Windows
// sidebar came back after a pick (Find raised the keyboard, a new view) and flashed on a
// terminal tap. Every other write carries a `// view-gate:` comment saying why it may stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../resources/js/', import.meta.url));
const APPLIER = new Set(['host-bridge.js']);   // applies the view inside gate.run

function files(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== 'vendor') out.push(...files(p)); } else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

// A write of the sidebar's `collapsed`: `this.collapsed =` inside sidebar.js, or
// `<sb|sidebar|host>.collapsed =` anywhere (sidebar-copy's host is the sidebar).
export function sidebarWrites(name, src) {
  const out = [];
  src.split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    const own = name.endsWith('components/sidebar.js') && /\bthis\.collapsed\s*=(?!=)/.test(code);
    const other = /\b(?:sb|sidebar|host)\.collapsed\s*=(?!=)/.test(code);
    if ((own || other) && !/\/\/ view-gate: /.test(line)) out.push(`${name}:${i + 1}: ${line.trim()}`);
  });
  return out;
}

test('the guard fires on a direct write and stays quiet on a gated method or a marked one', () => {
  assert.equal(sidebarWrites('components/sidebar.js', '    this.collapsed = true;').length, 1);
  assert.equal(sidebarWrites('split-manager.js', '    if (x) sb.collapsed = true;').length, 1);
  assert.equal(sidebarWrites('components/sidebar-copy.js', '      this.host.collapsed = true;').length, 1);
  assert.equal(sidebarWrites('components/sidebar.js', '    this.collapsed = true;   // view-gate: dismissPanel is gated').length, 0);
  assert.equal(sidebarWrites('split-manager.js', '    sb.dismissPanel();').length, 0);
  assert.equal(sidebarWrites('split-manager.js', '    if (sb.collapsed === true) x();').length, 0);
  assert.equal(sidebarWrites('split-manager.js', '    this.toolbar.collapsed = !!this.sidebar?.collapsed;').length, 0);
});

test('no page module opens or closes the sidebar outside the gate', () => {
  const found = [];
  for (const p of files(ROOT)) {
    const name = relative(ROOT, p).split('\\').join('/');
    if (APPLIER.has(name)) continue;
    found.push(...sidebarWrites(name, readFileSync(p, 'utf8')));
  }
  assert.deepEqual(found, [], 'use sidebar.dismissPanel() / revealPanel() (gated), or say why with // view-gate:');
});

test('Exposé tells a host of a pick made in the panel region, on every pick path (item 226)', () => {
  const src = readFileSync(join(ROOT, 'components/expose-overlay.js'), 'utf8');
  const body = src.slice(src.indexOf('  _selectWindow('), src.indexOf('// ---- scrubbing the compact tiles'));
  assert.equal((body.match(/this\.regionPicked\(\)/g) || []).length, 2);
});

// ---- worklist item 102 R1: Exposé, the preview and placements while the app writes the view ----

import { createPanelHost } from '../resources/js/panel-host.js';
import { createViewGate, wrapLastUsed } from '../resources/js/view-gate.js';

const src = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const BOOK = { insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: { x: 0, y: 481, width: 669, height: 470 }, hinge: { x: 0, y: 471, width: 669, height: 10 } };
const NONE = { ...BOOK, panelRegion: null, hinge: null };

function world() {
  const listeners = {};
  const win = {
    innerWidth: 669, innerHeight: 951,
    document: { body: { appendChild() {} }, createElement: () => ({}), documentElement: { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {} } },
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    fire: (t, detail) => { for (const fn of listeners[t] || []) fn({ detail }); },
  };
  const log = [];
  const sidebar = { collapsed: true, region: false, _peeking: false, section: null, setSection(s) { log.push(['setSection', s]); this.section = s; } };
  const expose = {
    open: false, region: false,
    openOverlay() { log.push(['expose.open']); this.open = true; },
    closeOverlay() { log.push(['expose.close']); this.open = false; },
  };
  const pip = { placement: 'normal', regionResized() {}, setViewWriter() {} };
  return { win, log, m: { sidebar, expose, pip } };
}

test('a view writer: the page\'s own sidebar and Exposé events move no panel', () => {
  const { win, m, log } = world();
  const ph = createPanelHost({ win });
  ph.apply(BOOK);
  ph.attach(m, () => {});
  ph.setViewWriter(true);
  log.length = 0;
  m.sidebar.collapsed = false;
  win.fire('tmuxtogo-sidebar-collapsed', { collapsed: false });
  assert.equal(ph.panel, 'none');
  m.sidebar.collapsed = true;
  win.fire('tmuxtogo-expose-open', { open: true });
  assert.equal(ph.panel, 'none');
  assert.deepEqual(log, [], 'nothing was placed');
  assert.equal(m.pip.placement, 'parked');
  // Without a writer the same events still follow the person (desktop, non-writing host).
  ph.setViewWriter(false);
  win.fire('tmuxtogo-expose-open', { open: true });
  assert.equal(ph.panel, 'expose');
});

test('a view writer: the region coming adopts what is up, going restores nothing', () => {
  const { win, m, log } = world();
  const ph = createPanelHost({ win });
  ph.setViewWriter(true);
  m.sidebar.collapsed = false;          // the view has the sidebar open
  m.expose.open = false;
  ph.attach(m, () => {});
  ph.apply(BOOK);                       // the region comes
  assert.equal(ph.panel, 'sidebar');
  assert.equal(m.sidebar.collapsed, false, 'enter() did not collapse it');
  assert.deepEqual(log, []);
  assert.equal(m.pip.placement, 'parked');
  m.sidebar.collapsed = true;           // the view closed it while the region was up
  m.expose.open = true;                 // ...and opened Exposé
  ph.apply(NONE);                       // the region goes
  assert.equal(m.sidebar.collapsed, true, 'leave() did not restore the sidebar');
  assert.equal(m.expose.open, true, 'leave() did not close or reopen Exposé');
  assert.deepEqual(log, []);
  assert.equal(m.pip.placement, 'normal');
});

test('without a view writer the region still collapses and restores as before', () => {
  const { win, m } = world();
  const ph = createPanelHost({ win });
  m.sidebar.collapsed = false;
  ph.attach(m, () => {});
  ph.apply(BOOK);
  assert.equal(m.sidebar.collapsed, true);
  ph.apply(NONE);
  assert.equal(m.sidebar.collapsed, false);
});

test('the preview: adding a window and a cross-tab restore leave the hidden flag to the view writer', () => {
  const s = src('components/pip-overlay.js');
  const add = s.slice(s.indexOf('  addWindow(id,'), s.indexOf('  // Asked for while parked'));
  assert.match(add, /if \(!this\._viewWriter\) this\._hidden = false;/);
  const adopt = s.slice(s.indexOf('  _applyPersisted(pip)'), s.indexOf('  // Reserve edge space'));
  assert.match(adopt, /const hidden = this\._viewWriter \? this\._hidden : !!\(pip && pip\.hidden\);/);
  // The only writes of the hidden flag: the constructor, addWindow (guarded) and setHidden (gated).
  const writes = s.split('\n').filter((l) => /this\._hidden\s*=(?!=)/.test(l.replace(/\/\/.*$/, '')));
  assert.equal(writes.length, 3, writes.join('\n'));
  const bridge = src('host-bridge.js');
  assert.match(bridge, /manager\.pip\?\.setViewWriter\?\.\(true\)/);
});

test('placement is written only by the panel host, each write marked or following a gated show', () => {
  const found = [];
  for (const p of files(ROOT)) {
    const name = relative(ROOT, p).split('\\').join('/');
    src(name).split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      if (/\b(?:pip|this\.pip|manager\.pip)\.placement\s*=(?!=)/.test(code) && name !== 'panel-host.js') found.push(`${name}:${i + 1}`);
    });
  }
  assert.deepEqual(found, []);
});

test('Last used: every self-hide (Escape, pick, scrim, bar click, Exposé opening) goes through hide(), which the gate wraps', () => {
  const s = src('components/last-used-panel.js');
  const code = s.replace(/^\s*\/\/.*$/gm, '');
  // `active` goes false in the constructor and in hide() itself, nowhere else.
  assert.equal((code.match(/this\.active\s*=\s*false/g) || []).length, 2);
  assert.ok(code.lastIndexOf('this.active = false') > code.indexOf('  hide() {'));
  assert.ok(code.indexOf('this.active = false') < code.indexOf('  show(overlay'));
  // The self-closing paths call this.hide(): Escape, Exposé-open, bar click, pick, the scrim.
  assert.match(code, /e\.key !== 'Escape'[\s\S]{0,120}this\.hide\(\);/);
  assert.match(code, /const expose = \(e\) => \{ if \(e\?\.detail\?\.open\) this\.hide\(\); \}/);
  assert.match(code, /_onBarClick[\s\S]{0,400}this\.hide\(\);/);
  assert.match(code, /if \(this\.overlayOpen\) this\.hide\(\);/);
  assert.match(code, /class="scrim"[^\n]*@click=\$\{\(\) => this\.hide\(\)\}/);
  // And the wrapped hide turns an overlay's close into the app's intent, while the view is written.
  const posts = [];
  const gate = createViewGate({ post: (m) => posts.push(m) });
  const lu = { overlayOpen: true, hidden: 0, hide() { this.hidden++; }, showOverlay() {} };
  wrapLastUsed(gate, { lastUsedPanel: lu });
  gate.setWriter(true, 4);
  // Each path, as the real handlers call it: through the instance.
  const paths = {
    escape: () => lu.hide(), scrim: () => lu.hide(), barClick: () => lu.hide(), pick: () => lu.hide(), exposeOpen: () => lu.hide(),
  };
  for (const run of Object.values(paths)) run();
  assert.equal(lu.hidden, 0, 'nothing closed by the page');
  assert.deepEqual(posts.map((p) => [p.intent, p.panel, p.rev]), Array(5).fill(['closePanel', 'lastUsed', 4]));
  // The bridge applying the view closes it for real.
  gate.run(() => lu.hide());
  assert.equal(lu.hidden, 1);
  // No writer (desktop): the page closes it itself, no intent.
  const g2 = createViewGate({ post: (m) => posts.push(m) });
  const lu2 = { overlayOpen: true, hidden: 0, hide() { this.hidden++; } };
  wrapLastUsed(g2, { lastUsedPanel: lu2 });
  const n = posts.length;
  lu2.hide();
  assert.equal(lu2.hidden, 1);
  assert.equal(posts.length, n);
});

test('the legacy toggleSidebar / setSidebar commands and the sidebar\'s setSection run only inside gate.run', () => {
  const b = src('host-bridge.js');
  // The bridge command wraps runCommand in gate.run; runCommand has no other caller than
  // command() and the view's own steps (inside gate.run).
  assert.match(b, /command\(name, args\) \{\s*return gate\.run\(\(\) => bridge\.runCommand\(name, args\)\);/);
  const callers = b.split('\n').filter((l) => /\bbridge\.runCommand\(|\.runCommand\(/.test(l.replace(/\/\/.*$/, '')));
  assert.equal(callers.length, 5, callers.join('\n'));   // command(), and four inside applyView's gate.run (the tools tray too)
  // sidebar.js has no placement of its own: setSection is a bare setter, called by the bridge
  // (above) and the panel host (after a gated show, or not at all under a writer).
  const sidebar = src('components/sidebar.js');
  assert.match(sidebar, /setSection\(section\) \{ this\.section = normalizeSection\(section\); \}/);
  const callersOf = [];
  for (const p of files(ROOT)) {
    const name = relative(ROOT, p).split('\\').join('/');
    if (/\.setSection\??\.?\(/.test(src(name).replace(/\/\/.*$/gm, ''))) callersOf.push(name);
  }
  assert.deepEqual(callersOf.sort(), ['host-bridge.js', 'panel-host.js']);
});

test('the toolbar tray is put out or back only through _toggleTools (gated: toolsTray intent)', () => {
  // toolbar.js's own writes of toolsOpen are folds that follow the host's profile, or the find
  // field's own open; everything else goes through the gated _toggleTools.
  const found = [];
  for (const p of files(ROOT)) {
    const name = relative(ROOT, p).split('\\').join('/');
    if (APPLIER.has(name)) continue;
    readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      if (/\.toolsOpen\s*=(?!=)/.test(code) && !name.endsWith('components/toolbar.js')) found.push(`${name}:${i + 1}`);
    });
  }
  assert.deepEqual(found, [], 'use toolbar._toggleTools() (gated)');
  const gate = readFileSync(join(ROOT, 'view-gate.js'), 'utf8');
  assert.match(gate, /wrap\(tb, '_toggleTools'/);
});
