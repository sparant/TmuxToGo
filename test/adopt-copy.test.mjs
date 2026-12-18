// A copy the host made in a view of its own (host bridge feature `adoptCopy`; the iPhone
// app's service views): CopyBufferStore.adopted and the bridge command. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyBuffers } from '../resources/js/copy-buffer-store.js';
import { createHostBridge, COMMANDS, ADOPT_COPY_FEATURE } from '../resources/js/host-bridge.js';

// Every clipboard write the store tries, through navigator.clipboard.writeText.
const writes = [];
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { clipboard: { writeText: async (s) => { writes.push(s); } } },
});

const heard = [];
copyBuffers.subscribe((reason) => heard.push(reason));
const reset = () => { copyBuffers.clearRing(); writes.length = 0; heard.length = 0; };

test('an adopted copy is a new entry in the write slot, focused, with no clipboard write', () => {
  reset();
  const slot = copyBuffers.writeSlot;
  const notice = copyBuffers.adopted('src/app/main.ts');
  assert.equal(copyBuffers.focused.text, 'src/app/main.ts');
  assert.equal(copyBuffers.slots[slot - 1].text, 'src/app/main.ts', 'lands in the write slot');
  assert.notEqual(copyBuffers.writeSlot, slot, 'the write slot moves on, as for any copy');
  assert.deepEqual(writes, [], 'the host already holds it: no clipboard write');
  assert.equal(copyBuffers.clipboardOk, true);
  assert.deepEqual(heard, ['copy'], 'subscribers hear a copy');
  assert.equal(notice, 'Clipboard copy: src/app/main.ts', 'announced as a terminal copy is');
});

test('the same copy again makes no new entry and no second notice', () => {
  reset();
  copyBuffers.adopted('README.md');
  const n = copyBuffers.length;
  const next = copyBuffers.writeSlot;
  assert.equal(copyBuffers.adopted('README.md'), '', 'an echo within ECHO_MS is not news');
  assert.equal(copyBuffers.length, n);
  assert.equal(copyBuffers.writeSlot, next);
  assert.deepEqual(writes, []);
});

test('a terminal copy of the same text a moment before is not announced again', () => {
  reset();
  copyBuffers.copy('same');
  writes.length = 0;
  assert.equal(copyBuffers.adopted('same'), '');
  assert.deepEqual(writes, []);
});

test('nothing for an empty or missing text', () => {
  reset();
  const n = copyBuffers.length;
  for (const t of ['', null, undefined]) assert.equal(copyBuffers.adopted(t), '');
  assert.equal(copyBuffers.length, n);
  assert.deepEqual(heard, []);
});

test('the adopted entry is shared through tmux like any copy (setSlot on the link)', async () => {
  reset();
  const sent = [];
  const link = { sendBufferMessage: (kind, body) => { sent.push([kind, body]); return true; } };
  copyBuffers.syncList([], link, { size: copyBuffers.size, next: copyBuffers.writeSlot, pins: [] });
  copyBuffers.adopted('shared text');
  const set = sent.find(([k, b]) => k === 'action' && b.op === 'setSlot');
  assert.ok(set, 'a setSlot action went to tmux');
  assert.equal(Buffer.from(set[1].data, 'base64').toString(), 'shared text');
  for (const [, b] of sent) copyBuffers.onReply({ token: b.token, error: 'test' });
  copyBuffers.syncList(null, null, null);
});

// ---- the bridge ---------------------------------------------------------------------

const page = (extra = {}) => {
  const msgs = [];
  const toolbar = { copyMode: false, bufferCount: 0, collapsed: true, toolsOpen: false, previewCount: 0, previewHidden: false,
    linkState: 'live', activity: 0, hostProfile: null, updateComplete: Promise.resolve(true) };
  const manager = { toolbar, sidebar: { collapsed: true }, ...extra };
  const bridge = createHostBridge({ handler: { postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }, schedule: (f) => f() });
  bridge.attach(manager);
  return { msgs, bridge };
};
const tick = () => new Promise((r) => setTimeout(r, 10));

test('a manager that adopts copies lists the feature and the command, and takes a text', async () => {
  const seen = [];
  const h = page({ adoptCopy: (t) => { seen.push(t); return true; } });
  await tick();
  const hello = h.msgs.find((m) => m.type === 'hello');
  assert.equal(ADOPT_COPY_FEATURE, 'adoptCopy');
  assert.ok(hello.features.includes('adoptCopy'));
  assert.ok(hello.commands.includes('adoptCopy'));
  assert.equal(h.bridge.command('adoptCopy', 'a/b.txt'), true);
  assert.deepEqual(seen, ['a/b.txt']);
});

test('adoptCopy refuses a non-string or empty text', async () => {
  const seen = [];
  const h = page({ adoptCopy: (t) => { seen.push(t); return true; } });
  await tick();
  for (const bad of ['', null, undefined, 7, { text: 'x' }, ['x']]) {
    assert.equal(h.bridge.command('adoptCopy', bad), false, JSON.stringify(bad));
  }
  assert.deepEqual(seen, []);
});

test('a manager without it lists nothing and refuses the command', async () => {
  const h = page();
  await tick();
  const hello = h.msgs.find((m) => m.type === 'hello');
  assert.ok(!hello.features.includes('adoptCopy'));
  assert.deepEqual(hello.commands, [...COMMANDS]);
  assert.equal(h.bridge.command('adoptCopy', 'x'), false);
});
