// The sidebar under a host's `sidebar` profile field (resources/js/hosted-sidebar.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sidebarForced, showsToggleHint, sidebarPlacement, showsPlacementSwitches } from '../resources/js/hosted-sidebar.js';
import { normalizeProfile } from '../resources/js/host-bridge.js';

const MOUNT_PIN = { overlay: false, pinned: true };
const FLOATING = normalizeProfile({ toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], sidebar: 'floating' });
const BUTTONS_ONLY = normalizeProfile({ toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'] });

test('forced only by sidebar: floating, outside the panel region', () => {
  assert.equal(sidebarForced(null), false, 'no host');
  assert.equal(sidebarForced(normalizeProfile({})), false, 'default profile');
  assert.equal(sidebarForced(BUTTONS_ONLY), false, 'the host drawing the toggle is not enough (open Duo, landscape)');
  assert.equal(sidebarForced(FLOATING), true);
  assert.equal(sidebarForced(FLOATING, false), true);
  assert.equal(sidebarForced(normalizeProfile({ sidebar: 'floating' })), true, 'whatever hostControls says');
  assert.equal(sidebarForced(FLOATING, true), false, 'the region placement keeps its own behaviour');
});

test('the ⌃⌥W hint goes with floating and in the panel region, nowhere else', () => {
  assert.equal(showsToggleHint(null), true);
  assert.equal(showsToggleHint(BUTTONS_ONLY), true, 'field absent: as before');
  assert.equal(showsToggleHint(FLOATING), false);
  assert.equal(showsToggleHint(FLOATING, true), false);
  assert.equal(showsToggleHint(BUTTONS_ONLY, true), false, 'region placement');
  assert.equal(showsToggleHint(null, true), false);
});

test('forced: float + auto-hide whatever is saved', () => {
  for (const saved of [MOUNT_PIN, { overlay: true, pinned: true }, { overlay: false, pinned: false }, {}, null]) {
    assert.deepEqual(sidebarPlacement(saved, true), { overlay: true, pinned: false }, JSON.stringify(saved));
  }
});

test('not forced: the saved settings, read as sidebar.js always has', () => {
  assert.deepEqual(sidebarPlacement(MOUNT_PIN, false), { overlay: false, pinned: true });
  assert.deepEqual(sidebarPlacement({}, false), { overlay: true, pinned: false }, 'defaults: float, auto-hide');
  assert.deepEqual(sidebarPlacement(null, false), { overlay: true, pinned: false });
  assert.deepEqual(sidebarPlacement({ overlay: 'x', pinned: 'true' }, false), { overlay: true, pinned: false }, 'only false mounts, only true pins');
});

test('forcing reads the saved settings, never writes them', () => {
  const saved = { ...MOUNT_PIN };
  sidebarPlacement(saved, true);
  assert.deepEqual(saved, MOUNT_PIN);
});

test('float|mount and pin|auto are drawn except when forced or in the panel region', () => {
  assert.equal(showsPlacementSwitches(null), true, 'no host');
  assert.equal(showsPlacementSwitches(BUTTONS_ONLY), true);
  assert.equal(showsPlacementSwitches(FLOATING), false, 'forced floating');
  assert.equal(showsPlacementSwitches(BUTTONS_ONLY, true), false, 'in the region they do nothing');
  assert.equal(showsPlacementSwitches(FLOATING, true), false);
});

import { peeksAlone } from '../resources/js/hosted-sidebar.js';

test('no peek where the host draws the sidebar button (item 164: the view description decides)', () => {
  assert.equal(peeksAlone(null), true);
  assert.equal(peeksAlone({}), true);
  assert.equal(peeksAlone({ hostControls: ['status', 'tools'] }), true);
  assert.equal(peeksAlone({ hostControls: ['status', 'tools', 'mode', 'sidebar'] }), false);
});
import { createHostBridge as makeBridge } from '../resources/js/host-bridge.js';
test('peekRequested posts { type: peek, tag } once hello has gone (item 164)', async () => {
  const msgs = [];
  const b = makeBridge({ handler: { postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }, schedule: (fn) => setTimeout(fn, 0) });
  assert.equal(b.peekRequested('buffer captured'), false, 'not before hello');
  b.attach({ toolbar: { copyMode: false, collapsed: true, updateComplete: Promise.resolve(true) }, sidebar: { collapsed: true } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.peekRequested('buffer captured'), true);
  assert.deepEqual(msgs.filter((m) => m.type === 'peek'), [{ type: 'peek', tag: 'buffer captured' }]);
  assert.equal(b.peekRequested(''), false);
});

test('sidebarFrame: the open sidebar\'s box rounded outward with whether it floats, null unless open', async () => {
  const { sidebarFrame } = await import('../resources/js/hosted-sidebar.js');
  const r = { left: 621.4, top: 44.2, right: 951, bottom: 669.6 };
  assert.deepEqual(sidebarFrame(true, false, r), { x: 621, y: 44, width: 330, height: 626, floating: false }, 'mounted');
  assert.deepEqual(sidebarFrame(true, true, r), { x: 621, y: 44, width: 330, height: 626, floating: true }, 'floating');
  assert.equal(sidebarFrame(false, true, r), null, 'closed, peeking, in the panel region or full screen');
  assert.equal(sidebarFrame(true, false, null), null, 'not drawn');
  assert.equal(sidebarFrame(true, false, { left: 0, top: 0, right: 0, bottom: 0 }), null, 'no size (display: none)');
  assert.equal(sidebarFrame(true, false, { left: NaN, top: 0, right: 5, bottom: 5 }), null);
});
