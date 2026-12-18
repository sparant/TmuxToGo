// Full-screen panels on a phone-sized screen (host bridge profile field panelFull;
// resources/js/full-panels.js, the bridge's part in resources/js/host-bridge.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelFull, fullKeyTarget, pinnedKeyAction, fullPanelsEnd, textKeys, FULL_FEATURE } from '../resources/js/full-panels.js';
import { sidebarForced, showsToggleHint, showsPlacementSwitches } from '../resources/js/hosted-sidebar.js';
import { normalizeProfile, createHostBridge, FEATURES, readState } from '../resources/js/host-bridge.js';

const FULL = normalizeProfile({ toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], sidebar: 'floating', panelFull: true });

test('panelFull: only exactly true, and never in a panel region', () => {
  assert.equal(normalizeProfile({}).panelFull, false);
  for (const v of [1, 'true', {}, null]) assert.equal(normalizeProfile({ panelFull: v }).panelFull, false, String(v));
  assert.equal(normalizeProfile({ panelFull: true }).panelFull, true);
  assert.equal(panelFull(null), false);
  assert.equal(panelFull(normalizeProfile({})), false);
  assert.equal(panelFull(FULL), true);
  assert.equal(panelFull(FULL, true), false, 'in the region the panel fills the region as before');
  assert.ok(FEATURES.includes(FULL_FEATURE) && FULL_FEATURE === 'panelFull');
});

test('panelFull forces float and auto-hide, hides the switches and the hint (outside the region)', () => {
  const noSidebarField = normalizeProfile({ panelFull: true });
  assert.equal(sidebarForced(noSidebarField), true, 'even without sidebar: floating');
  assert.equal(sidebarForced(noSidebarField, true), false);
  assert.equal(showsToggleHint(noSidebarField), false);
  assert.equal(showsPlacementSwitches(noSidebarField), false);
  assert.equal(showsPlacementSwitches(normalizeProfile({})), true, 'without it: as before');
});

test('fullKeyTarget: the open panel takes host keys, chords pass', () => {
  const k = (key, o = {}) => ({ key, ctrlKey: false, altKey: false, ...o });
  assert.equal(fullKeyTarget({}, k('a')), null, 'nothing open');
  assert.equal(fullKeyTarget({ sidebarOpen: true }, k('ArrowDown')), 'sidebar');
  assert.equal(fullKeyTarget({ pinnedOpen: true }, k('Escape')), 'pinned');
  assert.equal(fullKeyTarget({ sidebarOpen: true, pinnedOpen: true }, k('x')), 'sidebar');
  assert.equal(fullKeyTarget({ sidebarOpen: true }, k('w', { ctrlKey: true, altKey: true })), null, '⌃⌥ chords reach the chord handler');
  assert.equal(fullKeyTarget({ sidebarOpen: true }, k('c', { ctrlKey: true })), 'sidebar');
  assert.equal(fullKeyTarget({ sidebarOpen: true }, null), null);
  assert.equal(pinnedKeyAction({ key: 'Escape' }), 'close');
  assert.equal(pinnedKeyAction({ key: 'a' }), 'ignore');
});

test('fullPanelsEnd: the field going or a region coming', () => {
  assert.equal(fullPanelsEnd(false, normalizeProfile({})), false, 'was not on');
  assert.equal(fullPanelsEnd(true, FULL), false, 'still on (a rotation)');
  assert.equal(fullPanelsEnd(true, normalizeProfile({})), true, 'the field went');
  assert.equal(fullPanelsEnd(true, normalizeProfile({ panelFull: true, panelRegion: { x: 0, y: 300, width: 400, height: 300 } })), true, 'a region came');
});

test('textKeys: one key per typable character, bounded', () => {
  assert.deepEqual(textKeys('ab c'), ['a', 'b', ' ', 'c']);
  assert.deepEqual(textKeys('a\nb\u007f'), ['a', 'b']);
  assert.deepEqual(textKeys(42), []);
  assert.equal(textKeys('x'.repeat(100), 10).length, 10);
});

// ---- the bridge -----------------------------------------------------------------

const tick = () => new Promise((r) => setTimeout(r, 0));
function recorder() { const msgs = []; return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }; }

