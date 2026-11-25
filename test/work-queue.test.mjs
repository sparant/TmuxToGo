// The Work Queue: grouping, sorting and chip filtering (resources/js/work-queue.js),
// its settings (settings/expose.js) and the host bridge's names for it.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WORK_QUEUE_GROUPS, WORK_QUEUE_IDS, queueGroupOf, normalizeQueueShown, groupQueue, queueEntries, toggleQueueGroup,
} from '../resources/js/work-queue.js';
import { exposeGroup, readQueueShown } from '../resources/js/settings/expose.js';
import { createHostBridge, COMMANDS, FEATURES, HOST_CONTROLS, readState } from '../resources/js/host-bridge.js';

const W = (id) => ({ windowId: id });
const working = new Map([['@1', '1'], ['@2', '2'], ['@3', '0'], ['@4', '3'], ['@5', '2'], ['@6', '1'], ['@7', '']]);
const all = ['@1', '@2', '@3', '@4', '@5', '@6', '@7', '@8'].map(W);

test('the groups: needs you, stopped, busy but accepting input, busy, no status', () => {
  assert.deepEqual(WORK_QUEUE_GROUPS.map((g) => [g.id, g.label]), [
    ['attention', 'Needs you'], ['idle', 'Stopped'], ['background', 'Busy but accepting input'], ['working', 'Busy'], ['none', 'No status'],
  ]);
  assert.deepEqual(['2', '0', '3', '1', '', 'x'].map(queueGroupOf), ['attention', 'idle', 'background', 'working', 'none', '']);
});

test('windows are grouped in queue order, keeping their incoming order inside a group', () => {
  const { groups, counts } = groupQueue(all, working, {});
  assert.deepEqual(groups.map((g) => [g.id, g.entries.map((e) => e.windowId)]), [
    ['attention', ['@2', '@5']], ['idle', ['@3']], ['background', ['@4']], ['working', ['@1', '@6']], ['none', ['@7', '@8']],
  ]);
  assert.deepEqual(counts, { attention: 2, idle: 1, background: 1, working: 2, none: 2 });
  assert.deepEqual(queueEntries(all, working).map((e) => e.windowId), ['@2', '@5', '@3', '@4', '@1', '@6', '@7', '@8'], 'silent windows are queued last, under No status');
});

test('a hidden group leaves the tiles but not its count; missing and junk read as shown', () => {
  const { groups, counts } = groupQueue(all, working, { idle: false, working: false });
  assert.deepEqual(groups.map((g) => g.id), ['attention', 'background', 'none']);
  assert.equal(counts.idle, 1);
  assert.equal(counts.working, 2);
  assert.deepEqual(normalizeQueueShown(null), { attention: true, idle: true, background: true, working: true, none: true });
  assert.deepEqual(normalizeQueueShown({ idle: 'no', attention: 0 }), normalizeQueueShown({}));
  assert.deepEqual(groupQueue(all, working, { attention: false, idle: false, background: false, working: false, none: false }).groups, []);
  assert.deepEqual(groupQueue([], new Map(), {}).groups, []);
  assert.deepEqual(groupQueue(null, null, undefined).counts, { attention: 0, idle: 0, background: 0, working: 0, none: 0 });
});

test('toggleQueueGroup flips one chip only', () => {
  const a = toggleQueueGroup({}, 'idle');
  assert.deepEqual(a, { attention: true, idle: false, background: true, working: true, none: true });
  assert.deepEqual(toggleQueueGroup(a, 'idle'), normalizeQueueShown({}));
  assert.deepEqual(toggleQueueGroup(a, 'nope'), a);
  assert.deepEqual(WORK_QUEUE_IDS, ['attention', 'idle', 'background', 'working', 'none']);
});

test('the chips are five shared toggles in the expose section, shown by default', () => {
  const sec = {};
  const deps = { stateStore: { section: () => sec, patchSection: (n, p) => { assert.equal(n, 'expose'); Object.assign(sec, p); return true; } } };
  const entries = exposeGroup.entries().filter((e) => e.id.startsWith('expose.queue'));
  assert.deepEqual(entries.map((e) => [e.id, e.kind, e.scope]), WORK_QUEUE_IDS.map((id) => [`expose.queue${id[0].toUpperCase()}${id.slice(1)}`, 'toggle', 'shared']));
  assert.deepEqual(readQueueShown(deps), normalizeQueueShown({}));
  assert.equal(entries[1].write(deps, false), true);
  assert.deepEqual(sec, { queueIdle: false });
  assert.equal(readQueueShown(deps).idle, false);
  assert.equal(entries[1].read(deps), false);
  assert.equal(entries[1].write(deps, true), true);
  assert.equal(readQueueShown(deps).idle, true);
});

test('bridge: setWorkQueue, workQueueOpen, the feature and the host control', async () => {
  assert.ok(COMMANDS.includes('setWorkQueue'));
  assert.ok(FEATURES.includes('workQueue'));
  assert.ok(HOST_CONTROLS.includes('workQueue'));
  const ex = {
    open: false, mode: 'windows',
    openOverlay(m) { this.open = true; this.mode = m === 'queue' ? 'queue' : 'windows'; },
    closeOverlay() { this.open = false; },
  };
  const toolbar = { copyMode: false, bufferCount: 0, collapsed: true, toolsOpen: false, previewCount: 0, previewHidden: false, linkState: 'live', updateComplete: Promise.resolve(true) };
  const manager = { toolbar, expose: ex };
  const msgs = [];
  const b = createHostBridge({ handler: { postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }, schedule: (f) => f() });
  b.attach(manager);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(msgs[0].commands.includes('setWorkQueue'));
  assert.ok(msgs[0].features.includes('workQueue'));
  assert.equal(msgs[0].state.workQueueOpen, false);
  assert.equal(b.command('setWorkQueue', 'yes'), false, 'a boolean is required');
  assert.equal(b.command('setWorkQueue', true), true);
  assert.deepEqual([ex.open, ex.mode], [true, 'queue']);
  let st = readState(manager);
  assert.deepEqual([st.workQueueOpen, st.exposeOpen], [true, false], 'one overlay, two modes');
  assert.equal(b.command('setExpose', false), true);
  assert.equal(ex.open, true, 'setExpose(false) leaves the Work Queue alone');
  assert.equal(b.command('setExpose', true), true);
  assert.deepEqual([ex.open, ex.mode], [true, 'windows']);
  st = readState(manager);
  assert.deepEqual([st.workQueueOpen, st.exposeOpen], [false, true]);
  assert.equal(b.command('setWorkQueue', false), true);
  assert.equal(ex.open, true, 'setWorkQueue(false) leaves Exposé alone');
  assert.equal(b.command('setWorkQueue', true), true);
  assert.equal(b.command('setWorkQueue', false), true);
  assert.equal(ex.open, false);
});
