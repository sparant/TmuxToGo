// The prose font's switch (item 278): prose-mode.js, the Terminal > Text setting and the Tools entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProseMode, urlProse, urlDebug, urlGate, urlMd, PROSE_KEY, PROSE_GATE_KEY, PROSE_MD_KEY, WEBGL_REASON } from '../resources/js/prose-mode.js';
import { createSettings } from '../resources/js/settings-registry.js';
import { terminalGroup } from '../resources/js/settings/terminal.js';
import { appearanceGroup } from '../resources/js/settings/appearance.js';
import { toolDef, SURFACES, EXCLUDED } from '../resources/js/settings/tools.js';

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
const fakeStore = (state = {}) => ({ section: (n) => state[n] || {}, patchSection: () => true });

test('on by default; off is stored, on stores nothing', () => {
  const st = fakeStorage();
  const pm = createProseMode({ storage: st, search: '' });
  assert.equal(pm.get(), 'smart');
  const heard = [];
  pm.subscribe((m) => heard.push(m));
  assert.equal(pm.set('mono'), true);
  assert.equal(st.m.get(PROSE_KEY), 'mono');
  assert.equal(createProseMode({ storage: st, search: '' }).get(), 'mono', 'off stays off at the next load');
  assert.equal(pm.toggle(), true);
  assert.equal(pm.get(), 'smart');
  assert.equal(st.m.has(PROSE_KEY), false);
  assert.deepEqual(heard, ['mono', 'smart']);
  assert.equal(pm.set('serif'), false, 'an unknown mode is refused');
});

test('migration (item 302): a stored "off" stays off, a stored "on" stays on, nothing or junk is the new default', () => {
  const of = (init) => createProseMode({ storage: fakeStorage(init), search: '' }).get();
  assert.equal(of({ [PROSE_KEY]: 'mono' }), 'mono');
  assert.equal(of({ [PROSE_KEY]: 'smart' }), 'smart');
  assert.equal(of({}), 'smart', 'the old default stored nothing');
  assert.equal(of({ [PROSE_KEY]: 'serif' }), 'smart');
});

test('?prose=1 / ?prose=0 override for the page; choosing ends the override', () => {
  assert.equal(urlProse('?prose=1'), 'smart');
  assert.equal(urlProse('?a=b&prose=0'), 'mono');
  assert.equal(urlProse('?prose=maybe'), null);
  const st = fakeStorage({ [PROSE_KEY]: 'smart' });
  const pm = createProseMode({ storage: st, search: '?prose=0' });
  assert.equal(pm.get(), 'mono');
  assert.equal(pm.overridden(), true);
  assert.equal(st.m.get(PROSE_KEY), 'smart', 'the flag stores nothing');
  pm.set('smart');
  assert.equal(pm.overridden(), false);
  assert.equal(pm.get(), 'smart');
});

test('Terminal > Prose text: one switch through the manager, off with WebGL with the reason', () => {
  const pm = createProseMode({ storage: fakeStorage(), search: '' });
  const calls = [];
  const manager = { setProseText(v) { calls.push(v); pm.set(v); } };
  const group = (win) => ({ ...appearanceGroup, entries: () => appearanceGroup.entries({ storage: fakeStorage(), win, proseMode: pm }) });
  const s = createSettings({ groups: [group({})], deps: { stateStore: fakeStore(), manager } });
  assert.equal(s.get('terminal.text'), true);
  assert.equal(s.set('terminal.text', false), true);
  assert.deepEqual(calls, ['mono']);
  assert.equal(s.get('terminal.text'), false);
  assert.equal(s.snapshot().entries.filter((e) => /Prose text|^Text$/.test(e.label)).length, 1, 'one prose switch');
  const entry = s.snapshot().entries.find((e) => e.id === 'terminal.text');
  assert.equal(entry.kind, 'toggle');
  assert.notEqual(entry.applies, false);
  const gl = createSettings({ groups: [group({ tmuxtogo_webgl: true })], deps: { stateStore: fakeStore(), manager } });
  const glEntry = gl.snapshot().entries.find((e) => e.id === 'terminal.text');
  assert.equal(glEntry.applies, false);
  assert.equal(glEntry.reason, WEBGL_REASON);
});

test('the Tools entry toggles through the manager; tray only (the phone gets it in phase 4)', () => {
  const t = toolDef('tools.proseText');
  let mode = 'mono';
  const deps = { manager: { proseText: () => mode, toggleProseText() { mode = mode === 'smart' ? 'mono' : 'smart'; } } };
  assert.equal(t.on(deps), false);
  assert.equal(t.run(deps), true);
  assert.equal(mode, 'smart');
  assert.equal(t.on(deps), true);
  assert.match(t.label(deps), /Prose/);
  assert.ok(SURFACES.tray.includes('tools.proseText'));
  assert.ok(!SURFACES.host.includes('tools.proseText') && EXCLUDED.host['tools.proseText']);
});

