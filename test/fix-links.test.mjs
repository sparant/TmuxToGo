// Fix links (item 298 step 2): the launcher's script (pkg/launch/fixlinks.js) run in a fake
// frame, the page's checks of its messages, the stored answer and the agreed dialogue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as S from '../resources/js/services.js';
import { scriptMessage, leftService } from '../resources/js/service-address.js';
import { AddressHistory } from '../resources/js/service-history.js';

const SRC = readFileSync(new URL('../pkg/launch/fixlinks.js', import.meta.url), 'utf8');
const CFG = {
  links: true,
  parents: ['http://127.0.0.1:7000', 'http://localhost:7000'],
  services: [{ r: 8080, l: 57933, self: true }, { r: 3000, l: 3000 }, { r: 5000, l: 5001, open: true }],
};

function frame({ framed = true } = {}) {
  const posted = []; const opened = []; const on = {};
  const location = new URL('http://127.0.0.1:57933/app/page?x=1');
  const history = {
    pushState(_s, _t, u) { location.href = new URL(u, location).href; },
    replaceState(_s, _t, u) { location.href = new URL(u, location).href; },
  };
  const window = { location, history, open: (...a) => opened.push(a), addEventListener: (n, f) => { on[n] = f; } };
  window.parent = framed ? { postMessage: (m, origin) => posted.push({ m: { ...m }, origin }) } : window;
  window.top = framed ? window.parent : window;
  vm.runInNewContext(SRC.replace('})(__TMUXTOGO_FIX_CONFIG__);', `})(${JSON.stringify(CFG)});`), { window, document: {}, URL });
  const click = (href, { attrs = {}, prevented = false, type = 'click', button = 0 } = {}) => {
    const a = { tagName: 'A', href: new URL(href, location).href, hasAttribute: (n) => n in attrs };
    const ev = { type, button, defaultPrevented: prevented, composedPath: () => [{ tagName: 'SPAN' }, a], preventDefault() { this.defaultPrevented = true; } };
    on[type](ev);
    return { href: a.href, prevented: ev.defaultPrevented };
  };
  return { posted, opened, on, history, location, click };
}

test('a link to the remote port opens the local one, on this origin\'s host', () => {
  const f = frame();
  assert.deepEqual(f.click('http://localhost:8080/docs?q=1#h'), { href: 'http://127.0.0.1:57933/docs?q=1#h', prevented: false });
  assert.deepEqual(f.click('http://127.0.0.1:8080/a'), { href: 'http://127.0.0.1:57933/a', prevented: false });
  assert.deepEqual(f.click('https://localhost:8080/s'), { href: 'http://127.0.0.1:57933/s', prevented: false });
  assert.deepEqual(f.click('http://localhost:57933/own'), { href: 'http://127.0.0.1:57933/own', prevented: false });
});

test('a localhost link on a port that is the same here still moves to this origin\'s host', () => {
  // The sign-in cookie belongs to 127.0.0.1, the host the service is opened at.
  const f = frame();
  assert.equal(f.click('http://localhost:3000/g').prevented, true);
  assert.deepEqual(frame({ framed: false }).click('http://localhost:3000/g'), { href: 'http://127.0.0.1:3000/g', prevented: false });
});

test('own relative links, unknown loopback ports, other schemes and downloads are left alone', () => {
  const f = frame();
  for (const h of ['/x', 'y.html', 'http://localhost:9999/z', 'mailto:a@b.c']) {
    const r = f.click(h);
    assert.equal(r.prevented, false, h);
    assert.equal(r.href, new URL(h, 'http://127.0.0.1:57933/app/page?x=1').href, h);
  }
  assert.equal(f.click('http://localhost:8080/f', { attrs: { download: '' } }).href, 'http://localhost:8080/f');
  assert.equal(f.click('https://example.com/', { prevented: true }).prevented, true);
  assert.equal(f.opened.length, 0);
});

test('another configured service is asked of tmuxtogo; without a frame the link is rewritten', () => {
  const f = frame();
  assert.equal(f.click('http://localhost:3000/g?a=1').prevented, true);
  assert.deepEqual(f.posted.at(-1).m, { tmuxtogo: 'open', port: 3000, path: '/g?a=1' });
  assert.deepEqual(frame({ framed: false }).click('http://localhost:5000/p'), { href: 'http://127.0.0.1:5001/p', prevented: false });
});

test('off-loopback links open outside with noopener', () => {
  const f = frame();
  for (const h of ['https://example.com/a', 'http://192.168.1.4:8080/b', '//other.host/c']) {
    assert.equal(f.click(h).prevented, true, h);
    assert.equal(f.opened.at(-1)[1], '_blank');
    assert.match(f.opened.at(-1)[2], /noopener/);
  }
  assert.equal(f.opened.length, 3);
  assert.equal(f.click('https://example.com/m', { type: 'auxclick', button: 2 }).prevented, false);
  assert.equal(f.click('https://example.com/m', { type: 'auxclick', button: 1 }).prevented, true);
});

