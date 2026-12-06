// The host's pictures (host bridge feature `pasteImage`): the command's argument, the one
// answer per command, and the upload's bare reason. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostBridge, pasteImageArg, COMMANDS } from '../resources/js/host-bridge.js';
import { uploadPastedImage } from '../resources/js/image-paste.js';

const good = { id: 'p1', type: 'image/png', data: 'iVBORw0KGgo=' };

test('pasteImage takes an id, an upload type and base64, nothing else', () => {
  assert.deepEqual(pasteImageArg(good), { ...good, draft: false });
  assert.equal(pasteImageArg({ ...good, draft: true }).draft, true);
  for (const bad of [null, 'x', {}, { ...good, id: '' }, { ...good, id: 'x'.repeat(65) }, { ...good, type: 'image/heic' },
    { ...good, data: '' }, { ...good, data: 'abc' }, { ...good, data: '<<<<' }, { ...good, data: 7 }]) {
    assert.equal(pasteImageArg(bad), null, JSON.stringify(bad));
  }
});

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
const results = (h) => h.msgs.filter((m) => m.type === 'pasteImageResult');

test('a manager that takes pictures lists the feature and command; one answer per command', async () => {
  const seen = [];
  const h = page({ hostPasteImage: async (blob, o) => { seen.push([blob.type, blob.size, o.draft]); return { ok: true, text: '/p.png ' }; } });
  await tick();
  const hello = h.msgs.find((m) => m.type === 'hello');
  assert.ok(hello.features.includes('pasteImage'));
  assert.equal(hello.commands.at(-1), 'pasteImage');
  assert.equal(h.bridge.command('pasteImage', good), true);
  await tick();
  assert.deepEqual(seen, [['image/png', 8, false]]);
  assert.deepEqual(results(h), [{ type: 'pasteImageResult', id: 'p1', ok: true, text: '/p.png ' }]);
  assert.equal(h.bridge.command('pasteImage', { ...good, type: 'text/plain' }), false);
});

test('a refusal or a throw is answered with its reason', async () => {
  for (const hostPasteImage of [async () => ({ ok: false, error: 'read-only' }), async () => { throw new Error('read-only'); }]) {
    const h = page({ hostPasteImage });
    await tick();
    h.bridge.command('pasteImage', good);
    await tick();
    assert.deepEqual(results(h), [{ type: 'pasteImageResult', id: 'p1', ok: false, error: 'read-only' }]);
  }
});

test('a manager without it lists nothing and refuses the command', async () => {
  const h = page();
  await tick();
  const hello = h.msgs.find((m) => m.type === 'hello');
  assert.ok(!hello.features.includes('pasteImage'));
  assert.deepEqual(hello.commands, [...COMMANDS]);
  assert.equal(h.bridge.command('pasteImage', good), false);
});

test('an upload failure carries a bare reason beside the page notice', async () => {
  const fail = async (fetchFn) => uploadPastedImage({ type: 'image/png' }, { base: '/', origin: 'http://x', fetchFn }).then(() => null, (e) => e);
  assert.equal((await fail(async () => { throw new Error('Load failed'); })).reason, 'the connection to the server failed');
  assert.equal((await fail(async () => ({ status: 401, json: async () => { throw new Error('x'); } }))).reason, 'the server answered with error 401');
  const e = await fail(async () => ({ status: 200, json: async () => ({ ok: false, error: 'too big' }) }));
  assert.equal(e.reason, 'too big');
  assert.equal(e.message, 'Image paste failed: too big');
});
