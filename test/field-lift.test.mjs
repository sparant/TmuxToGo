// field-lift.js: a focused text field of a scrolling panel is kept above the keyboard the host
// reports (tmuxtogo-ios item 285: the Services form's fields sat under the app's keyboard).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostKeyboardSpace, fieldLift, scrollBoxOf, liftable, installFieldLift, FIELD_LIFT_MARGIN } from '../resources/js/field-lift.js';

const M = FIELD_LIFT_MARGIN;
const box = (o = {}) => ({ top: 0, scrollTop: 0, scrollHeight: 2000, clientHeight: 700, ...o });

test('hostKeyboardSpace: no host, no space; else the larger of insets.bottom and fieldKeyboard', () => {
  assert.equal(hostKeyboardSpace(null), 0);
  assert.equal(hostKeyboardSpace({ insets: { bottom: 0 }, fieldKeyboard: 0 }), 0);
  assert.equal(hostKeyboardSpace({ insets: { bottom: 34 }, fieldKeyboard: 300 }), 300);
  assert.equal(hostKeyboardSpace({ insets: { bottom: 320 }, fieldKeyboard: 300 }), 320);
  assert.equal(hostKeyboardSpace({ insets: { bottom: NaN }, fieldKeyboard: '300' }), 0);
});

test('fieldLift: no keyboard line, nothing', () => {
  assert.deepEqual(fieldLift({ field: { top: 600, bottom: 630 }, box: box(), kbTop: null }), { scroll: 0, pad: 0 });
});

test('fieldLift: a field already above the keyboard stays put', () => {
  assert.deepEqual(fieldLift({ field: { top: 300, bottom: 330 }, box: box(), kbTop: 400 }), { scroll: 0, pad: 0 });
  assert.deepEqual(fieldLift({ field: { top: 300, bottom: 400 - M }, box: box(), kbTop: 400 }), { scroll: 0, pad: 0 });
});

test('fieldLift: a field under the keyboard is scrolled to margin above its top', () => {
  assert.deepEqual(fieldLift({ field: { top: 600, bottom: 630 }, box: box(), kbTop: 400 }), { scroll: 630 + M - 400, pad: 0 });
});

test('fieldLift: near the box end, room is added for what cannot be scrolled', () => {
  // 50 px left to scroll, 238 wanted
  const r = fieldLift({ field: { top: 600, bottom: 630 }, box: box({ scrollTop: 1250 }), kbTop: 400 });
  assert.equal(r.scroll, 238);
  assert.equal(r.pad, 188);
});

test('fieldLift: never scrolls the field above the box top (a box too short keeps the top in view)', () => {
  const r = fieldLift({ field: { top: 120, bottom: 400 }, box: box({ top: 100 }), kbTop: 300 });
  assert.equal(r.scroll, 20);
});

test('fieldLift: a field above the box top is scrolled back down to it', () => {
  const r = fieldLift({ field: { top: 50, bottom: 80 }, box: box({ top: 100 }), kbTop: 400 });
  assert.equal(r.scroll, 50 - M - 100);
  assert.equal(r.pad, 0);
});

// ---- fake DOM ---------------------------------------------------------------------

function el(tag, { type = '', cls = [], overflowY = 'visible', parent = null, own = false, rect = { top: 0, bottom: 0 } } = {}) {
  const e = {
    nodeType: 1, tagName: tag.toUpperCase(), type, disabled: false, readOnly: false, isContentEditable: false,
    classList: { contains: (c) => cls.includes(c) }, parentNode: parent, isConnected: true,
    style: { paddingBottom: '', transition: '' }, scrollTop: 0, scrollHeight: 0, clientHeight: 0,
    _overflowY: overflowY, _rect: rect, _own: own,
    getAttribute: (n) => (n === 'type' ? type : null),
    closest(sel) { for (let n = this; n; n = n.parentNode) if (sel === '[data-ttg-lift="own"]' && n._own) return n; return null; },
    getBoundingClientRect() { return this._rect; },
  };
  return e;
}
const styleOf = (n) => ({ overflowY: n._overflowY, paddingBottom: n.style.paddingBottom || '0px' });

test('scrollBoxOf: the nearest scrolling ancestor, across a shadow root; null when none', () => {
  const sb = el('tmuxtogo-sidebar', { overflowY: 'auto' });
  const shadow = { nodeType: 11, parentNode: null, host: sb };
  const form = el('div', { parent: shadow });
  const input = el('input', { parent: form });
  assert.equal(scrollBoxOf(input, styleOf), sb);
  assert.equal(scrollBoxOf(el('input', { parent: el('div') }), styleOf), null);
});

test('liftable: text inputs, not radios, not xterm\'s textarea, not fields that lift themselves', () => {
  assert.equal(liftable(el('input')), true);
  assert.equal(liftable(el('input', { type: 'radio' })), false);
  assert.equal(liftable(el('textarea', { cls: ['xterm-helper-textarea'] })), false);
  assert.equal(liftable(el('input', { own: true })), false);
  assert.equal(liftable(el('button')), false);
});

