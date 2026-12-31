// Item 106 phase 4: remote services when an app hosts the page (host-bridge.js feature
// `services`, service-frames.js host display). A service picked in the page posts
// openService and draws nothing; a window picked afterwards posts closeService; the app's
// command openService { name } picks it as the page's lists do; state carries services,
// launcher and focusedItem. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostBridge, SERVICES_FEATURE, SERVICES_COMMANDS, servicesState } from '../resources/js/host-bridge.js';
import { ServiceFrames } from '../resources/js/service-frames.js';
import { instanceItem } from '../resources/js/view-item.js';

// An in-memory common store: the sections ServiceInstances keeps its instances in.
function memStore() {
  const state = {}; const subs = new Set();
  return {
    loadedOnce: false,
    section: (n) => state[n] || {},
    patchSection(n, p) { state[n] = { ...(state[n] || {}), ...p }; for (const f of subs) f(); return true; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const recorder = () => {
  const msgs = [];
  return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) };
};

function stubModel(services, launcher = true) {
  const subs = new Set();
  return {
    services, launcher,
    byName(n) { return this.services.find((s) => s.name === n) || null; },
    items() { return []; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    refresh() {},
    emit() { for (const f of subs) f(); },
  };
}

function fakeManager({ hosted = true, services = [{ name: 'grafana', url: 'http://127.0.0.1:40123/', frameable: false, alive: true }], launcher = true } = {}) {
  const opened = [];
  const visits = [];
  const m = {
    hosted,
    toolbar: { copyMode: false, collapsed: true, updateComplete: Promise.resolve(true) },
    sidebar: { collapsed: true },
    focusedView: { id: 'v1' },
    focusedUnit: null,
    units: [],
    visits,
    opened,
    noteItemAccess(it) { visits.push(it.id); },
    _itemOf(v) { return v ? { kind: 'tmux', id: '@3' } : null; },
    pickItem(it) { m.services.open(it); },
  };
  const win = { open: (u) => opened.push(u) };
  m.services = new ServiceFrames(m, { win, model: stubModel(services, launcher), store: memStore(), strip: {} });
  return m;
}

async function hostedPage(opts) {
  const h = recorder();
  const m = fakeManager(opts);
  const b = createHostBridge({ handler: h, schedule: (fn) => setTimeout(fn, 0) });
  b.attach(m);
  await tick();
  return { h, m, b };
}

test('hello lists the services feature and openService; state carries services, launcher, focusedItem', async () => {
  const { h } = await hostedPage();
  const hello = h.msgs.find((x) => x.type === 'hello');
  assert.ok(hello.features.includes(SERVICES_FEATURE));
  for (const c of SERVICES_COMMANDS) assert.ok(hello.commands.includes(c));
  assert.deepEqual(hello.state.services, [{ name: 'grafana', url: 'http://127.0.0.1:40123/', frameable: false, alive: true }]);
  assert.equal(hello.state.launcher, true);
  assert.equal(hello.state.focusedItem, 'tmux:@3');
});

test('a manager without services: no feature, no command, no fields', async () => {
  const h = recorder();
  const m = fakeManager();
  delete m.services;
  createHostBridge({ handler: h, schedule: (fn) => setTimeout(fn, 0) }).attach(m);
  await tick();
  const hello = h.msgs.find((x) => x.type === 'hello');
  assert.ok(!hello.features.includes(SERVICES_FEATURE));
  assert.ok(!hello.commands.includes('openService'));
  assert.equal(hello.state.services, undefined);
});

test('hosted: a service pick posts openService, draws no cover, opens no tab, and is a visit', async () => {
  const { h, m, b } = await hostedPage();
  assert.equal(b.command('openService', { name: 'grafana' }), true);
  const msg = h.msgs.find((x) => x.type === 'openService');
  assert.deepEqual(msg, { type: 'openService', name: 'grafana', url: 'http://127.0.0.1:40123/', frameable: false });
  assert.deepEqual(m.opened, [], 'no browser tab');
  assert.equal(m.visits.length, 1);
  assert.match(m.visits[0], /^svcinst:[0-9a-f]{16}$/);
  assert.equal(m.services.instances.all()[0].service, 'grafana', 'the app\'s pick is an instance');
  // A window picked in the page: the app's region closes, once.
  assert.equal(m.services.closeHosted(), true);
  assert.equal(m.services.closeHosted(), false);
  assert.equal(h.msgs.filter((x) => x.type === 'closeService').length, 1);
});

test('openService refuses an unknown name, a bad argument, and no launcher', async () => {
  const { h, b } = await hostedPage();
  assert.equal(b.command('openService', { name: 'nope' }), false);
  assert.equal(b.command('openService', {}), false);
  assert.equal(b.command('openService', 'grafana'), false);
  const off = await hostedPage({ launcher: false });
  assert.equal(off.b.command('openService', { name: 'grafana' }), false);
  assert.deepEqual(off.h.msgs.find((x) => x.type === 'hello').state.services, []);
  assert.equal(h.msgs.filter((x) => x.type === 'openService').length, 0);
});

test('not hosted (desktop): the bridge host is ignored; an unframeable service opens a browser tab', async () => {
  const { h, m } = await hostedPage({ hosted: false });
  const inst = m.services.instances.create('grafana');
  m.services.open(instanceItem(inst.id, { name: 'grafana', service: 'grafana' }));
  assert.deepEqual(m.opened, ['http://127.0.0.1:40123/']);
  assert.equal(h.msgs.filter((x) => x.type === 'openService').length, 0);
  assert.equal(m.services.closeHosted(), false);
});

test('a services change is a new state message', async () => {
  const { h, m } = await hostedPage();
  m.services.model.services = [];
  m.services.model.emit();
  await tick(); await tick();
  const st = [...h.msgs].reverse().find((x) => x.type === 'state')?.state;
  assert.deepEqual(st?.services, []);
});

test('servicesState with no launcher lists nothing', () => {
  const m = fakeManager({ launcher: false });
  assert.deepEqual(servicesState(m), { services: [], launcher: false, focusedItem: 'tmux:@3' });
});

// Item 106 security: a private service is shown by its open address (the one-step sign-in
// that sets its cookie); what the visit records, and state, keep the plain address.
test('private service: the app and a browser tab get the open address; the visit keeps the plain one', async () => {
  const open = 'http://127.0.0.1:40123/__tmuxtogo/service-auth?ticket=T&to=%2F';
  const services = [{ name: 'nb', url: 'http://127.0.0.1:40123/', open, frameable: false, alive: true }];
  const { h, m, b } = await hostedPage({ services });
  assert.equal(b.command('openService', { name: 'nb' }), true);
  assert.equal(h.msgs.find((x) => x.type === 'openService').url, open);
  assert.equal(m.visits.length, 1);
  assert.match(m.visits[0], /^svcinst:/);
  const desk = fakeManager({ hosted: false, services });
  desk.services.open(instanceItem(desk.services.instances.create('nb').id, { name: 'nb', service: 'nb' }));
  assert.deepEqual(desk.opened, [open], 'the browser tab signs in');
});

test('hosted, host takes instances: openService names the instance, focusedItem is it until a window closes the region', async () => {
  const h = recorder();
  const m = fakeManager();
  const b = createHostBridge({ handler: h, schedule: (fn) => setTimeout(fn, 0), init: { v: 1, profile: { serviceInstances: true } } });
  b.attach(m);
  await tick();
  assert.equal(b.command('openService', { name: 'grafana' }), true);
  const inst = m.services.instances.all()[0];
  assert.equal(h.msgs.find((x) => x.type === 'openService').instance, `svcinst:${inst.id}`);
  assert.equal(b.getState().focusedItem, `svcinst:${inst.id}`);
  m.services.closeHosted();
  assert.notEqual(b.getState().focusedItem, `svcinst:${inst.id}`);
});

test('servicesState tells the host why the last list ask failed (the list itself is kept by the model)', () => {
  const m = fakeManager();
  m.services.model = { launcher: true, services: [{ name: 'grafana', url: 'http://127.0.0.1:40123/', alive: true }], lastPoll: '502' };
  const st = servicesState(m);
  assert.equal(st.servicesPoll, '502');
  assert.equal(st.launcher, true);
  assert.equal(st.services.length, 1);
});

// The bar's × leaves the instance open and moves the pane on, as closing a recents tab does;
// only closeInstance (the sidebar row's kill) removes it.
function coverUnit(m, id) {
  const el = { dataset: {}, style: {}, inert: false, setAttribute() {}, removeAttribute() {}, remove() {}, isConnected: true };
  const e = m.services.residents.open(id, () => ({ el, service: 'grafana', id }));
  const u = { serviceCover: e, region: {} };
  e.shown = true; e.place = u;
  m.units = [u];
  return { e, u };
}

test('bar ×: the instance stays (record, frame, recents/last-used item) and the pane moves to the next view', async () => {
  const m = fakeManager({ hosted: false });
  const inst = m.services.instances.create('grafana', { path: '/' });
  const { e, u } = coverUnit(m, inst.id);
  const put = [];
  m._pickWindowFor = () => ({ id: '@7', session: 's1' });
  m._putWindowIn = (pane, id, session, o) => put.push({ pane, id, session, why: o.why });
  m.noteItemAccess({ id: `svcinst:${inst.id}` });
  assert.equal(m.services.stepAside(inst.id), true);
  assert.deepEqual(put, [{ pane: u, id: '@7', session: 's1', why: 'close' }], 'switched like removeRecent does');
  assert.equal(u.serviceCover, null);
  assert.equal(e.shown, false, 'hidden, not closed');
  assert.ok(m.services.instances.has(inst.id), 'instance record kept');
  assert.equal(m.services.residents.get(inst.id), e, 'resident frame kept');
  assert.ok(m.services.instances.byService('grafana').some((i) => i.id === inst.id), 'still listed (Exposé / Last used read the instances)');
  assert.equal(m.visits.length, 1);
});

test('bar ×: with no other view to go to the instance is still kept', () => {
  const m = fakeManager({ hosted: false });
  const inst = m.services.instances.create('grafana', { path: '/' });
  coverUnit(m, inst.id);
  m._pickWindowFor = () => null;
  m._putWindowIn = () => assert.fail('nowhere to go');
  assert.equal(m.services.close(m.units[0]), true);
  assert.ok(m.services.instances.has(inst.id));
});

test('sidebar kill (closeInstance) is what removes the instance', () => {
  const m = fakeManager({ hosted: false });
  const inst = m.services.instances.create('grafana', { path: '/' });
  coverUnit(m, inst.id);
  assert.equal(m.services.closeInstance(inst.id), true);
  assert.ok(!m.services.instances.has(inst.id));
  assert.equal(m.services.residents.get(inst.id) ?? undefined, undefined);
});

test('stepAside (item 329): an instance shown in the app\'s region closes the region and stays listed; one not shown does nothing', () => {
  const m = fakeManager({ hosted: true });
  let closed = 0;
  m.services.host = { open: () => true, close: () => { closed++; return true; } };
  const inst = m.services.instances.create('grafana', { path: '/' });
  const other = m.services.instances.create('grafana', { path: '/x' });
  assert.equal(m.services.stepAside(inst.id), false, 'not shown yet');
  assert.equal(m.services.open(instanceItem(inst.id, { name: inst.name, service: 'grafana' })), true);
  assert.equal(m.services.stepAside(other.id), false, 'another instance is not the shown one');
  assert.equal(m.services.stepAside('nope'), false);
  assert.equal(closed, 0);
  assert.equal(m.services.stepAside(inst.id), true);
  assert.equal(closed, 1);
  assert.equal(m.services.hostShownInstance(), null);
  assert.ok(m.services.instances.has(inst.id), 'instance kept');
  assert.equal(m.services.stepAside(inst.id), false, 'no longer shown');
});

test('stepAsideServiceInstance is a services command', () => {
  assert.ok(SERVICES_COMMANDS.includes('stepAsideServiceInstance'));
});

test('servicePreview (item 354c) is a services command; it stores the app\'s picture for a known instance only', () => {
  assert.ok(SERVICES_COMMANDS.includes('servicePreview'));
  const m = fakeManager({ hosted: true });
  const inst = m.services.instances.create('grafana', { path: '/' });
  const image = 'data:image/jpeg;base64,/9j/4AAQ';
  assert.equal(m.services.putHostShot(inst.id, image), true, 'known instance, not shown: kept');
  assert.equal(m.services.shot(instanceItem(inst.id, { name: inst.name, service: 'grafana' })), image);
  assert.equal(m.services.putHostShot('nope', image), false, 'unknown instance');
  assert.equal(m.services.putHostShot(inst.id, 'data:text/html;base64,AAAA'), false);
});

// Resume (user report 2026-12-19): the app resumes a dropped connection with a new launcher, whose
// sign-in tickets differ; the page keeps the instance the app shows. Its old cookie is refused, so the
// page hands the app the new sign-in address for that instance, once per change, never per poll.
test('hosted: a new sign-in address for the shown instance is posted again as openService (renewed), once', async () => {
  const svc = (ticket, port = 40123) => ({ name: 'grafana', url: `http://127.0.0.1:${port}/`, frameable: false, alive: true,
    open: `http://127.0.0.1:${port}/__tmuxtogo/service-auth?ticket=${ticket}&to=%2F` });
  const { h, m, b } = await hostedPage({ services: [svc('T1')] });
  await b.setProfile?.({ serviceInstances: true });
  assert.equal(b.command('openService', { name: 'grafana' }), true);
  const opens = () => h.msgs.filter((x) => x.type === 'openService');
  assert.equal(opens().length, 1);
  assert.equal(opens()[0].url, svc('T1').open);
  assert.equal(opens()[0].renewed, undefined, 'a pick is not a renewal');
  assert.match(opens()[0].instance || '', /^svcinst:/, 'the host takes instances');
  const visits = m.visits.length;
  // A poll with the same list: nothing is posted.
  m.services.model.emit();
  assert.equal(opens().length, 1, 'an unchanged address is not posted again');
  // The launcher restarted: a new ticket.
  m.services.model.services = [svc('T2')];
  m.services.model.emit();
  assert.equal(opens().length, 2);
  const re = opens()[1];
  assert.equal(re.url, svc('T2').open);
  assert.equal(re.name, 'grafana');
  assert.equal(re.renewed, true);
  assert.equal(re.instance, opens()[0].instance, 'the same instance');
  assert.equal(m.visits.length, visits, 'a renewal is no visit');
  m.services.model.emit();
  assert.equal(opens().length, 2, 'posted once per change');
  // A new local port too.
  m.services.model.services = [svc('T3', 40200)];
  m.services.model.emit();
  assert.equal(opens().length, 3);
  assert.equal(opens()[2].url, svc('T3', 40200).open);
  // No launcher answering for a while (the list is gone): nothing; the instance is not shown any more
  // after closeService: nothing.
  assert.equal(m.services.closeHosted(), true);
  m.services.model.services = [svc('T4')];
  m.services.model.emit();
  assert.equal(opens().length, 3, 'a closed region is not reopened');
});

test('hosted: a service not shown gets no renewal when its ticket changes', async () => {
  const svc = (ticket) => ({ name: 'grafana', url: 'http://127.0.0.1:40123/', frameable: false, alive: true,
    open: `http://127.0.0.1:40123/__tmuxtogo/service-auth?ticket=${ticket}&to=%2F` });
  const { h, m } = await hostedPage({ services: [svc('T1')] });
  m.services.instances.create('grafana');
  m.services.model.services = [svc('T2')];
  m.services.model.emit();
  assert.equal(h.msgs.filter((x) => x.type === 'openService').length, 0);
});

test('hosted: the shown service is the sidebar\'s focused view at once, so no window row is current; closed, the rows are again', async () => {
  const { sidebarCover } = await import('../resources/js/captures-panel.js');
  const { m, b } = await hostedPage();
  let refreshes = 0;
  m._refreshToolbar = () => { refreshes += 1; };
  const under = { kind: 'window', id: '@3' };
  assert.equal(sidebarCover(m.services.hostShownItem(), under), '', 'nothing shown: the window row is current');
  assert.equal(b.command('openService', { name: 'grafana' }), true);
  assert.ok(refreshes >= 1, 'the open redraws the sidebar\'s rows');
  assert.match(sidebarCover(m.services.hostShownItem(), under), /^svcinst:/, 'shown in the app\'s region: no window row is current');
  const n = refreshes;
  assert.equal(m.services.closeHosted(), true, 'a window row tap (goToWindowIn) closes the service');
  assert.ok(refreshes > n, 'the close redraws them');
  assert.equal(sidebarCover(m.services.hostShownItem(), under), '');
});

// The power pass (2026-12-26): the services list is asked every 30 s only while the page
// is on screen (90 s on an expensive path), never while hidden, and at once when shown
// again; the pictures' timer runs only while a service is shown in the page.
test('services poll: on screen only, slower on an expensive path; no picture timer with none shown', async () => {
  const timers = new Map(); let nextId = 1;
  const listeners = {};
  const doc = { visibilityState: 'visible', addEventListener: (t, f) => { (listeners[t] ||= []).push(f); } };
  const win = {
    document: doc,
    setInterval: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; },
    clearInterval: (id) => { timers.delete(id); },
    setTimeout: () => 0,
  };
  let refreshes = 0;
  const model = stubModel([{ name: 'nb', url: 'http://127.0.0.1:40124/', frameable: true, alive: true }]);
  model.refresh = async () => { refreshes++; };
  model.failures = 0;
  const m = fakeManager();
  const sf = new ServiceFrames(m, { win, model, store: memStore(), strip: {} });
  sf.start();
  await tick();
  const periods = () => [...timers.values()].map((t) => t.ms).sort((a, b) => a - b);
  assert.deepEqual(periods(), [30000], 'only the list poll: no service is shown, so no picture timer');
  assert.equal(refreshes, 1);
  sf.setExpensivePath(true);
  assert.deepEqual(periods(), [90000]);
  doc.visibilityState = 'hidden';
  for (const f of listeners.visibilitychange) f();
  assert.deepEqual(periods(), [], 'hidden: no timer at all');
  doc.visibilityState = 'visible';
  for (const f of listeners.visibilitychange) f();
  await tick();
  assert.deepEqual(periods(), [90000]);
  assert.equal(refreshes, 2, 'shown again: asked at once');
  sf.setExpensivePath(false);
  assert.deepEqual(periods(), [30000]);
});

// The host's flip or revert passing through a service (lastUsedStep with a seq): the service it shows
// or leaves is posted with hop: seq, so the app tells the view passing through from a pick (its open
// flip sequence stays open, a reverted picker stays up). A pick, a commit or a cancel posts no hop.
test('hosted: a service the host\'s flip or revert shows or leaves carries hop: seq; a pick carries none', async () => {
  const { h, m, b } = await hostedPage();
  const inst = () => {
    m.services.openService('grafana');
    return m.services.instances.all()[0];
  };
  const first = inst();   // a pick: no hop
  assert.equal(h.msgs.filter((x) => x.type === 'openService').at(-1).hop, undefined, 'a pick has no hop');
  m.services.closeHosted();
  assert.equal(h.msgs.filter((x) => x.type === 'closeService').at(-1).hop, undefined, 'a page close has no hop');
  const item = instanceItem(first.id, { name: first.name, service: 'grafana' });
  let flips = 0;
  m.hostLastUsedStep = (args) => {
    if (args.back === 1) { flips += 1; return flips % 2 ? m.services.open(item, { quiet: true }) : m.services.closeHosted(); }
    if (args.revert === true) return m.services.open(item, { quiet: true });
    if (args.commit === true || args.cancel === true) { m.services.closeHosted(); return true; }
    return false;
  };
  const visits = m.visits.length;
  assert.equal(b.command('lastUsedStep', { back: 1, seq: 4 }), true);
  assert.equal(h.msgs.filter((x) => x.type === 'openService').at(-1).hop, 4, 'the flip onto the service');
  assert.equal(b.command('lastUsedStep', { back: 1, seq: 5 }), true);
  assert.equal(h.msgs.filter((x) => x.type === 'closeService').at(-1).hop, 5, 'the flip off it');
  assert.equal(b.command('lastUsedStep', { revert: true, seq: 5 }), true);
  assert.equal(h.msgs.filter((x) => x.type === 'openService').at(-1).hop, 5, 'the revert back onto it');
  assert.equal(m.visits.length, visits, 'no hop is a visit');
  assert.equal(b.command('lastUsedStep', { commit: true, seq: 5 }), true);
  assert.equal(h.msgs.filter((x) => x.type === 'closeService').at(-1).hop, undefined, 'a commit is no hop');
  // After the step, the bridge forgets the seq: the next pick has none.
  inst();
  assert.equal(h.msgs.filter((x) => x.type === 'openService').at(-1).hop, undefined, 'a pick after the step');
  // A step without seq (an older host): no hop.
  m.services.closeHosted();
  assert.equal(b.command('lastUsedStep', { back: 1 }), true);
  assert.equal(h.msgs.filter((x) => x.type === 'openService').at(-1).hop, undefined, 'no seq, no hop');
});