// A page with a sidebar and a preview that know the full-screen mode, enough for the
// bridge: the sidebar's hostKey records keys; the preview's setFullOpen its opening.
function fullPage({ pinned = 2 } = {}) {
  const calls = [];
  const toolbar = { collapsed: true, previewCount: pinned, previewHidden: false, linkState: 'live', updateComplete: Promise.resolve(true) };
  const pip = {
    count: pinned, full: false, placement: 'normal', _open: false, hiddenFlag: false,
    get fullOpen() { return this.full && this.placement === 'normal' && this._open; },
    setFullOpen(on) {
      if (!(this.full && this.placement === 'normal')) return false;
      if (on && !this.count) return false;
      this._open = !!on; calls.push(`full=${this._open}`);
      toolbar.previewHidden = !this._open;
      return true;
    },
    setHidden(h) { this.hiddenFlag = !!h; calls.push(`hidden=${!!h}`); },
  };
  const sidebar = {
    collapsed: true, hostProfile: null,
    get full() { return this.hostProfile?.panelFull === true; },
    toggleCollapsed() { this.collapsed = !this.collapsed; toolbar.collapsed = this.collapsed; },
    hostKey(init) { calls.push(`key:${init.key}`); if (init.key === 'Escape') this.dismissDiscard(); return true; },
    dismissDiscard() { calls.push('dismiss'); this.collapsed = true; toolbar.collapsed = true; },
  };
  const typed = [];
  const view = { sendInput() {}, terminal: { input: (t) => typed.push(t) } };
  const manager = { toolbar, sidebar, pip, focusedView: view };
  return { manager, calls, typed, toolbar };
}
const keysIn = { key: (m, ev) => { m.__keys = (m.__keys || []).concat(ev.key); return true; }, target: () => 'terminal' };
const attach = async (profile, page = fullPage()) => {
  const h = recorder();
  const b = createHostBridge({ handler: h, schedule: (fn) => setTimeout(fn, 0), init: { v: 1, profile }, input: keysIn });
  b.attach(page.manager);
  await tick();
  return { h, b, ...page };
};

test('bridge: hello lists panelFull; the field reaches the preview and is echoed', async () => {
  const { h, manager } = await attach({ panelFull: true });
  assert.ok(h.msgs[0].features.includes('panelFull'));
  assert.equal(h.msgs[0].profile.panelFull, true);
  assert.equal(manager.pip.full, true);
});

test('bridge: setPreviewShown opens and closes the full-screen grid, the shared hidden flag untouched', async () => {
  const { b, manager, calls } = await attach({ panelFull: true });
  assert.equal(b.command('setPreviewShown', true), true);
  assert.equal(manager.pip.fullOpen, true);
  assert.equal(readState(manager).previewHidden, false, 'open: not hidden to the host');
  assert.equal(b.command('setPreviewShown', false), true);
  assert.equal(manager.pip.fullOpen, false);
  assert.equal(readState(manager).previewHidden, true, 'closed: hidden to the host (its button is off)');
  assert.ok(!calls.some((c) => c.startsWith('hidden=')), 'the hidden flag was never written');
  const empty = await attach({ panelFull: true }, fullPage({ pinned: 0 }));
  assert.equal(empty.b.command('setPreviewShown', true), false, 'nothing pinned: false, as before');
});

test('bridge: without panelFull setPreviewShown writes the hidden flag as before', async () => {
  const { b, calls, manager } = await attach({});
  assert.equal(manager.pip.full, false);
  assert.equal(b.command('setPreviewShown', false), true);
  assert.deepEqual(calls, ['hidden=true']);
});

test('bridge: host keys and text go to the open full-screen panel, not the covered terminal', async () => {
  const { b, manager, calls, typed } = await attach({ panelFull: true, hostInput: true });
  manager.sidebar.hostProfile = { panelFull: true };
  // Nothing open: the terminal's.
  assert.equal(b.command('key', { key: 'a' }), true);
  assert.deepEqual(manager.__keys, ['a']);
  assert.equal(b.command('text', 'ls'), true);
  assert.deepEqual(typed, ['ls']);
  // The windows list open: its keys, its type-ahead.
  b.command('toggleSidebar');
  assert.equal(b.command('key', { key: 'ArrowDown' }), true);
  assert.equal(b.command('text', 'ed'), true);
  assert.deepEqual(calls.filter((c) => c.startsWith('key:')), ['key:ArrowDown', 'key:e', 'key:d']);
  assert.deepEqual(typed, ['ls'], 'nothing typed into the terminal');
  assert.deepEqual(manager.__keys, ['a']);
  // A chord still goes the usual way.
  assert.equal(b.command('key', { key: 'w', ctrl: true, alt: true }), true);
  assert.deepEqual(manager.__keys, ['a', 'w']);
  // Escape closes it.
  b.command('key', { key: 'Escape' });
  assert.equal(manager.sidebar.collapsed, true);
  // The pinned grid open: Escape closes it, other keys and text are swallowed.
  b.command('setPreviewShown', true);
  assert.equal(b.command('key', { key: 'x' }), true);
  assert.equal(b.command('text', 'zz'), true);
  assert.deepEqual(typed, ['ls']);
  assert.deepEqual(manager.__keys, ['a', 'w']);
  b.command('key', { key: 'Escape' });
  assert.equal(manager.pip.fullOpen, false);
});

