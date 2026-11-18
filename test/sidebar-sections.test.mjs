// The windows sidebar as one section (resources/js/sidebar-sections.js; the bridge's
// part in host-bridge.js, the region's in panel-host.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capturesEmpty, CAPTURES_TITLE, normalizeSection, showsPart, sectionTitle, sectionState, toggleAction, regionSection, SECTIONS } from '../resources/js/sidebar-sections.js';
import { createHostBridge, FEATURES, COMMANDS, PANELS } from '../resources/js/host-bridge.js';
import { panelState } from '../resources/js/panel-region.js';

test('sections: names, parts, titles, state', () => {
  assert.deepEqual(SECTIONS, ['windows', 'marks', 'clipboard']);
  assert.equal(normalizeSection('marks'), 'marks');
  for (const v of [undefined, null, 'all', 'sidebar', 3]) assert.equal(normalizeSection(v), null);
  for (const part of ['windows', 'marks', 'clipboard', 'view']) assert.equal(showsPart(null, part), true, `everything: ${part}`);
  assert.equal(showsPart('marks', 'marks'), true);
  assert.equal(showsPart('marks', 'windows'), false);
  assert.equal(showsPart('marks', 'clipboard'), false);
  assert.equal(showsPart('windows', 'view'), false, 'the side|bottom switch only with everything');
  assert.deepEqual([null, 'windows', 'marks', 'clipboard'].map(sectionTitle), ['Windows', 'Windows', 'Captures', 'Clipboard']);
  assert.equal(sectionState(false, 'marks'), null);
  assert.equal(sectionState(true, null), 'all');
  assert.equal(sectionState(true, 'clipboard'), 'clipboard');
  assert.equal(toggleAction(false, null, 'marks'), 'open');
  assert.equal(toggleAction(true, 'marks', 'marks'), 'close');
  assert.equal(toggleAction(true, null, 'marks'), 'switch');
  assert.equal(toggleAction(true, 'windows', 'clipboard'), 'switch');
  assert.equal(regionSection('sidebar'), null);
  assert.equal(regionSection('clipboard'), 'clipboard');
  assert.equal(panelState(true, 'marks'), 'marks');
  assert.equal(panelState(true, 'sidebar'), 'sidebar');
  assert.ok(FEATURES.includes('sidebarSections'));
  assert.ok(COMMANDS.includes('setSidebar'));
  for (const s of SECTIONS) assert.ok(PANELS.includes(s));
});

// A page with a sidebar that has sections.
function page() {
  const toolbar = { collapsed: true, linkState: 'live', updateComplete: Promise.resolve(true) };
  const sidebar = {
    collapsed: true, section: null,
    setSection(s) { this.section = normalizeSection(s); },
    toggleCollapsed() { this.collapsed = !this.collapsed; if (this.collapsed) this.section = null; toolbar.collapsed = this.collapsed; },
  };
  return { manager: { toolbar, sidebar }, sidebar };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const attach = async () => {
  const msgs = [];
  const p = page();
  const b = createHostBridge({ handler: { postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }, schedule: (fn) => setTimeout(fn, 0) });
  b.attach(p.manager);
  await tick();
  return { b, msgs, ...p };
};

test('toggleSidebar({ section }): opens on it, switches, closes on the same one', async () => {
  const { b, sidebar } = await attach();
  assert.equal(b.command('toggleSidebar', { section: 'marks' }), true);
  assert.deepEqual([sidebar.collapsed, sidebar.section], [false, 'marks']);
  assert.equal(b.getState().sidebarSection, 'marks');
  assert.equal(b.command('toggleSidebar', { section: 'clipboard' }), true);
  assert.deepEqual([sidebar.collapsed, sidebar.section], [false, 'clipboard'], 'switched, still open');
  assert.equal(b.command('toggleSidebar', { section: 'clipboard' }), true);
  assert.equal(sidebar.collapsed, true, 'the same one closes it');
  assert.equal(b.getState().sidebarSection, null);
  assert.equal(b.command('toggleSidebar', { section: 'bogus' }), false);
  assert.equal(b.command('toggleSidebar', 'marks'), false);
  // Without an argument: everything, as before.
  assert.equal(b.command('toggleSidebar'), true);
  assert.deepEqual([sidebar.collapsed, sidebar.section], [false, null]);
  assert.equal(b.getState().sidebarSection, 'all');
});

test('setSidebar({ open, section }): explicit, idempotent', async () => {
  const { b, sidebar } = await attach();
  assert.equal(b.command('setSidebar', { open: true, section: 'windows' }), true);
  assert.deepEqual([sidebar.collapsed, sidebar.section], [false, 'windows']);
  assert.equal(b.command('setSidebar', { open: true, section: 'windows' }), true);
  assert.equal(sidebar.collapsed, false, 'already open: stays');
  assert.equal(b.command('setSidebar', { open: true, section: 'marks' }), true);
  assert.equal(sidebar.section, 'marks');
  assert.equal(b.command('setSidebar', { open: false }), true);
  assert.equal(sidebar.collapsed, true);
  assert.equal(b.command('setSidebar', { open: false }), true, 'already closed');
  assert.equal(b.command('setSidebar', { open: true }), true);
  assert.equal(sidebar.section, null, 'no section: everything');
  for (const bad of [undefined, true, {}, { open: 'yes' }, { open: true, section: 'x' }]) assert.equal(b.command('setSidebar', bad), false, JSON.stringify(bad));
});

test('a peek (the panel shown a moment after a copy or a mark) is not open: setSidebar opens it for real, or shuts it', async () => {
  const { b, sidebar } = await attach();
  // A peek: on screen, not open for real; toggleCollapsed promotes it.
  Object.assign(sidebar, { collapsed: false, _peeking: true });
  sidebar.toggleCollapsed = function () { if (this._peeking) { this._peeking = false; return; } this.collapsed = !this.collapsed; if (this.collapsed) this.section = null; };
  assert.equal(b.command('setSidebar', { open: false }), true);
  assert.equal(sidebar.collapsed, true, 'shut, not promoted');
  Object.assign(sidebar, { collapsed: false, _peeking: true });
  assert.equal(b.command('setSidebar', { open: true, section: 'marks' }), true);
  assert.deepEqual([sidebar.collapsed, sidebar._peeking, sidebar.section], [false, false, 'marks'], 'promoted to a real opening on marks');
  Object.assign(sidebar, { collapsed: false, _peeking: true, section: null });
  assert.equal(b.command('toggleSidebar', { section: 'clipboard' }), true);
  assert.deepEqual([sidebar.collapsed, sidebar._peeking, sidebar.section], [false, false, 'clipboard'], 'the toggle opens it for real');
});

test('the marks section alone is Captures: heading and empty state, touch names the reader\'s ⚑', () => {
  assert.equal(CAPTURES_TITLE, 'Captures');
  const touch = capturesEmpty(true), desk = capturesEmpty(false);
  for (const t of [touch, desk]) {
    assert.match(t, /^No captures yet\./);
    assert.match(t, /Capture copies/, 'how to capture');
    assert.match(t, /Mark/, 'Mark is in the selection menu');
    assert.match(t, /scrollback reader \(≣\)/);
    assert.match(t, /⚑/, 'how to mark');
  }
  assert.doesNotMatch(touch, /Ctrl|Alt|⌃|⌥/, 'no keyboard chord on touch');
  assert.match(desk, /Ctrl\+Alt\+M/);
});