test('address changes go to tmuxtogo\'s origins only', () => {
  const f = frame();
  f.history.pushState(null, '', '/two');
  f.history.replaceState(null, '', '/two?b');
  f.on.popstate();
  const says = f.posted.filter((p) => p.origin === CFG.parents[0]).map((p) => `${p.m.how} ${p.m.path}`);
  assert.deepEqual(says, ['load /app/page?x=1', 'push /two', 'replace /two?b', 'pop /two?b']);
  assert.ok(f.posted.every((p) => CFG.parents.includes(p.origin)), 'never "*"');
  assert.equal(frame({ framed: false }).posted.length, 0);
});

test('the page takes a location from this frame and origin; an open request only with Fix links on', () => {
  const win = {};
  const service = { url: 'http://127.0.0.1:57933/', fixLinks: true };
  const data = { tmuxtogo: 'location', how: 'push', path: '/a' };
  const ev = { source: win, origin: 'http://127.0.0.1:57933', data };
  assert.deepEqual(scriptMessage(ev, { frameWindow: win, service }), { kind: 'location', how: 'push', path: '/a' });
  assert.equal(scriptMessage({ ...ev, origin: 'http://127.0.0.1:1' }, { frameWindow: win, service }), null);
  assert.equal(scriptMessage({ ...ev, source: {} }, { frameWindow: win, service }), null);
  // Location only (Fix links off or never answered): the address is still taken.
  for (const fixLinks of [false, undefined]) {
    assert.deepEqual(scriptMessage(ev, { frameWindow: win, service: { ...service, fixLinks } }), { kind: 'location', how: 'push', path: '/a' });
    assert.equal(scriptMessage({ ...ev, data: { tmuxtogo: 'open', port: 3000, path: '/' } }, { frameWindow: win, service: { ...service, fixLinks } }), null);
  }
  assert.equal(scriptMessage(ev, { frameWindow: win, service: { ...service, public: true } }), null);
  for (const path of ['//evil.example/x', '/\\evil', 'http://x/', '/a b', '/__tmuxtogo/service-auth?ticket=1', 5]) {
    assert.equal(scriptMessage({ ...ev, data: { ...data, path } }, { frameWindow: win, service }), null, String(path));
  }
  assert.deepEqual(scriptMessage({ ...ev, data: { tmuxtogo: 'open', port: 3000, path: '/' } }, { frameWindow: win, service }), { kind: 'open', port: 3000, path: '/' });
  assert.equal(scriptMessage({ ...ev, data: { tmuxtogo: 'open', port: '3000', path: '/' } }, { frameWindow: win, service }), null);
});

test('history from the script: push, replace, back and forward in the frame', () => {
  const h = new AddressHistory();
  h.moved('/', 'load'); h.moved('/a', 'push'); h.moved('/a?x', 'replace'); h.moved('/b', 'push');
  assert.deepEqual(h.entries, ['/', '/a?x', '/b']);
  h.moved('/a?x', 'pop'); assert.equal(h.index, 1);
  h.moved('/b', 'pop'); assert.equal(h.index, 2);
  assert.equal(h.back(), '/a?x'); h.moved('/a?x', 'load');
  assert.deepEqual([h.index, h.entries.length], [1, 3]);
});

test('"left the service": only a counted frame load that the launcher did not see', () => {
  const s = { public: false };
  assert.equal(leftService(3, { loads: 3 }, s), true);
  assert.equal(leftService(3, { loads: 4 }, s), false);
  assert.equal(leftService(0, { loads: 0 }, s), false);
  assert.equal(leftService(3, null, s), false);
  assert.equal(leftService(3, { loads: 3 }, { public: true }), false);
});

test('the answer is stored with the service; asked only for an unanswered mismatch', () => {
  const diff = { name: 'nb', port: 8080, url: 'x', mismatch: true, localPort: 57933, remotePort: 8080, canFixLinks: true };
  assert.equal(S.asksToFixLinks(diff), true);
  assert.equal(S.asksToFixLinks({ ...diff, fixLinks: false }), false);
  assert.equal(S.asksToFixLinks({ ...diff, mismatch: false }), false);
  assert.equal(S.asksToFixLinks({ ...diff, canFixLinks: false }), false, 'an older launcher or a public service');
  assert.equal(S.linksFixed(diff), false, 'off by default');
  assert.equal(S.linksFixedNote({ ...diff, fixLinks: true }), 'Links fixed (8080 → 57933)');
  const sent = [];
  const m = new S.ServicesModel({ send: (p) => sent.push(JSON.parse(p)) });
  m.services = [diff, { name: 'b', port: 1, url: 'y', fixLinks: false }, { name: 'c', port: 2, url: 'z' }];
  m.setFixLinks('nb', true);
  assert.deepEqual(sent[0], [{ name: 'nb', port: 8080, fixLinks: true }, { name: 'b', port: 1, fixLinks: false }, { name: 'c', port: 2 }]);
});