test('bridge: a region coming or the field going closes what is open first', async () => {
  const { b, manager, calls } = await attach({ panelFull: true });
  manager.sidebar.hostProfile = { panelFull: true };
  b.command('setPreviewShown', true);
  b.command('toggleSidebar');
  assert.equal(manager.sidebar.collapsed, false);
  b.setProfile({ panelFull: true, toolbar: 'recents' });   // a rotation: stays
  assert.equal(manager.pip.fullOpen, true);
  assert.equal(manager.sidebar.collapsed, false);
  b.setProfile({ panelFull: true, panelRegion: { x: 0, y: 300, width: 400, height: 300 } });
  assert.equal(manager.sidebar.collapsed, true, 'the sidebar closed before the region saw it');
  assert.ok(calls.includes('dismiss'));
  assert.equal(manager.pip.full, true, 'the field is still there…');
  assert.equal(manager.pip._open, false, '…but the grid was closed');
});

// ---- the full-screen box ------------------------------------------------------------
import { fullBox, containerOffset, fullBoxInputs } from '../resources/js/full-panels.js';

test('fullBox: the layout size inside the profile insets', () => {
  assert.deepEqual(fullBox({ width: 382, height: 678 }), { x: 0, y: 0, width: 382, height: 678 });
  assert.deepEqual(fullBox({ width: 382, height: 678, insets: { bottom: 300 } }), { x: 0, y: 0, width: 382, height: 378 }, 'the keyboard up');
  assert.deepEqual(fullBox({ width: 400, height: 600, insets: { left: 10, right: 20, top: -5, bottom: 'x' } }), { x: 10, y: 0, width: 370, height: 600 });
});

test('fullBox: kept off blocked rectangles from the nearer edge', () => {
  // The closed Duo with its side bar swiped away: the housing below the recents row.
  assert.deepEqual(fullBox({ width: 466, height: 678, blocked: [{ x: 382, y: 44, width: 84, height: 38 }] }), { x: 0, y: 82, width: 466, height: 596 });
  // Landscape-right: the housing at the bottom right.
  assert.deepEqual(fullBox({ width: 678, height: 466, blocked: [{ x: 594, y: 384, width: 84, height: 82 }] }), { x: 0, y: 0, width: 678, height: 384 });
  // Beside the box (inside a side inset) or already outside: nothing.
  assert.deepEqual(fullBox({ width: 466, height: 678, insets: { right: 84 }, blocked: [{ x: 382, y: 0, width: 84, height: 82 }] }), { x: 0, y: 0, width: 382, height: 678 });
  assert.deepEqual(fullBox({ width: 466, height: 678, blocked: [null, { x: 1, y: 1, width: 0, height: 9 }] }), { x: 0, y: 0, width: 466, height: 678 });
});

test('containerOffset: the nearest positioned ancestor, in document coordinates', () => {
  const el = (tag, position, extra = {}) => ({ nodeType: 1, tagName: tag, position, offsetLeft: 0, offsetTop: 0, offsetParent: null, parentElement: null, ...extra });
  const html = el('HTML', 'static');
  const body = el('BODY', 'static', { parentElement: html });
  const app = el('DIV', 'static', { parentElement: body });
  const style = (e) => ({ position: e.position, borderLeftWidth: e.bl || '0px', borderTopWidth: e.bt || '0px' });
  assert.deepEqual(containerOffset(app, style), { x: 0, y: 0, w: null, h: null }, 'none positioned: the initial containing block');
  const pos = el('DIV', 'relative', { parentElement: body, offsetLeft: 30, offsetTop: 44, bl: '1px', bt: '2px', clientWidth: 300, clientHeight: 500 });
  const inner = el('DIV', 'static', { parentElement: pos });
  assert.deepEqual(containerOffset(inner, style), { x: 31, y: 46, w: 300, h: 500 });
  assert.deepEqual(containerOffset(null, style), { x: 0, y: 0, w: null, h: null });
});

test('fullBoxInputs: what the bridge put on the root', () => {
  const vars = { '--ttg-full-inset-bottom': '300px' };
  const doc = { documentElement: { clientWidth: 382, clientHeight: 678, style: { getPropertyValue: (k) => vars[k] || '' },
    getAttribute: () => '[{"x":382,"y":44,"width":84,"height":38}]' } };
  const i = fullBoxInputs(doc);
  assert.equal(i.width, 382);
  assert.equal(i.insets.bottom, 300);
  assert.equal(i.blocked.length, 1);
});

