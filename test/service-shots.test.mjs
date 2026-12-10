import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ServiceShots, hostPreviewArgs, validShotImage, snapshotMessage, SHOT_MAX_CHARS, SHOT_KEEP, SHOT_KEY, SHOT_MIN_GAP_MS,
} from '../resources/js/service-shots.js';
import { paintServiceArt } from '../resources/js/service-tile-art.js';

const img = (n = 'AAAA') => `data:image/jpeg;base64,${n}`;
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };
const clock = () => { let t = 1e6; const f = () => t; f.tick = (d = SHOT_MIN_GAP_MS + 1) => { t += d; }; return f; };

test('image check: jpeg/png data URLs within the bound only', () => {
  assert.ok(validShotImage(img()));
  assert.ok(validShotImage('data:image/png;base64,QUJD'));
  for (const bad of ['', null, 5, 'data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA', 'http://x/a.png',
    'data:image/jpeg;base64,AA"onerror="x', 'data:image/jpeg;base64,', img('A'.repeat(SHOT_MAX_CHARS))]) assert.equal(validShotImage(bad), false, String(bad).slice(0, 30));
  assert.ok(validShotImage(img('A'.repeat(SHOT_MAX_CHARS - img('').length))));
});

const win = {};
const svc = { name: 'nb', url: 'http://127.0.0.1:41234/' };
const ev = (o = {}) => ({ source: win, origin: 'http://127.0.0.1:41234', data: { tmuxtogo: 'snapshot', image: img() }, ...o });

test('message: only the frame we made, at its origin, with a valid image', () => {
  assert.deepEqual(snapshotMessage(ev(), { frameWindow: win, service: svc }), { image: img() });
  assert.equal(snapshotMessage(ev({ source: {} }), { frameWindow: win, service: svc }), null);
  assert.equal(snapshotMessage(ev({ origin: 'http://127.0.0.1:41235' }), { frameWindow: win, service: svc }), null);
  assert.equal(snapshotMessage(ev({ origin: 'null' }), { frameWindow: win, service: svc }), null);
  assert.equal(snapshotMessage(ev({ data: { tmuxtogo: 'snapshot', image: 'javascript:alert(1)' } }), { frameWindow: win, service: svc }), null);
  assert.equal(snapshotMessage(ev({ data: { tmuxtogo: 'location', image: img() } }), { frameWindow: win, service: svc }), null);
  assert.equal(snapshotMessage(ev({ data: 'snapshot' }), { frameWindow: win, service: svc }), null);
  assert.equal(snapshotMessage(ev(), { frameWindow: null, service: svc }), null);
  assert.equal(snapshotMessage(ev(), { frameWindow: win, service: null }), null);
});

test('store: put, get, survives a reload of the store, unchanged is not a change', () => {
  const st = mem(), now = clock();
  const a = new ServiceShots(st, { now });
  let n = 0; a.subscribe(() => n++);
  assert.equal(a.get('x'), '');
  assert.equal(a.put('x', img('AAAA')), true);
  assert.equal(new ServiceShots(st, { now }).get('x'), img('AAAA'));
  now.tick();
  assert.equal(a.put('x', img('AAAA')), false);
  assert.equal(n, 1);
  now.tick();
  assert.equal(a.put('x', img('BBBB')), true);
  assert.equal(a.get('x'), img('BBBB'));
});

test('store: refuses invalid images, and a second picture inside the minimum gap', () => {
  const a = new ServiceShots(mem(), { now: clock() });
  assert.equal(a.put('x', 'data:image/svg+xml;base64,AAAA'), false);
  assert.equal(a.put('', img()), false);
  assert.equal(a.put('x', img('AAAA')), true);
  assert.equal(a.put('x', img('BBBB')), false);
  assert.equal(a.get('x'), img('AAAA'));
});

test('store: LRU keeps the newest N instances', () => {
  const now = clock();
  const a = new ServiceShots(mem(), { now });
  for (let i = 0; i < SHOT_KEEP + 3; i++) { a.put(`i${i}`, img(`A${i}AA`)); now.tick(); }
  assert.equal(a.ids().length, SHOT_KEEP);
  assert.equal(a.get('i0'), '');
  assert.equal(a.get('i2'), '');
  assert.ok(a.get('i3'));
  assert.ok(a.get(`i${SHOT_KEEP + 2}`));
});

test('store: total size is bounded by keep x per-image bound', () => {
  const st = mem(), now = clock();
  const a = new ServiceShots(st, { now });
  const big = img('A'.repeat(SHOT_MAX_CHARS - img('').length));
  for (let i = 0; i < SHOT_KEEP * 2; i++) { a.put(`i${i}`, big); now.tick(); }
  assert.ok(st.m.get(SHOT_KEY).length <= SHOT_KEEP * (SHOT_MAX_CHARS + 80));
});

test('store: a full storage evicts the oldest, keeps the newest, never throws', () => {
  const now = clock();
  let cap = 2 * 40;
  const st = { v: null, getItem() { return this.v; }, setItem(k, v) { if (v.length > cap) throw new Error('quota'); this.v = v; } };
  const a = new ServiceShots(st, { now });
  assert.equal(a.put('a', img('AAAA')), true);
  now.tick();
  assert.equal(a.put('b', img('BBBB')), true);
  assert.ok(a.get('b'));
});

