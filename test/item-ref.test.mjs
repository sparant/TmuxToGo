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
  assert.ok(R.isTmux('@7') && R.isService('svcinst:a') && R.isLegacyService('service:a') && !R.isService('service:a') && !R.isService('@7'));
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
  assert.deepEqual(registered().sort(), ['service', 'svcinst', 'tmux']);
  assert.equal(kindSpec('@4').close, 'kill-window');
  assert.equal(kindSpec('service:a').close, 'close-tab');
  assert.equal(kindSpec('service:a').title({ name: 'Grafana' }), 'Grafana');
  assert.equal(kindSpec('service:a').alive({}), false);
  assert.equal(kindSpec('nope:1'), null);
  register('log', { icon: 'list', title: () => 'x', alive: () => true, close: 'close-tab' });
  assert.ok(kindSpec('log:1'));
});

test('store boundary: toRef writes kind:id, fromRef reads both forms back', () => {
  assert.equal(R.toRef('@12'), 'tmux:@12');
  assert.equal(R.toRef('tmux:@12'), 'tmux:@12');
  assert.equal(R.toRef('service:grafana'), 'service:grafana');
  assert.equal(R.toRef('mark:abc'), 'mark:abc');
  for (const bad of ['', null, undefined, 7, '@', 'junk']) assert.equal(R.toRef(bad), null, String(bad));
  assert.equal(R.fromRef('tmux:@12'), '@12');
  assert.equal(R.fromRef('@12'), '@12');
  assert.equal(R.fromRef('service:grafana'), 'service:grafana');
  assert.equal(R.fromRef('junk'), null);
  // round trip
  for (const id of ['@1', '@99', 'cap:3', 'mark:x', 'service:a']) assert.equal(R.fromRef(R.toRef(id)), id);
  assert.equal(R.tmuxIdOf('tmux:@3'), '@3');
  assert.equal(R.tmuxIdOf('@3'), '@3');
  assert.equal(R.tmuxIdOf('service:a'), null);
  assert.equal(R.tmuxIdOf('tmux:x'), null);
  assert.equal(R.tmuxIdOf(null), null);
});
