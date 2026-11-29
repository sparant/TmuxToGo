// terminal-unit.js and split-manager.js cannot load under node (DOM), so the wiring of
// page-recovery.js is checked on the sources: what is gone, what feeds the one recovery.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../resources/js/${f}`, import.meta.url), 'utf8');
const unit = read('terminal-unit.js');
const mgr = read('split-manager.js');

test('the per-socket timers, bursts and revive timers are gone from terminal-unit.js', () => {
  for (const gone of ['FAST_RETRY', '_retryBurst', '_retryDelay', '_reconnectTimer', '_reviveTimer', 'DEFAULT_RETRY_S', 'REVIVE_PROBE_MS']) {
    assert.ok(!unit.includes(gone), `${gone} must not appear in terminal-unit.js`);
  }
  assert.ok(!/revive\(\)\s*\{/.test(unit));
});

test('onclose arms no timer and reports to the recovery', () => {
  const i = unit.indexOf('this.ws.onclose = () => {');
  const j = unit.indexOf('this.ws.onerror', i);
  const body = unit.slice(i, j);
  assert.ok(!/setTimeout/.test(body), 'no timer in onclose');
  assert.match(body, /onRecovery\('closed'/);
  assert.match(body, /standsDown\(\)/, 'driven and launcher-owned pages keep the host or launcher owning recovery');
});

test('a driven page never feeds the recovery', () => {
  assert.match(mgr, /_recoveryEvent\(kind, u\) \{\s*if \(standsDown\(\)/);
  assert.match(mgr, /reconnectAll\(\) \{\s*if \(isDriven\(\)\) return;/);
  assert.match(mgr, /const rec = \(\) => \(standsDown\(\) \? null : this\._recovery\)/);
});

test('page events feed the recovery once per page, focus does not', () => {
  const i = mgr.indexOf('_watchPageLiveness() {');
  const body = mgr.slice(i, mgr.indexOf('repairViews() {', i));
  for (const m of ['visible', 'hidden', 'pageshow', 'online', 'offline']) assert.match(body, new RegExp(`rec\\(\\)\\?\\.${m}\\(`), m);
  assert.match(body, /addEventListener\('focus', wake\)/);
});

test('the one timer lives in the manager', () => {
  const i = mgr.indexOf('_startRecovery() {');
  const body = mgr.slice(i, mgr.indexOf('_recoveryEvent(', i));
  assert.equal((body.match(/setTimeout\(/g) || []).length, 1);
});

test('keys typed while down are kept in every mode', () => {
  assert.ok(!/type === MSG\.Input && isDriven\(\)/.test(unit));
  assert.match(unit, /type === MSG\.Input && !this\.destroyed && payload/);
});

test('mute, open and the server cap reach the recovery', () => {
  assert.match(unit, /onRecovery\('mute'/);
  assert.match(unit, /onRecovery\('opened'/);
  assert.match(unit, /onRecovery\('cap'/);
  assert.match(unit, /onRecovery\('forget'/);
});
