// The services page model (resources/js/services.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../resources/js/services.js';

const resp = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

test('no launcher: a 404 or a network error hides the feature', async () => {
  assert.deepEqual(await S.queryServices(resp(404)), { launcher: false, services: [] });
  assert.deepEqual(await S.queryServices(async () => { throw new Error('x'); }), { launcher: false, services: [] });
  assert.deepEqual(await S.detectPorts(resp(404)), []);
});

test('with a launcher: the list, junk entries dropped', async () => {
  const r = await S.queryServices(resp(200, [{ name: 'a', url: 'http://127.0.0.1:1/', alive: true }, { nope: 1 }, null]));
  assert.equal(r.launcher, true);
  assert.equal(r.services.length, 1);
  assert.deepEqual(await S.queryServices(resp(200, [])), { launcher: true, services: [] });
});

test('detect leaves out configured ports', async () => {
  const d = await S.detectPorts(resp(200, [{ port: 3000 }, { port: 8888 }, { port: 'x' }]), [{ port: 3000 }]);
  assert.deepEqual(d, [{ port: 8888 }]);
});

test('items and display modes', () => {
  const [it] = S.serviceItems([{ name: 'nb', port: 8888, url: 'http://127.0.0.1:5/', alive: true, frameable: true }]);
  assert.equal(it.ref, 'service:nb');
  assert.equal(S.displayMode(it), 'iframe');
  assert.equal(S.displayMode({ ...it, frameable: false }), 'open');
  assert.equal(S.displayMode(it, { hosted: true }), 'native');
  assert.equal(S.displayMode({ ...it, url: '' }), 'unavailable');
});

test('edit payload: canonical, validated', () => {
  assert.equal(S.editPayload([{ name: ' nb ', port: '8888', path: 'lab' }, { name: 'g', port: 3000 }]),
    '[{"name":"nb","port":8888,"path":"/lab"},{"name":"g","port":3000}]');
  for (const bad of [[{ name: 'a b', port: 1 }], [{ name: 'a', port: 0 }], [{ name: 'a', port: 1.5 }],
    [{ name: 'a', port: 1 }, { name: 'a', port: 2 }]]) assert.throws(() => S.editPayload(bad));
  assert.equal(S.editPayload([]), '[]');
});

test('add, edit, remove; stale service refs drop', () => {
  let l = S.addService([], { name: 'a', port: 1 });
  l = S.editService(l, 'a', { name: 'a', port: 2 });
  assert.equal(l[0].port, 2);
  assert.deepEqual(S.removeService(l, 'a'), []);
  assert.deepEqual(S.liveServiceRefs(['tmux:@1', 'service:a', 'service:gone'], [{ name: 'a' }]), ['tmux:@1', 'service:a']);
});