test('?prose=debug: Smart for the page with the debug readout; setDebug toggles it and is heard', () => {
  assert.equal(urlProse('?prose=debug'), 'smart');
  assert.equal(urlDebug('?prose=debug'), true);
  assert.equal(urlDebug('?prose=1'), false);
  const pm = createProseMode({ storage: fakeStorage(), search: '?prose=debug' });
  assert.equal(pm.get(), 'smart');
  assert.equal(pm.debug(), true);
  let heard = 0;
  pm.subscribe(() => { heard++; });
  assert.equal(pm.setDebug(false), false);
  assert.equal(heard, 1);
});

test('the screen-wide gate is off by default; ?prose-gate=1/0 and setGate switch it', () => {
  const st = fakeStorage();
  const pm = createProseMode({ storage: st, search: '' });
  assert.equal(pm.gate(), false);
  pm.setGate(true);
  assert.equal(st.m.get(PROSE_GATE_KEY), '1');
  assert.equal(pm.gate(), true);
  assert.equal(urlGate('?prose-gate=1'), true);
  assert.equal(urlGate('?prose-gate=0'), false);
  assert.equal(createProseMode({ storage: st, search: '?prose-gate=0' }).gate(), false, 'the URL wins for the page');
});

test('Markdown marks: its own switch, on by default, ?prose-md=0/1; never touches Smart', () => {
  assert.deepEqual([urlMd('?prose-md=0'), urlMd('?prose-md=1'), urlMd('')], [false, true, null]);
  const st = fakeStorage({ [PROSE_KEY]: 'smart' });
  const pm = createProseMode({ storage: st, search: '' });
  assert.equal(pm.md(), true, 'on by default');
  let heard = 0;
  pm.subscribe(() => { heard++; });
  assert.equal(pm.setMd(false), false);
  assert.equal(st.m.get(PROSE_MD_KEY), '0');
  assert.equal(pm.get(), 'smart', 'Smart untouched');
  assert.equal(st.m.get(PROSE_KEY), 'smart');
  assert.equal(pm.setMd(true), true);
  assert.equal(st.m.has(PROSE_MD_KEY), false, 'on stores nothing');
  assert.equal(heard, 2, 'the layer hears each change');
  pm.set('mono');
  assert.equal(pm.md(), true, 'Text does not touch it either');
  const flag = createProseMode({ storage: fakeStorage(), search: '?prose-md=0' });
  assert.equal(flag.md(), false);
  flag.setMd(true);
  assert.equal(flag.md(), true, 'choosing ends the override');
});

test('Terminal > Markdown marks: a toggle; applies only with Smart (and not with WebGL)', () => {
  const pm = createProseMode({ storage: fakeStorage({ [PROSE_KEY]: 'mono' }), search: '' });
  const group = (win) => ({ ...terminalGroup, entries: () => terminalGroup.entries({ storage: fakeStorage(), win, proseMode: pm }) });
  const s = createSettings({ groups: [group({})], deps: { stateStore: fakeStore() } });
  const entry = () => s.snapshot().entries.find((e) => e.id === 'terminal.proseMarks');
  assert.equal(s.get('terminal.proseMarks'), true);
  assert.equal(entry().applies, false, 'Monospace: no effect');
  pm.set('smart');
  assert.notEqual(entry().applies, false);
  assert.equal(s.set('terminal.proseMarks', false), true);
  assert.equal(pm.md(), false);
  assert.equal(pm.get(), 'smart', 'turning it off leaves Smart on');
  const gl = createSettings({ groups: [group({ tmuxtogo_webgl: true })], deps: { stateStore: fakeStore() } });
  assert.equal(gl.snapshot().entries.find((e) => e.id === 'terminal.proseMarks').applies, false);
});

test('phone preview: a native host decides alone (setHost); the desktop is unchanged', () => {
  const st = fakeStorage({ [PROSE_KEY]: 'smart', [PROSE_MD_KEY]: '0' });
  const desk = createProseMode({ storage: st, search: '', host: () => null });
  assert.equal(desk.hosted(), false);
  assert.equal(desk.get(), 'smart', 'the desktop keeps its stored choice');
  const pm = createProseMode({ storage: st, search: '?prose=1&prose-md=1', host: () => false });
  assert.equal(pm.hosted(), true);
  assert.equal(pm.get(), 'mono', 'hosted without the flag: Monospace');
  assert.equal(pm.md(), false);
  const heard = [];
  pm.subscribe((m) => heard.push(m));
  assert.equal(pm.set('smart'), false, 'the page cannot turn it on');
  assert.equal(pm.toggle(), false);
  assert.equal(pm.setHost(true), true);
  assert.equal(pm.get(), 'smart');
  assert.equal(pm.md(), true, 'marks come with it');
  assert.equal(pm.setHost(true), false, 'the same value again changes nothing');
  pm.setHost(false);
  assert.deepEqual(heard, ['smart', 'mono']);
  const init = createProseMode({ storage: st, search: '', host: () => true });
  assert.equal(init.get(), 'smart', "the host's init profile holds before the bridge is up");
});
