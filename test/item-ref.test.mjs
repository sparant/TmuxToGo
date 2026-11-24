// Item refs (`kind:id`) and the kind registry. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../resources/js/item-ref.js';
import { kindSpec, registered, register } from '../resources/js/items.js';

test('parse and format', () => {
  assert.deepEqual(R.parse('tmux:@12'), { kind: 'tmux', id: '@12' });
  assert.deepEqual(R.parse('service:grafana'), { kind: 'service', id: 'grafana' });
  assert.deepEqual(R.parse('service:a:b'), { kind: 'service', id: 'a:b' });
  assert.equal(R.format('tmux', '@3'), 'tmux:@3');
  for (const bad of ['', null, undefined, 5, 'tmux:', ':x', 'Bad:x', 'x y:1', '12', 'foo']) assert.equal(R.parse(bad), null, String(bad));
  assert.throws(() => R.format('Bad', 'x'));
  assert.throws(() => R.format('tmux', ''));
});

test('legacy bare ids read as tmux; refs stay as they are', () => {
  assert.equal(R.legacy('@12'), 'tmux:@12');
  assert.equal(R.legacy('tmux:@12'), 'tmux:@12');
  assert.equal(R.legacy('service:x'), 'service:x');
  assert.equal(R.legacy('junk'), null);
  assert.equal(R.kindOf('@7'), 'tmux');
  assert.ok(R.isTmux('@7') && R.isService('service:a') && !R.isService('@7'));
  assert.equal(R.idOf('service:a'), 'a');
});

test('migration of persisted lists and keyed objects', () => {
  assert.deepEqual(R.migrateList(['@1', 'tmux:@2', '@1', 'junk', 'service:a', null]), ['tmux:@1', 'tmux:@2', 'service:a']);
  assert.deepEqual(R.migrateList(undefined), []);
  assert.deepEqual(R.migrateKeys({ '@1': 5, 'tmux:@1': 6, 'service:a': 7, junk: 8 }), { 'tmux:@1': 5, 'service:a': 7 });
  // idempotent: migrating a migrated store changes nothing
  const once = R.migrateList(['@1', '@2']);
  assert.deepEqual(R.migrateList(once), once);
});

test('registry: tmux and service kinds', () => {
  assert.deepEqual(registered().sort(), ['service', 'tmux']);
  assert.equal(kindSpec('@4').close, 'kill-window');
  assert.equal(kindSpec('service:a').close, 'close-tab');
  assert.equal(kindSpec('service:a').title({ name: 'Grafana' }), 'Grafana');
  assert.equal(kindSpec('service:a').alive({}), false);
  assert.equal(kindSpec('nope:1'), null);
  register('log', { icon: 'list', title: () => 'x', alive: () => true, close: 'close-tab' });
  assert.ok(kindSpec('log:1'));
});
