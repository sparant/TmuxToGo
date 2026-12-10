// The services page model (resources/js/services.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../resources/js/services.js';

const resp = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

test('no launcher: a 404 or a network error hides the feature', async () => {
  assert.deepEqual(await S.queryServices(resp(404)), { launcher: false, services: [], why: '404' });
  assert.deepEqual(await S.queryServices(async () => { throw new Error('x'); }), { launcher: false, services: [], why: 'net' });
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

test('ServicesModel: token on the query, emits on change, writes whole lists with message payloads', async () => {
  const urls = [];
  let list = [{ name: 'nb', port: 8888, path: '/lab', url: 'http://127.0.0.1:5/lab', alive: true, frameable: true }];
  const fetchFn = async (u) => { urls.push(u); return { ok: true, status: 200, json: async () => (u.includes('detect') ? [{ port: 8888 }, { port: 3000 }] : list) }; };
  const sent = [];
  const m = new S.ServicesModel({ fetch: fetchFn, token: 'a b', send: (p) => { sent.push(p); return true; } });
  let n = 0;
  m.subscribe(() => n++);
  await m.refresh();
  assert.equal(urls[0], '/_launcher/services?t=a%20b');
  assert.equal(m.launcher, true);
  assert.equal(n, 1);
  await m.refresh();
  assert.equal(n, 1, 'unchanged: no emit');
  assert.equal(m.items()[0].ref, 'service:nb');
  assert.equal(m.add({ name: 'web', port: 3000 }), true);
  assert.deepEqual(JSON.parse(sent[0]), [{ name: 'nb', port: 8888, path: '/lab' }, { name: 'web', port: 3000 }]);
  m.edit('nb', { name: 'nb', port: 9999, path: '' });
  assert.deepEqual(JSON.parse(sent[1]), [{ name: 'nb', port: 9999 }]);
  m.remove('nb');
  assert.equal(sent[2], '[]');
  assert.throws(() => m.add({ name: 'bad name', port: 1 }));
  assert.deepEqual(await m.detect(), [{ port: 3000 }]);
  assert.equal(urls.at(-1), '/_launcher/services/detect?t=a%20b');
});

test('ServicesModel: no launcher shows no items', async () => {
  const m = new S.ServicesModel({ fetch: async () => ({ ok: false, status: 404, json: async () => null }) });
  await m.refresh();
  assert.equal(m.launcher, false);
  assert.deepEqual(m.items(), []);
  assert.equal(S.withToken('/x', ''), '/x');
});

test('ServicesModel: an older answer arriving after a newer one is dropped', async () => {
  const pending = [];
  const fetchFn = () => new Promise((res) => pending.push(res));
  const m = new S.ServicesModel({ fetch: fetchFn });
  const a = m.refresh();
  const b = m.refresh();
  const answer = (list) => ({ ok: true, status: 200, json: async () => list });
  pending[1](answer([{ name: 'new', url: 'u' }]));
  await b;
  pending[0](answer([{ name: 'old', url: 'u' }]));
  await a;
  assert.deepEqual(m.services.map((s) => s.name), ['new']);
});

// Item 106 security: Public / Private per service; absent is private.
test('public flag: stored only when public, kept by edits, items carry it, open address', async () => {
  assert.equal(S.editPayload([{ name: 'a', port: 1, public: true }, { name: 'b', port: 2, public: false }, { name: 'c', port: 3 }]),
    '[{"name":"a","port":1,"public":true},{"name":"b","port":2},{"name":"c","port":3}]');
  const list = [
    { name: 'pub', port: 3000, url: 'http://127.0.0.1:3000/', open: 'http://127.0.0.1:3000/', public: true, publicPort: 3000 },
    { name: 'old', port: 8888, url: 'http://127.0.0.1:5/', open: 'http://127.0.0.1:5/__tmuxtogo/service-auth?ticket=x&to=%2F' },
  ];
  const sent = [];
  const m = new S.ServicesModel({ fetch: async () => ({ ok: true, json: async () => list }), send: (p) => { sent.push(p); return true; } });
  await m.refresh();
  assert.deepEqual(m.editable(), [{ name: 'pub', port: 3000, path: '', public: true }, { name: 'old', port: 8888, path: '', public: false }]);
  const it = m.items();
  assert.equal(it[0].public, true); assert.equal(it[0].publicPort, 3000);
  assert.equal(it[1].public, false); assert.equal(it[1].publicPort, 0);
  m.edit('old', { name: 'old', port: 8888, path: '', public: true });
  assert.deepEqual(JSON.parse(sent[0]), [{ name: 'pub', port: 3000, public: true }, { name: 'old', port: 8888, public: true }]);
  m.edit('pub', { name: 'pub', port: 3000, path: '', public: false });
  assert.deepEqual(JSON.parse(sent[1]), [{ name: 'pub', port: 3000 }, { name: 'old', port: 8888 }]);
  assert.equal(S.openAddress(list[1]), list[1].open);
  assert.equal(S.openAddress({ url: 'http://127.0.0.1:9/' }), 'http://127.0.0.1:9/');
  assert.equal(S.openAddress(null), '');
});

// Item 287b: a 403 is a launcher refusing the token (stale), not "no launcher".
test('queryServices: 403 is stale, 404 and network errors stay hidden', async () => {
  assert.deepEqual(await S.queryServices(resp(403)), { launcher: false, services: [], stale: true, why: '403' });
  assert.deepEqual(await S.queryServices(resp(404)), { launcher: false, services: [], why: '404' });
});

test('ServicesModel: 403 marks stale and clears the stored token once; 404 does neither', async () => {
  let cleared = 0;
  const m = new S.ServicesModel({ fetch: resp(403), token: 'old', onStale: () => { cleared++; } });
  await m.refresh();
  assert.equal(m.stale, true);
  assert.equal(m.launcher, false);
  assert.equal(cleared, 1);
  await m.refresh();
  assert.equal(cleared, 1);
  const h = new S.ServicesModel({ fetch: resp(404), token: '', onStale: () => { cleared++; } });
  await h.refresh();
  assert.equal(h.stale, false);
  assert.equal(h.launcher, false);
  assert.equal(cleared, 1);
});

test('item 298: the port-differs note shows only on a mismatch', () => {
  const same = { name: 'a', port: 8080, localPort: 8080, remotePort: 8080, url: 'http://127.0.0.1:8080/' };
  const diff = { name: 'b', port: 8080, localPort: 57933, remotePort: 8080, mismatch: true, url: 'http://127.0.0.1:57933/' };
  assert.equal(S.portsDiffer(same), false);
  assert.equal(S.portDiffersNote(same), '');
  assert.equal(S.portDiffersNote({ name: 'old', port: 1, url: 'x' }), '');
  assert.equal(S.portsDiffer(diff), true);
  assert.equal(S.portDiffersNote(diff), "Port differs: links to 8080 won't open");
  const [it] = S.serviceItems([diff]);
  assert.equal(it.mismatch, true); assert.equal(it.localPort, 57933); assert.equal(it.remotePort, 8080);
});

// A failed poll keeps the last good list (the app's service region blanked when a single poll failed).
const flaky = (...answers) => { const q = [...answers]; return async () => { const a = q.length > 1 ? q.shift() : q[0]; if (a === 'net') throw new Error('x'); return { ok: a.status < 400, status: a.status, json: async () => a.body }; }; };
const good = { status: 200, body: [{ name: 'web', url: 'http://127.0.0.1:5/', port: 80, alive: true }] };

test('ServicesModel: one failed poll keeps the list; the second in a row is "no launcher"; an answer resets', async () => {
  for (const bad of [{ status: 404 }, { status: 502 }, 'net']) {
    const m = new S.ServicesModel({ fetch: flaky(good, bad, bad, good, bad) });
    await m.refresh();
    assert.equal(m.launcher, true);
    await m.refresh();
    assert.equal(m.launcher, true, 'one failure keeps the list');
    assert.equal(m.services.length, 1);
    assert.equal(m.items().length, 1);
    assert.notEqual(m.lastPoll, 'ok');
    await m.refresh();
    assert.equal(m.launcher, false, 'two in a row is gone');
    assert.deepEqual(m.services, []);
    await m.refresh();
    assert.equal(m.launcher, true);
    assert.equal(m.lastPoll, 'ok');
    await m.refresh();
    assert.equal(m.launcher, true, 'the count restarted after an answer');
  }
});

test('ServicesModel: a failed poll before any list stays "no launcher"; a repeat emits nothing', async () => {
  const m = new S.ServicesModel({ fetch: flaky({ status: 404 }) });
  let n = 0; m.subscribe(() => n++);
  await m.refresh(); await m.refresh();
  assert.equal(m.launcher, false);
  assert.equal(n, 1, "the first answer emits, the repeat does not");
});

test('ServicesModel: a 403 under the host\'s own token never clears the list; under a page token it goes after two', async () => {
  const denied = { status: 403 };
  let cleared = 0;
  const host = new S.ServicesModel({ fetch: flaky(good, denied), token: 'app', hostToken: true, onStale: () => cleared++ });
  await host.refresh();
  for (let i = 0; i < 4; i++) await host.refresh();
  assert.equal(host.launcher, true);
  assert.equal(host.services.length, 1);
  assert.equal(host.stale, true);
  assert.equal(host.lastPoll, '403');
  const page = new S.ServicesModel({ fetch: flaky(good, denied), token: 'old' });
  await page.refresh(); await page.refresh();
  assert.equal(page.launcher, true);
  await page.refresh();
  assert.equal(page.launcher, false);
  assert.equal(page.stale, true);
});

test('a refused ask carries the first words of the launcher\'s answer, for the log', async () => {
  const withText = (status, text) => async () => ({ ok: false, status, text: async () => text });
  assert.equal((await S.queryServices(withText(502, 'ssh: no session\nafter 12ms'))).why, '502:ssh:_no_session_after_12ms');
  assert.equal((await S.queryServices(withText(403, 'launcher request refused (sign-in)'))).why, '403:launcher_request_refused_(sign-in)');
  assert.equal((await S.queryServices(withText(500, ''))).why, '500');
  assert.equal((await S.queryServices(async () => ({ ok: false, status: 500, text: async () => { throw new Error('x'); } }))).why, '500');
});