function harness(profile) {
  const listeners = {};
  const on = (t, f) => { (listeners[t] ||= []).push(f); };
  const off = (t, f) => { listeners[t] = (listeners[t] || []).filter((g) => g !== f); };
  const doc = { addEventListener: on, removeEventListener: off };
  const win = { innerHeight: 700, visualViewport: null, getComputedStyle: styleOf, addEventListener: on, removeEventListener: off };
  const fire = (t, e = {}) => (listeners[t] || []).forEach((f) => f(e));
  const p = { current: profile };
  const stop = installFieldLift(() => p.current, { win, doc });
  return { fire, p, stop };
}
// A sidebar box (0..700, scrolls) with fields whose rects follow its scrollTop.
function sidebar({ scrollHeight = 1500, scrollTop = 0 } = {}) {
  const sb = el('tmuxtogo-sidebar', { overflowY: 'auto', rect: { top: 0, bottom: 700 } });
  sb.scrollHeight = scrollHeight; sb.clientHeight = 700; sb.scrollTop = scrollTop;
  const field = (y) => {
    const f = el('input', { parent: sb });
    Object.defineProperty(f, '_rect', { get: () => ({ top: y - sb.scrollTop, bottom: y + 24 - sb.scrollTop }) });
    return f;
  };
  return { sb, field };
}

test('installFieldLift: with a host keyboard, focusing a low field scrolls it above the keyboard', () => {
  const { sb, field } = sidebar();
  const f = field(600);
  const h = harness({ insets: { bottom: 0 }, fieldKeyboard: 300 });
  h.fire('focusin', { target: f });
  assert.ok(f.getBoundingClientRect().bottom <= 400, JSON.stringify(f.getBoundingClientRect()));
  assert.equal(sb.style.paddingBottom, '');
  h.stop();
});

test('installFieldLift: switching fields keeps the new one in view; leaving drops the room', () => {
  const { sb, field } = sidebar({ scrollHeight: 720, scrollTop: 0 });
  const a = field(560), b = field(640);
  const h = harness({ insets: { bottom: 300 } });
  h.fire('focusin', { target: a });
  assert.ok(a.getBoundingClientRect().bottom <= 400);
  h.fire('focusout', { target: a, relatedTarget: b });
  h.fire('focusin', { target: b });
  assert.ok(b.getBoundingClientRect().bottom <= 400, JSON.stringify(b.getBoundingClientRect()));
  assert.notEqual(sb.style.paddingBottom, '', 'room added: the box could not scroll so far');
  h.fire('focusout', { target: b, relatedTarget: null });
  assert.equal(sb.style.paddingBottom, '');
  h.stop();
});

test('installFieldLift: the keyboard space arriving later (a new profile) lifts the focused field', () => {
  const { field } = sidebar();
  const f = field(600);
  const h = harness({ insets: { bottom: 0 } });
  h.fire('focusin', { target: f });
  assert.equal(f.getBoundingClientRect().top, 600, 'no keyboard reported: nothing moves');
  h.p.current = { insets: { bottom: 300 } };
  h.fire('tmuxtogo-full-layout');
  assert.ok(f.getBoundingClientRect().bottom <= 400);
  h.stop();
});

test('installFieldLift: a tap\'s focus is lifted at its click, not under the finger', () => {
  const { sb, field } = sidebar();
  const f = field(600);
  const h = harness({ insets: { bottom: 0 }, fieldKeyboard: 300 });
  h.fire('mousedown');
  h.fire('focusin', { target: f });
  assert.equal(sb.scrollTop, 0, 'nothing moves while the press is on');
  h.fire('click');
  assert.ok(f.getBoundingClientRect().bottom <= 400, JSON.stringify(f.getBoundingClientRect()));
  const g = field(900);
  h.fire('focusin', { target: g });
  assert.ok(g.getBoundingClientRect().bottom <= 400, 'a focus outside a press lifts at once');
  h.stop();
});

test('installFieldLift: an answer shown under the focused field is brought above the keyboard (item 312)', () => {
  const { sb, field } = sidebar();
  const f = field(300);
  const form = el('div', { parent: sb });
  form.closest = (sel) => (sel === '[data-ttg-lift-form]' ? form : null);
  f.closest = (sel) => (sel === '[data-ttg-lift-form]' ? form : null);
  let noteOn = false;
  const note = { getBoundingClientRect: () => ({ top: 420 - sb.scrollTop, bottom: 440 - sb.scrollTop }) };
  form.querySelector = (sel) => (sel === '[data-ttg-lift-note]' && noteOn ? note : null);
  const h = harness({ insets: { bottom: 300 } });
  h.fire('focusin', { target: f });
  assert.equal(sb.scrollTop, 0, 'the field is above the keyboard: nothing moves');
  noteOn = true;
  h.fire('tmuxtogo-lift-note');
  assert.ok(note.getBoundingClientRect().bottom <= 400, JSON.stringify(note.getBoundingClientRect()));
  assert.ok(f.getBoundingClientRect().top >= 0, 'the field stays in view');
  h.stop();
});

test('installFieldLift: no host (no profile) changes nothing', () => {
  const { sb, field } = sidebar();
  const f = field(600);
  const h = harness(null);
  h.fire('focusin', { target: f });
  h.fire('tmuxtogo-full-layout');
  assert.equal(sb.scrollTop, 0);
  assert.equal(sb.style.paddingBottom, '');
  h.stop();
});

test('installFieldLift: a field that lifts itself is left alone', () => {
  const { sb } = sidebar();
  const f = el('input', { parent: sb, own: true, rect: { top: 600, bottom: 624 } });
  const h = harness({ insets: { bottom: 300 } });
  h.fire('focusin', { target: f });
  assert.equal(sb.scrollTop, 0);
  h.stop();
});