test('store: damaged storage and stored junk are ignored', () => {
  const st = mem();
  st.setItem(SHOT_KEY, '{nope');
  assert.equal(new ServiceShots(st).get('x'), '');
  st.setItem(SHOT_KEY, JSON.stringify({ a: { img: 'javascript:1', at: 1 }, b: { img: img(), at: 2 }, c: 5 }));
  const s = new ServiceShots(st);
  assert.deepEqual(s.ids(), ['b']);
  assert.equal(new ServiceShots(null).put('x', img()), true);
});

test('removal clears one instance; prune clears every instance that is gone', () => {
  const now = clock();
  const a = new ServiceShots(mem(), { now });
  for (const id of ['a', 'b', 'c']) { a.put(id, img()); now.tick(); }
  assert.equal(a.remove('a'), true);
  assert.equal(a.remove('a'), false);
  assert.equal(a.get('a'), '');
  assert.equal(a.prune(['c']), 1);
  assert.deepEqual(a.ids(), ['c']);
});

// ---- the tile: image over card over text ----
function fakeDoc() {
  const mk = (tag) => {
    const el = { tag, children: [], style: { setProperty(k, v) { this[k] = v; } }, dataset: {}, className: '', textContent: '',
      appendChild(c) { c.parent = el; el.children.push(c); return c; },
      remove() { if (el.parent) el.parent.children = el.parent.children.filter((x) => x !== el); },
      querySelector(sel) { return el.children.find((c) => sel.endsWith('.' + c.className.split(' ')[0])) || null; },
      get ownerDocument() { return doc; } };
    return el;
  };
  const doc = { createElement: mk };
  return { doc, frame: mk('div') };
}
const card = { name: 'GripMDViewer', address: 'http://127.0.0.1:6419/', alive: true, how: 'opens here' };

test('tile: the stored image is chosen over the card and drawn as an <img>, never markup', () => {
  const { frame } = fakeDoc();
  assert.equal(paintServiceArt(frame, { image: img(), card }), 'image');
  const art = frame.children[0];
  assert.equal(art.children.length, 1);
  assert.equal(art.children[0].tag, 'img');
  assert.equal(art.children[0].src, img());
  assert.equal(art.dataset.kind, 'image');
});

test('tile: with nothing captured it is the designed card with name and address; a text name stays text', () => {
  const { frame } = fakeDoc();
  assert.equal(paintServiceArt(frame, { image: '', card: { ...card, name: '<b>x</b>' } }), 'card');
  const art = frame.children[0];
  assert.equal(art.dataset.kind, 'card');
  assert.ok(art.children.some((c) => c.className === 'svc-art-name' && c.textContent === '<b>x</b>'));
  assert.ok(art.children.every((c) => c.tag === 'div'));
});

test('tile: repainting with the same content keeps the element; a new image replaces it; none clears', () => {
  const { frame } = fakeDoc();
  paintServiceArt(frame, { image: img('AAAA'), card });
  const first = frame.children[0];
  paintServiceArt(frame, { image: img('AAAA'), card });
  assert.equal(frame.children[0], first);
  paintServiceArt(frame, { image: img('BBBB'), card });
  assert.notEqual(frame.children[0], first);
  assert.equal(frame.children.length, 1);
  assert.equal(paintServiceArt(frame, { lines: [] }), 'none');
  assert.equal(frame.children.length, 0);
});

test('hostPreviewArgs (item 354c): an instance ref and a jpeg/png data URL within the bound, else null', () => {
  const bare = (v) => (v.startsWith('svcinst:') ? v.slice(8) : '');
  assert.deepEqual(hostPreviewArgs({ instance: 'svcinst:ab-1', image: img() }, bare), { id: 'ab-1', image: img() });
  assert.deepEqual(hostPreviewArgs({ instance: 'svcinst:a', image: 'data:image/png;base64,iVBOR' }, bare), { id: 'a', image: 'data:image/png;base64,iVBOR' });
  for (const bad of [
    null, 'x', {}, { instance: 'svcinst:a' }, { image: img() },
    { instance: 'svcinst:a', image: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { instance: 'svcinst:a', image: 'http://x/y.jpg' },
    { instance: 'svcinst:a', image: `data:image/jpeg;base64,${'A'.repeat(SHOT_MAX_CHARS)}` },
    { instance: 'tmux:@3', image: img() }, { instance: 'service:web', image: img() }, { instance: 'svcinst:', image: img() },
    { instance: 'svcinst:a b', image: img() }, { instance: 'svcinst:<x>', image: img() },
    { instance: `svcinst:${'a'.repeat(80)}`, image: img() }, { instance: 7, image: img() },
  ]) assert.equal(hostPreviewArgs(bad, bare), null, JSON.stringify(bad)?.slice(0, 60));
});

test('put with force (the host\'s picture) skips the minimum gap; without it a quick second is refused', () => {
  const now = clock();
  const s = new ServiceShots(mem(), { now });
  assert.equal(s.put('a', img('AAAA')), true);
  assert.equal(s.put('a', img('BBBB')), false, 'too soon');
  assert.equal(s.put('a', img('BBBB'), { force: true }), true);
  assert.equal(s.get('a'), img('BBBB'));
});