test('the dialogue is the agreed text', () => {
  const d = S.fixLinksDialogue('nb', 8080, 57933);
  assert.equal([d.title, ...d.body].join(' '), "nb is on a different port here. On the remote machine nb uses port 8080. Here it's on 57933, because 8080 is already in use on this computer. Links inside nb that name port 8080 won't open. Fix links for this service? Each time a nb screen loads, tmuxtogo adds a small script to it. It runs only inside nb. It does three things: turns links to port 8080 into links to 57933, so they open here; opens links to other websites in your normal browser instead of here; keeps the address bar and back/forward up to date when nb changes screens without reloading. It doesn't read what you type or the content you're viewing, and it doesn't send anything anywhere except to this tmuxtogo. nb itself isn't changed: the script is added on the way to this screen and removed when you turn this off. Some services refuse added scripts; if nb does, it simply works as it does now.");
  assert.deepEqual([d.yes, d.no, d.after], ['Fix links', 'Not now', "You can change this anytime in nb's settings."]);
});

test('item 354b: the snapshot request is read only from window.parent at tmuxtogo\'s origin', () => {
  const f = frame();
  const parent = f.posted; // the frame's parent object records posts; the script needs no document to refuse
  const before = parent.length;
  const win = f.on.message;
  assert.equal(typeof win, 'function');
  // Wrong source or origin: nothing happens (no throw, no post, no rendering started).
  win({ source: {}, origin: CFG.parents[0], data: { tmuxtogo: 'snapshot-request' } });
  win({ source: undefined, origin: CFG.parents[0], data: { tmuxtogo: 'snapshot-request' } });
  assert.equal(parent.length, before); // nothing was posted for the refused asks
});

test('with links off the script rewrites and blocks nothing, reports only its location, and still answers snapshots', () => {
  const posted = []; const on = {};
  const location = new URL('http://127.0.0.1:57933/book.html');
  const history = { pushState(_s, _t, u) { location.href = new URL(u, location).href; }, replaceState() {} };
  const window = { location, history, open: () => { throw new Error('opened'); }, addEventListener: (n, f) => { on[n] = f; } };
  window.parent = { postMessage: (m, o) => posted.push({ m: { ...m }, o }) }; window.top = window.parent;
  vm.runInNewContext(SRC.replace('})(__TMUXTOGO_FIX_CONFIG__);', `})(${JSON.stringify({ ...CFG, links: false })});`), { window, document: {}, URL });
  assert.equal(on.click, undefined); assert.equal(on.auxclick, undefined);   // no link handling at all
  assert.equal(typeof on.message, 'function');
  // Only locations are said, to tmuxtogo's origins, each with a plain path (no page content).
  assert.deepEqual(posted.map((p) => p.m), CFG.parents.map(() => ({ tmuxtogo: 'location', how: 'load', path: '/book.html' })));
  assert.ok(posted.every((p) => CFG.parents.includes(p.o)));
  // A clicked in-page anchor: the page's own jump changes the hash and the script says so.
  posted.length = 0;
  location.hash = '#install';
  on.hashchange();
  assert.deepEqual(posted.filter((p) => p.o === CFG.parents[0]).map((p) => p.m), [{ tmuxtogo: 'location', how: 'pop', path: '/book.html#install' }]);
  posted.length = 0;
  history.pushState(null, '', '/book.html#usage');
  assert.deepEqual(posted.filter((p) => p.o === CFG.parents[0]).map((p) => p.m), [{ tmuxtogo: 'location', how: 'push', path: '/book.html#usage' }]);
});

test('Fix links off: a clicked in-page anchor updates the bar and history with its #fragment', () => {
  const win = {};
  const service = { url: 'http://127.0.0.1:57933/', fixLinks: false };
  const from = (how, path) => scriptMessage({ source: win, origin: 'http://127.0.0.1:57933', data: { tmuxtogo: 'location', how, path } }, { frameWindow: win, service });
  const hist = new AddressHistory();
  const load = from('load', '/book.html');
  hist.moved(load.path, load.how);
  const jump = from('pop', '/book.html#install');
  hist.moved(jump.path, jump.how);
  assert.equal(hist.current, '/book.html#install');
  assert.equal(hist.back(), '/book.html');
});
