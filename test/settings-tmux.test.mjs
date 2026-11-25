// tmux's options as a settings group (resources/js/settings/tmux.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings } from '../resources/js/settings-registry.js';
import { tmuxGroup, historyEntries, tmuxWatcher, TMUX_POLL_MS, REASON_WAIT, REASON_RO, REASON_NO_HOOK } from '../resources/js/settings/tmux.js';
import { HISTORY_MIN, HISTORY_MAX } from '../resources/js/scrollback.js';

// A manager whose setters behave like the real ones: they mark the toolbar busy
// and send; `reply()` delivers tmux's answer (what tmux was left in).
function fakeManager({ settings = null, history = null, readOnly = false, sendOk = true } = {}) {
  const sent = [];
  const tb = { tmuxSettings: settings, tmuxSettingsBusy: false, historyInfo: history, historyStatus: null };
  const m = {
    toolbar: tb, readOnly, sent, asked: 0,
    requestTmuxSettings() { this.asked += 1; return true; },
    requestHistoryInfo() { return true; },
    _send(kind, v) { tb.tmuxSettingsBusy = true; sent.push([kind, v]); if (!sendOk) tb.tmuxSettingsBusy = false; },
    setTmuxStatusBar(on) { this._send('status', on); },
    setTmuxClipboard(on) { this._send('clipboard', on); },
    setTmuxRenameForward(on, id = '') { this._send('rename', on, id); },
    setDefaultHistoryLimit(n) { sent.push(['history', n]); tb.historyStatus = sendOk ? { state: 'saving' } : null; },
    persistDefaultHistoryLimit(n) { sent.push(['persist', n]); tb.historyStatus = sendOk ? { state: 'saving' } : null; },
    reply(next) { tb.tmuxSettingsBusy = false; tb.tmuxSettings = { ...tb.tmuxSettings, ...next }; },
  };
  return m;
}
const SET = { on: false, clipboardOn: true, renameOn: false, renameSaved: true };
const make = (o = {}) => {
  const m = fakeManager(o);
  const timers = [];
  const env = { setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, doc: { hidden: false } };
  env.watch = tmuxWatcher(env);   // one poll for both groups, as in the page
  const group = { ...tmuxGroup, entries: () => tmuxGroup.entries(env) };
  // The history default lives under Terminal > Scrollback (`terminal.` ids).
  const terminal = { id: 'terminal', label: 'Terminal', entries: () => historyEntries(env) };
  return { m, timers, s: createSettings({ groups: [group, terminal], deps: { manager: m } }) };
};

test('the entries: three toggles, the history default (the page\'s bounds), the persist action; all tmux', () => {
  const { s } = make({ settings: SET, history: { global: 2000 } });
  const e = s.snapshot().entries;
  assert.deepEqual(e.map((x) => [x.id, x.kind, x.scope]), [
    ['tmux.statusLine', 'toggle', 'tmux'], ['tmux.clipboard', 'toggle', 'tmux'], ['tmux.renameForward', 'toggle', 'tmux'],
    ['terminal.historyLimit', 'range', 'tmux'], ['terminal.persistHistory', 'action', 'tmux'],
  ]);
  assert.deepEqual([e[3].min, e[3].max, e[3].step, e[3].unit], [HISTORY_MIN, HISTORY_MAX, 1, 'lines']);
  assert.deepEqual(e.map((x) => x.value), [false, true, false, 2000, null]);
});

test('before tmux answers: no values, not applying, and the page asks (then every few seconds)', () => {
  const { s, m, timers } = make();
  const e = s.snapshot().entries;
  assert.deepEqual(e.slice(0, 4).map((x) => x.value), [null, null, null, null]);
  assert.ok(e.every((x) => x.applies === false && x.reason === REASON_WAIT));
  assert.equal(m.asked, 1, 'asked at once');
  assert.deepEqual(timers.map((t) => t.ms), [TMUX_POLL_MS], 'one poll, however often it is read');
  s.snapshot();
  timers[0].fn();
  assert.equal(m.asked, 2);
  assert.equal(s.set('tmux.statusLine', true), false);
  assert.equal(m.sent.length, 0);
});