// Full screen (the iPhone app's floating group, panelClear): the island over the box's top edge
// cuts the box back below it, as a camera housing does.
test('fullBox: full screen\'s cut-outs (panelClear) cut the box from the edge that loses least', () => {
  const island = { x: 133, y: 11, width: 126, height: 37 };
  assert.deepEqual(fullBox({ width: 393, height: 852, clear: [island] }), { x: 0, y: 48, width: 393, height: 804 }, 'portrait: below the island');
  const side = { x: 11, y: 133, width: 37, height: 126 };
  assert.deepEqual(fullBox({ width: 852, height: 393, clear: [side] }), { x: 48, y: 0, width: 804, height: 393 }, 'landscape: beside it');
  const right = { x: 804, y: 133, width: 37, height: 126 };
  assert.deepEqual(fullBox({ width: 852, height: 393, clear: [right] }), { x: 0, y: 0, width: 804, height: 393 });
  // blocked keeps its top-or-bottom rule (a housing in the strip), unchanged by the new field.
  assert.deepEqual(fullBox({ width: 852, height: 393, blocked: [side] }), fullBox({ width: 852, height: 393, blocked: [side], clear: [] }));
  assert.deepEqual(fullBox({ width: 393, height: 852 }), { x: 0, y: 0, width: 393, height: 852 }, 'none: the whole box');
});

test('fullBoxInputs: full screen\'s cut-outs from data-ttg-full-clear', () => {
  const attrs = { 'data-ttg-full-clear': '[{"x":133,"y":11,"width":126,"height":37}]' };
  const doc = { documentElement: { clientWidth: 393, clientHeight: 852, style: { getPropertyValue: () => '' }, getAttribute: (k) => attrs[k] || null } };
  const i = fullBoxInputs(doc);
  assert.equal(i.clear.length, 1);
  assert.deepEqual(i.blocked, []);
});

// ---- FullPlacer: placed at once, on the next two frames, and on each event ------------
import { FullPlacer, SETTLE_FRAMES } from '../resources/js/full-panels.js';

test('FullPlacer: places at once and on the next two frames, then on events; stop removes all', () => {
  const listeners = new Map();
  const frames = [];
  const doc = { visibilityState: 'visible', documentElement: {}, addEventListener: (t, f) => listeners.set(`doc:${t}`, f), removeEventListener: (t) => listeners.delete(`doc:${t}`) };
  const win = {
    document: doc,
    addEventListener: (t, f) => listeners.set(t, f), removeEventListener: (t) => listeners.delete(t),
    requestAnimationFrame: (f) => { frames.push(f); return frames.length; }, cancelAnimationFrame: () => {},
  };
  let n = 0;
  const p = new FullPlacer(() => { n++; }, win);
  p.start();
  assert.equal(n, 1, 'at once');
  while (frames.length) frames.shift()();
  assert.equal(n, 1 + SETTLE_FRAMES, 'and on the next two frames');
  for (const t of ['resize', 'tmuxtogo-full-layout', 'transitionend', 'doc:visibilitychange']) listeners.get(t)();
  assert.equal(n, 1 + SETTLE_FRAMES + 4);
  p.stop();
  assert.equal([...listeners.keys()].length, 0, 'every listener removed');
});

test('fullPad: a full-screen panel covers the box, the cut-outs become its padding', async () => {
  const { fullPad } = await import('../resources/js/full-panels.js');
  const island = { x: 133, y: 11, width: 126, height: 37 };
  assert.deepEqual(fullPad({ width: 393, height: 852, clear: [island] }),
    { box: { x: 0, y: 0, width: 393, height: 852 }, pad: { top: 48, left: 0, bottom: 0, right: 0 } }, 'portrait: padded below the island');
  const side = { x: 11, y: 133, width: 37, height: 126 };
  assert.deepEqual(fullPad({ width: 852, height: 393, clear: [side] }).pad, { top: 0, left: 48, bottom: 0, right: 0 }, 'landscape: beside it');
  // A blocked rectangle (a camera housing) still cuts the box itself; no padding.
  assert.deepEqual(fullPad({ width: 466, height: 678, blocked: [{ x: 382, y: 44, width: 84, height: 38 }] }),
    { box: { x: 0, y: 82, width: 466, height: 596 }, pad: { top: 0, left: 0, bottom: 0, right: 0 } });
});