test('a write is true when SENT; the value changes when tmux replies; meanwhile nothing applies', () => {
  const { s, m } = make({ settings: SET, history: { global: 2000 } });
  assert.equal(s.set('tmux.statusLine', true), true);
  assert.deepEqual(m.sent, [['status', true]]);
  assert.equal(s.get('tmux.statusLine'), false, 'not before the reply');
  const busy = s.snapshot().entries.slice(0, 3);
  assert.ok(busy.every((x) => x.applies === false && x.reason === REASON_WAIT));
  assert.equal(s.set('tmux.clipboard', false), false, 'a second change waits for the first');
  m.reply({ on: true });
  assert.equal(s.get('tmux.statusLine'), true);
  assert.equal(s.entry('tmux.clipboard').applies, true);
});

test('a change tmux refuses leaves the old value', () => {
  const { s, m } = make({ settings: SET });
  assert.equal(s.set('tmux.clipboard', false), true);
  m.reply({ clipboardOn: true, error: 'refused' });
  assert.equal(s.get('tmux.clipboard'), true);
});

test('a send the page refuses (read-only, a closed socket) answers false', () => {
  const { s, m } = make({ settings: SET, history: { global: 2000 }, sendOk: false });
  assert.equal(s.set('tmux.statusLine', true), false);
  assert.equal(m.toolbar.tmuxSettingsBusy, false);
  assert.equal(s.set('terminal.historyLimit', 5000), false);
});

test('the same value sends nothing; values outside the bounds are refused', () => {
  const { s, m } = make({ settings: SET, history: { global: 2000 } });
  assert.equal(s.set('tmux.statusLine', false), true);
  assert.equal(s.set('terminal.historyLimit', 2000), true);
  assert.equal(m.sent.length, 0);
  for (const v of [-1, HISTORY_MAX + 1, 2.5, '5000']) assert.equal(s.set('terminal.historyLimit', v), false, String(v));
});

test('read-only server: nothing applies, with the reason', () => {
  const { s } = make({ settings: SET, history: { global: 2000 }, readOnly: true });
  const e = s.snapshot().entries;
  assert.ok(e.every((x) => x.applies === false && x.reason === REASON_RO), JSON.stringify(e.map((x) => x.reason)));
});

test('the rename hook applies only once a rename command exists', () => {
  const { s } = make({ settings: { ...SET, renameSaved: false } });
  assert.deepEqual([s.entry('tmux.renameForward').applies, s.entry('tmux.renameForward').reason], [false, REASON_NO_HOOK]);
});

test('the history default and its persist action', () => {
  const { s, m } = make({ settings: SET, history: { global: 2000 } });
  assert.equal(s.set('terminal.historyLimit', 50000), true);
  assert.equal(s.run('terminal.persistHistory'), true, 'a host saves the default in force');
  assert.equal(s.run('terminal.persistHistory', undefined, { limit: 10000 }), true, 'the page passes the number typed');
  assert.deepEqual(m.sent, [['history', 50000], ['persist', 2000], ['persist', 10000]]);
});

test("the menu's rows and the form's rows change tmux only through the registry (one code path)", () => {
  const src = readFileSync(new URL('../resources/js/components/toolbar.js', import.meta.url), 'utf8');
  for (const id of ['tmux.statusLine', 'tmux.clipboard', 'tmux.renameForward', 'terminal.historyLimit']) assert.ok(src.includes(`settings.set('${id}'`), id);
  assert.ok(src.includes("settings.run('terminal.persistHistory'"));
  for (const direct of ['setTmuxStatusBar', 'setTmuxClipboard', 'setDefaultHistoryLimit', 'persistDefaultHistoryLimit']) {
    assert.equal(src.includes(direct), false, `the toolbar does not call ${direct} itself`);
  }
  assert.equal((src.match(/setTmuxRenameForward/g) || []).length, 1, 'only the per-window rows (a list, not a setting) call it');
});

test('the three server toggles say what they are and that they change the tmux server for every client', () => {
  const { s } = make({ settings: SET, history: { global: 2000 } });
  const e = Object.fromEntries(s.snapshot().entries.map((x) => [x.id, x]));
  assert.deepEqual(['tmux.statusLine', 'tmux.clipboard', 'tmux.renameForward'].map((id) => e[id].label),
    ['tmux status line', 'Copy from a program to this browser', 'Run a command when a window is renamed']);
  for (const id of ['tmux.statusLine', 'tmux.clipboard', 'tmux.renameForward']) {
    assert.match(e[id].help, /Changes the tmux server: every client attached to it/, id);
  }
  assert.match(e['tmux.renameForward'].help, /desktop status menu/, 'says where the per-window opt-ins are');
});
