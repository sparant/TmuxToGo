// Host input, bridge version 2 (resources/js/host-input.js and the input commands of
// resources/js/host-bridge.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hostInput, bindTerminal, keyEventInit, fallbackBytes, deliverKey, isTextField,
  deepActiveElement, deepFocus, inputTargetOf, KEY_PANELS, NAMED_KEYS, setHostFocus, hasHostFocus, createInputHost,
} from '../resources/js/host-input.js';
import { createHostBridge, normalizeProfile } from '../resources/js/host-bridge.js';
import { installKeyboardFollow } from '../resources/js/keyboard-follow.js';

// ---- key names -------------------------------------------------------------------

test('named keys carry the keyCode xterm encodes from and the code chords match', () => {
  const k = (key, mods = {}) => keyEventInit({ key, ...mods });
  const pick = (e) => [e.key, e.code, e.keyCode, e.charCode];
  assert.deepEqual(pick(k('Escape')), ['Escape', 'Escape', 27, 0]);
  assert.deepEqual(pick(k('Tab')), ['Tab', 'Tab', 9, 0]);
  assert.deepEqual(pick(k('Enter')), ['Enter', 'Enter', 13, 0]);
  assert.deepEqual(pick(k('Backspace')), ['Backspace', 'Backspace', 8, 0]);
  assert.deepEqual(pick(k('Delete')), ['Delete', 'Delete', 46, 0]);
  assert.deepEqual(pick(k('Insert')), ['Insert', 'Insert', 45, 0]);
  assert.deepEqual(pick(k('Home')), ['Home', 'Home', 36, 0]);
  assert.deepEqual(pick(k('End')), ['End', 'End', 35, 0]);
  assert.deepEqual(pick(k('PageUp')), ['PageUp', 'PageUp', 33, 0]);
  assert.deepEqual(pick(k('PageDown')), ['PageDown', 'PageDown', 34, 0]);
  assert.deepEqual([k('ArrowLeft').keyCode, k('ArrowUp').keyCode, k('ArrowRight').keyCode, k('ArrowDown').keyCode], [37, 38, 39, 40]);
  for (let i = 1; i <= 12; i++) assert.deepEqual(pick(k(`F${i}`)), [`F${i}`, `F${i}`, 111 + i, 0]);
  assert.equal(NAMED_KEYS.length, 26);
});

test('modifiers and repeat are flags, true only when true', () => {
  const e = keyEventInit({ key: 'ArrowRight', ctrl: true, alt: 1, shift: 'yes', meta: true, repeat: true });
  assert.deepEqual([e.ctrlKey, e.altKey, e.shiftKey, e.metaKey, e.repeat], [true, false, false, true, true]);
  const plain = keyEventInit({ key: 'ArrowRight' });
  assert.deepEqual([plain.ctrlKey, plain.altKey, plain.shiftKey, plain.metaKey, plain.repeat], [false, false, false, false, false]);
});

test('a character carries its key\'s code, and Shift agrees with it as on a keyboard', () => {
  const k = (key, mods = {}) => keyEventInit({ key, ...mods });
  assert.deepEqual([k('c').key, k('c').code, k('c').keyCode, k('c').charCode, k('c').shiftKey], ['c', 'KeyC', 67, 99, false]);
  assert.deepEqual([k('b', { shift: true }).key, k('b', { shift: true }).shiftKey], ['B', true]);
  assert.deepEqual([k('B').key, k('B').shiftKey, k('B').code], ['B', true, 'KeyB']);
  assert.deepEqual([k('%').code, k('%').keyCode, k('%').shiftKey], ['Digit5', 53, true]);
  assert.deepEqual([k('5', { shift: true }).key, k('5', { shift: true }).code], ['%', 'Digit5']);
  assert.deepEqual([k('"').code, k('"').shiftKey], ['Quote', true]);
  assert.deepEqual([k("'").code, k("'").shiftKey], ['Quote', false]);
  assert.deepEqual([k('[').code, k('[').keyCode], ['BracketLeft', 219]);
  assert.deepEqual([k('?').code, k('?').shiftKey, k('/').shiftKey], ['Slash', true, false]);
  assert.deepEqual([k('_').code, k('|').code, k('~').code, k('=').code, k('+').code], ['Minus', 'Backslash', 'Backquote', 'Equal', 'Equal']);
  assert.deepEqual([k(' ').code, k(' ').keyCode, k(' ').charCode], ['Space', 32, 32]);
  // Space has no shifted glyph: Shift stays as sent.
  assert.equal(k(' ', { shift: true }).key, ' ');
});

test('a character with Ctrl, Alt or Meta gets no keypress (charCode 0)', () => {
  assert.equal(keyEventInit({ key: 'c', ctrl: true }).charCode, 0);
  assert.equal(keyEventInit({ key: 'b', alt: true }).charCode, 0);
  assert.equal(keyEventInit({ key: 'v', meta: true }).charCode, 0);
  assert.equal(keyEventInit({ key: ' ', ctrl: true }).keyCode, 32);
});

test('a character with no US key is typed through keypress with no code', () => {
  const e = keyEventInit({ key: 'é' });
  assert.deepEqual([e.key, e.code, e.keyCode, e.charCode], ['é', '', 0, 233]);
});

test('bad keys are refused', () => {
  for (const a of [undefined, null, 'a', 42, [], {}, { key: 5 }, { key: '' }, { key: 'ab' }, { key: 'F13' },
    { key: 'Control' }, { key: 'Shift' }, { key: 'Unidentified' }, { key: '\x1b' }, { key: '\n' }, { key: '\x7f' },
    { key: '😀' }, { key: '\ud83d' }, { key: 'arrowup' }, { key: 'toString' }, { key: '__proto__' }]) {
    assert.equal(keyEventInit(a), null, JSON.stringify(a));
  }
});

test('fallback bytes cover the control and Alt keys xterm leaves out, and nothing else', () => {
  const f = (key, mods = {}) => fallbackBytes(keyEventInit({ key, ...mods }));
  assert.equal(f('^', { ctrl: true }), '\x1e');
  assert.equal(f('6', { ctrl: true, shift: true }), '\x1e');
  assert.equal(f('/', { ctrl: true }), '\x1f');
  assert.equal(f('?', { ctrl: true }), '\x7f');
  assert.equal(f('2', { ctrl: true }), '\x00');
  assert.equal(f('b', { alt: true }), '\x1bb');
  assert.equal(f('B', { alt: true }), '\x1bB');
  assert.equal(f('.', { alt: true }), '\x1b.');
  for (const [key, mods] of [['c', { ctrl: true }], ['ArrowUp', { ctrl: true }], ['b', {}], ['b', { ctrl: true, alt: true }],
    ['b', { alt: true, meta: true }], ['Home', { alt: true }], ['/', {}]]) {
    assert.equal(f(key, mods), null, `${key} ${JSON.stringify(mods)}`);
  }
  assert.equal(fallbackBytes(null), null);
});

// ---- delivering a key ------------------------------------------------------------

// A KeyboardEvent stand-in (node has none) and a terminal whose textarea records
// what it is sent; `onKeydown` plays a listener (xterm, a chord) for the test.
class FakeKeyboardEvent {
  constructor(type, init) {
    Object.assign(this, init);
    this.type = type;
    this.defaultPrevented = false;
  }
  preventDefault() { this.defaultPrevented = true; }
}
function fakeTerm({ onKeydown = () => {} } = {}) {
  const events = [];
  const dataSubs = new Set();
  let focused = 0;
  const textarea = {
    focus() { focused++; },
    dispatchEvent(ev) {
      events.push({ type: ev.type, key: ev.key, code: ev.code, keyCode: ev.keyCode, charCode: ev.charCode, which: ev.which,
        ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey, meta: ev.metaKey, repeat: ev.repeat });
      if (ev.type === 'keyup' && !['Shift', 'Control', 'Alt'].includes(ev.key)) this.focus();   // as xterm does
      if (ev.type === 'keydown') onKeydown(ev, (d) => dataSubs.forEach((fn) => fn(d)));
      return true;
    },
  };
  const term = {
    textarea, events,
    onData(fn) { dataSubs.add(fn); return { dispose: () => dataSubs.delete(fn) }; },
    get focusCount() { return focused; },
    get subs() { return dataSubs.size; },
  };
  return term;
}

test('a key is a keydown, a keyup and the release of its modifiers, with the legacy fields set', () => {
  const t = fakeTerm();
  const r = deliverKey(t, keyEventInit({ key: 'ArrowRight', ctrl: true, alt: true }), { KeyboardEvent: FakeKeyboardEvent });
  assert.deepEqual(r, { prevented: false, sent: false });
  assert.deepEqual(t.events.map((e) => `${e.type}:${e.key}`), ['keydown:ArrowRight', 'keyup:ArrowRight', 'keyup:Control', 'keyup:Alt']);
  assert.deepEqual([t.events[0].keyCode, t.events[0].code, t.events[0].ctrl, t.events[0].alt], [39, 'ArrowRight', true, true]);
  assert.deepEqual([t.events[2].keyCode, t.events[2].ctrl, t.events[2].alt], [17, false, true], 'Control released first, Alt still held');
  assert.deepEqual([t.events[3].keyCode, t.events[3].alt], [18, false]);
  assert.equal(t.focusCount, 0, 'the keyup does not focus the terminal');
  assert.equal(t.subs, 0, 'the data watch is gone afterwards');
  assert.equal(Object.prototype.hasOwnProperty.call(t.textarea, 'focus'), true, 'the textarea\'s own focus is put back');
  t.textarea.focus();
  assert.equal(t.focusCount, 1);
});

test('a character also gets a keypress with its charCode, unless the keydown was taken', () => {
  const t = fakeTerm();
  deliverKey(t, keyEventInit({ key: 'x' }), { KeyboardEvent: FakeKeyboardEvent });
  assert.deepEqual(t.events.map((e) => e.type), ['keydown', 'keypress', 'keyup']);
  assert.deepEqual([t.events[1].charCode, t.events[1].keyCode, t.events[1].which, t.events[0].keyCode, t.events[0].which], [120, 120, 120, 88, 88]);
  const taken = fakeTerm({ onKeydown: (ev) => ev.preventDefault() });
  const r = deliverKey(taken, keyEventInit({ key: 'x' }), { KeyboardEvent: FakeKeyboardEvent });
  assert.equal(r.prevented, true);
  assert.deepEqual(taken.events.map((e) => e.type), ['keydown', 'keyup']);
});

test('repeat travels on the key, and Shift-Tab is Tab with Shift released after it', () => {
  const t = fakeTerm();
  deliverKey(t, keyEventInit({ key: 'Tab', shift: true, repeat: true }), { KeyboardEvent: FakeKeyboardEvent });
  assert.deepEqual(t.events.map((e) => `${e.type}:${e.key}:${e.repeat}`), ['keydown:Tab:true', 'keyup:Tab:true', 'keyup:Shift:false']);
});

test('fallback bytes go out only when nothing was typed and no listener took the key', () => {
  const sent = [];
  const send = (b) => sent.push(b);
  // xterm encodes nothing for Ctrl-/ : the fallback types US.
  let r = deliverKey(fakeTerm(), keyEventInit({ key: '/', ctrl: true }), { KeyboardEvent: FakeKeyboardEvent, send });
  assert.deepEqual([r.sent, sent], [true, ['\x1f']]);
  // xterm typed something: no fallback.
  sent.length = 0;
  r = deliverKey(fakeTerm({ onKeydown: (ev, data) => data('\x1bb') }), keyEventInit({ key: 'b', alt: true }), { KeyboardEvent: FakeKeyboardEvent, send });
  assert.deepEqual([r.sent, sent], [true, []]);
  // A chord took it: no fallback.
  r = deliverKey(fakeTerm({ onKeydown: (ev) => ev.preventDefault() }), keyEventInit({ key: '/', ctrl: true }), { KeyboardEvent: FakeKeyboardEvent, send });
  assert.deepEqual([r.prevented, sent], [true, []]);
  // A view that takes no input (send null): no fallback.
  r = deliverKey(fakeTerm(), keyEventInit({ key: '/', ctrl: true }), { KeyboardEvent: FakeKeyboardEvent });
  assert.equal(r.sent, false);
});

test('no terminal input, no delivery', () => {
  assert.equal(deliverKey(null, keyEventInit({ key: 'a' }), { KeyboardEvent: FakeKeyboardEvent }), null);
  assert.equal(deliverKey({}, keyEventInit({ key: 'a' }), { KeyboardEvent: FakeKeyboardEvent }), null);
  assert.equal(deliverKey(fakeTerm(), keyEventInit({ key: 'a' }), {}), null);
});

// ---- where typing goes -------------------------------------------------------------

const el = (tagName, props = {}) => ({ nodeType: 1, tagName, classList: { contains: (c) => (props.cls || []).includes(c) }, getAttribute: (k) => props.attrs?.[k] ?? null, ...props });

test('a text field is an input that takes text, a textarea or contenteditable — not xterm\'s input', () => {
  assert.equal(isTextField(el('INPUT')), true);
  for (const type of ['text', 'search', 'url', 'tel', 'email', 'password', 'number', 'TEXT']) {
    assert.equal(isTextField(el('INPUT', { attrs: { type } })), true, type);
  }
  for (const type of ['checkbox', 'radio', 'range', 'button', 'submit', 'color', 'file']) {
    assert.equal(isTextField(el('INPUT', { attrs: { type } })), false, type);
  }
  assert.equal(isTextField(el('INPUT', { disabled: true })), false);
  assert.equal(isTextField(el('INPUT', { readOnly: true })), false);
  assert.equal(isTextField(el('TEXTAREA')), true);
  assert.equal(isTextField(el('TEXTAREA', { cls: ['xterm-helper-textarea'] })), false);
  assert.equal(isTextField(el('DIV', { isContentEditable: true })), true);
  assert.equal(isTextField(el('DIV')), false);
  assert.equal(isTextField(el('BUTTON')), false);
  assert.equal(isTextField(el('SELECT')), false);
  assert.equal(isTextField(null), false);
  assert.equal(isTextField({ nodeType: 3 }), false);
});

test('the inputTarget rule: a field wins, else the terminal side when there is a view, else none', () => {
  const field = el('INPUT', { attrs: { type: 'search' } });
  const xterm = el('TEXTAREA', { cls: ['xterm-helper-textarea'] });
  assert.equal(inputTargetOf({ activeElement: field, hasView: true }), 'field');
  assert.equal(inputTargetOf({ activeElement: field, hasView: false }), 'field');
  assert.equal(inputTargetOf({ activeElement: xterm, hasView: true }), 'terminal');
  assert.equal(inputTargetOf({ activeElement: el('BODY'), hasView: true }), 'terminal');
  assert.equal(inputTargetOf({ activeElement: el('BUTTON'), hasView: true }), 'terminal', 'a button that kept focus is not a field');
  assert.equal(inputTargetOf({ activeElement: null, hasView: true }), 'terminal');
  assert.equal(inputTargetOf({ activeElement: null, hasView: false }), 'none');
  assert.equal(inputTargetOf(), 'none');
});

test('the keyboard inside the sidebar (browse, type-ahead filter) is a field too', () => {
  const row = el('DIV');
  assert.equal(inputTargetOf({ activeElement: row, hosts: ['TMUXTOGO-SIDEBAR'], hasView: true }), 'field');
  assert.equal(inputTargetOf({ activeElement: row, hosts: ['TMUXTOGO-SIDEBAR', 'TMUXTOGO-COPY-SIDEBAR'], hasView: true }), 'field');
  assert.equal(inputTargetOf({ activeElement: el('TMUXTOGO-SIDEBAR'), hasView: true }), 'field');
  assert.equal(inputTargetOf({ activeElement: el('BUTTON'), hosts: ['TMUXTOGO-TOOLBAR'], hasView: true }), 'terminal');
  const inner = el('DIV');
  const sb = el('TMUXTOGO-SIDEBAR', { shadowRoot: { activeElement: inner } });
  assert.deepEqual(deepFocus({ activeElement: sb }), { el: inner, hosts: ['TMUXTOGO-SIDEBAR'] });
});

test('the focused element is found through shadow roots', () => {
  const inner = el('INPUT');
  const host = el('TMUXTOGO-TOOLBAR', { shadowRoot: { activeElement: inner } });
  assert.equal(deepActiveElement({ activeElement: host }), inner);
  assert.equal(deepActiveElement({ activeElement: el('BODY') }).tagName, 'BODY');
  assert.equal(deepActiveElement(null), null);
});

// ---- the hostInput flag -------------------------------------------------------------

test('hostInput: subscribers hear it now and on each change, once per change', () => {
  hostInput.set(false);
  const seen = [];
  const off = hostInput.subscribe((on) => seen.push(on));
  hostInput.set(true);
  hostInput.set(true);
  hostInput.set('yes');            // only true is true
  off();
  hostInput.set(true);
  hostInput.set(false);
  assert.deepEqual(seen, [false, true, false]);
});

test('bindTerminal: under hostInput the page cannot focus the terminal, and its input asks for no keyboard', () => {
  hostInput.set(false);
  let focused = 0;
  const attrs = {};
  const term = {
    textarea: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } },
    focus() { focused++; },
  };
  const off = bindTerminal(term);
  term.focus();
  assert.equal(focused, 1, 'without hostInput, focus works as before');
  assert.deepEqual(attrs, {});
  hostInput.set(true);
  term.focus();
  assert.equal(focused, 1, 'under hostInput the page\'s focus() does nothing');
  assert.deepEqual(attrs, { inputmode: 'none' });
  hostInput.set(false);
  term.focus();
  assert.equal(focused, 2);
  assert.deepEqual(attrs, {});
  off();
  hostInput.set(true);
  assert.deepEqual(attrs, {}, 'unbound: no longer follows the flag');
  hostInput.set(false);
});

test('bindTerminal: under hostInput the page\'s focus() takes the keyboard off a field instead', () => {
  hostInput.set(false);
  let blurred = 0;
  const body = { tagName: 'BODY' };
  const doc = { body, activeElement: null };
  const field = el('INPUT', { blur: () => { blurred++; doc.activeElement = body; } });
  const ta = { ownerDocument: doc, setAttribute() {}, removeAttribute() {}, blur: () => { blurred += 100; } };
  let focused = 0;
  const term = { textarea: ta, focus() { focused++; } };
  const off = bindTerminal(term);
  hostInput.set(true);
  doc.activeElement = field;
  term.focus();
  assert.deepEqual([focused, blurred, doc.activeElement], [0, 1, body], 'the field lets go; the terminal is not focused');
  term.focus();
  assert.equal(blurred, 1, 'nothing to let go of: nothing happens');
  doc.activeElement = ta;
  term.focus();
  assert.equal(blurred, 1, 'the terminal\'s own input keeps its focus');
  off();
  hostInput.set(false);
});

// ---- the cursor ------------------------------------------------------------------

// A terminal with xterm's focus service (isFocused from DOM focus, as xterm's own
// getter on the prototype) and render service (the focus/blur redraw hooks).
function cursorTerm() {
  class CoreBrowserService { constructor() { this.dom = false; } get isFocused() { return this.dom; } }
  const draws = [];
  const listeners = {};
  const term = {
    textarea: {
      setAttribute() {}, removeAttribute() {},
      addEventListener: (t, fn) => { listeners[t] = fn; }, removeEventListener: (t) => { delete listeners[t]; },
    },
    focus() {},
    _core: { _coreBrowserService: new CoreBrowserService(), _renderService: { handleFocus: () => draws.push('focus'), handleBlur: () => draws.push('blur') } },
  };
  return { term, draws, listeners, cbs: term._core._coreBrowserService };
}

test('the cursor: a terminal the host input has reads as focused to xterm under hostInput, and only then', () => {
  hostInput.set(false);
  const { term, draws, cbs } = cursorTerm();
  const off = bindTerminal(term);
  assert.equal(cbs.isFocused, false);
  cbs.dom = true;
  assert.equal(cbs.isFocused, true, 'without hostInput xterm\'s own answer stands');
  cbs.dom = false;
  hostInput.set(true);
  assert.equal(cbs.isFocused, false, 'hostInput alone does not make it focused');
  setHostFocus(term, true);
  assert.equal(cbs.isFocused, true, 'the host input has it: focused');
  assert.deepEqual(draws, ['focus'], 'redrawn focused (the blink starts)');
  setHostFocus(term, true);
  assert.deepEqual(draws, ['focus'], 'no change, no redraw');
  setHostFocus(term, false);
  assert.equal(cbs.isFocused, false, 'a field has the keyboard: unfocused again');
  assert.deepEqual(draws, ['focus', 'blur']);
  setHostFocus(term, true);
  hostInput.set(false);
  assert.equal(hasHostFocus(term), false, 'hostInput off lets go');
  assert.equal(cbs.isFocused, false);
  assert.deepEqual(draws, ['focus', 'blur', 'focus', 'blur']);
  off();
  assert.equal(Object.prototype.hasOwnProperty.call(cbs, 'isFocused'), false, 'unbound: xterm\'s getter again');
});

test('the cursor: a real blur while the host input has the terminal keeps it drawn focused (blink resumes)', async () => {
  hostInput.set(true);
  const { term, draws, listeners } = cursorTerm();
  const off = bindTerminal(term);
  setHostFocus(term, true);
  listeners.blur();
  await tick();
  assert.deepEqual(draws, ['focus', 'focus']);
  setHostFocus(term, false);
  listeners.blur();
  await tick();
  assert.deepEqual(draws, ['focus', 'focus', 'blur'], 'not the host input\'s: left to xterm');
  off();
  hostInput.set(false);
});

test('the cursor: a terminal without xterm\'s services is left alone', () => {
  hostInput.set(true);
  const term = { textarea: { setAttribute() {}, removeAttribute() {} }, focus() {} };
  const off = bindTerminal(term);
  setHostFocus(term, true);
  assert.equal(hasHostFocus(term), true);
  off();
  hostInput.set(false);
});

test('sync: the focused view\'s terminal has the host input while typing goes to the terminal, no other one', () => {
  hostInput.set(false);
  const body = { tagName: 'BODY' };
  const doc = { body, activeElement: body };
  const input = createInputHost({ win: { document: doc } });
  const a = { terminal: {} }, b = { terminal: {} }, reader = { terminal: {} };
  const manager = { focusedView: a, _allViews: () => [a, b, reader] };
  const has = () => [a, b, reader].map((v) => hasHostFocus(v.terminal));
  input.sync(manager);
  assert.deepEqual(has(), [false, false, false], 'without hostInput: none');
  hostInput.set(true);
  input.sync(manager);
  assert.deepEqual(has(), [true, false, false]);
  manager.focusedView = reader;
  input.sync(manager);
  assert.deepEqual(has(), [false, false, true], 'it follows the focused view, a reader too');
  doc.activeElement = el('INPUT');
  input.sync(manager);
  assert.deepEqual(has(), [false, false, false], 'a field has the keyboard: none');
  doc.activeElement = body;
  input.sync(manager);
  assert.deepEqual(has(), [false, false, true]);
  hostInput.set(false);
  input.sync(manager);
  assert.deepEqual(has(), [false, false, false]);
});

test('the bridge re-aims the cursor on attach, on each toolbar render, on focus moving and on a profile', async () => {
  const f = frames();
  let syncs = 0;
  let watcher = null;
  const input = { key: () => true, target: () => 'terminal', watch: (fn) => { watcher = fn; }, sync: () => { syncs++; } };
  const b = createHostBridge({ handler: recorder(), schedule: f.schedule, input, flag: fakeFlag() });
  const { manager } = fakeManager();
  b.attach(manager);
  await tick();
  const n0 = syncs;
  assert.ok(n0 >= 1, 'on attach');
  manager.toolbar.onHostUpdate(new Map([['recent', 1]]));
  assert.equal(syncs, n0 + 1, 'a toolbar render that changes no state field still re-aims it');
  watcher(); f.run();
  assert.equal(syncs, n0 + 2, 'focus moving: in the next frame');
  b.setProfile({ hostInput: true });
  assert.equal(syncs, n0 + 3, 'a profile');
});

test('keyboard-follow does nothing while it is not active', () => {
  const listeners = {};
  const vv = { height: 664, offsetTop: 0, scale: 1, addEventListener: (t, fn) => { listeners[t] = fn; }, removeEventListener() {} };
  let scrolled = 0;
  const win = { visualViewport: vv, innerHeight: 664, scrollX: 0, scrollY: 40, scrollBy: () => { scrolled++; }, scrollTo: () => { scrolled++; } };
  const doc = { addEventListener() {}, removeEventListener() {} };
  let active = false;
  installKeyboardFollow(() => null, { win, doc, active: () => active });
  vv.height = 300; listeners.resize();
  vv.height = 664; listeners.resize();
  assert.equal(scrolled, 0, 'keyboard up and down: nothing scrolled');
  active = true;
  vv.height = 300; listeners.resize();
  vv.height = 664; listeners.resize();
  assert.equal(scrolled, 1, 'active: the close scrolls back to the top');
});

// ---- the bridge's input commands ----------------------------------------------------

const recorder = () => {
  const msgs = [];
  return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) };
};
const frames = () => {
  const q = [];
  return { schedule: (fn) => q.push(fn), run: () => q.splice(0).forEach((f) => f()) };
};
const tick = () => new Promise((r) => setTimeout(r, 0));
// A flag of the test's own, so the page's singleton is untouched.
const fakeFlag = () => ({ on: false, sets: [], set(v) { this.on = v === true; this.sets.push(this.on); } });

function fakeManager() {
  const typed = [];
  const pasted = [];
  const unit = { sendInput() {}, terminal: { input: (s, user) => typed.push([s, user]) } };
  const manager = {
    toolbar: { updateComplete: Promise.resolve(true) },
    focusedView: unit, focusedUnit: unit, readOnly: false,
    pasteFromHost: (s) => { pasted.push(s); return true; },
  };
  return { manager, unit, typed, pasted };
}

test('hostInput is a profile field: false unless true, and applied to the page\'s flag', () => {
  assert.equal(normalizeProfile({}).hostInput, false);
  assert.equal(normalizeProfile({ hostInput: 'true' }).hostInput, false);
  assert.equal(normalizeProfile({ hostInput: 1 }).hostInput, false);
  assert.equal(normalizeProfile({ hostInput: true }).hostInput, true);
  const flag = fakeFlag();
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, flag, init: { v: 2, profile: { hostInput: true } } });
  assert.equal(flag.on, true, 'the init profile turns it on at once, before the page attaches (its terminals open first)');
  const { manager } = fakeManager();
  b.attach(manager);
  assert.equal(flag.on, true);
  b.setProfile({ toolbar: 'recents' });
  assert.equal(flag.on, false, 'a profile without it turns it off (setProfile replaces the whole profile)');
  b.setProfile({ hostInput: true });
  assert.equal(flag.on, true);
});

test('key: a valid key goes to the input host with the event it stands for; a bad one is false', () => {
  const calls = [];
  const input = { key: (m, ev) => { calls.push([m, ev]); return true; }, target: () => 'terminal' };
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, input, flag: fakeFlag() });
  assert.equal(b.command('key', { key: 'ArrowUp' }), false, 'before the page is up');
  const { manager } = fakeManager();
  b.attach(manager);
  assert.equal(b.command('key', { key: 'ArrowUp', ctrl: true }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], manager);
  assert.deepEqual([calls[0][1].key, calls[0][1].keyCode, calls[0][1].ctrlKey], ['ArrowUp', 38, true]);
  for (const bad of [undefined, 'ArrowUp', { key: 'NotAKey' }, { key: 'F13' }]) assert.equal(b.command('key', bad), false, JSON.stringify(bad));
  assert.equal(calls.length, 1, 'bad keys reach nothing');
  const none = createHostBridge({ handler: recorder(), schedule: frames().schedule, flag: fakeFlag() });
  none.attach(manager);
  assert.equal(none.command('key', { key: 'a' }), false, 'no input host: false');
  const refused = createHostBridge({ handler: recorder(), schedule: frames().schedule, flag: fakeFlag(), input: { key: () => false } });
  refused.attach(manager);
  assert.equal(refused.command('key', { key: 'a' }), false, 'no view took it: false');
});

test('text: typed into the focused terminal through xterm\'s input, as typing', () => {
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, flag: fakeFlag() });
  assert.equal(b.command('text', 'ls'), false, 'before the page is up');
  const { manager, typed } = fakeManager();
  b.attach(manager);
  assert.equal(b.command('text', 'echo "it\'s — ok" -- --x'), true);
  assert.deepEqual(typed, [['echo "it\'s — ok" -- --x', true]]);
  for (const bad of [undefined, '', 42, ['a'], { text: 'a' }]) assert.equal(b.command('text', bad), false, JSON.stringify(bad));
  assert.equal(typed.length, 1);
  manager.readOnly = true;
  assert.equal(b.command('text', 'x'), false, 'read-only: false (the write guard refuses the send)');
  manager.readOnly = false;
  manager.focusedView = { terminal: { input() { throw new Error('a reader takes no input'); } } };
  assert.equal(b.command('text', 'x'), false, 'a reader: false');
  manager.focusedView = null;
  assert.equal(b.command('text', 'x'), false, 'no view: false');
});

test('paste: the page\'s host paste path, with the string as given', () => {
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, flag: fakeFlag() });
  const { manager, pasted } = fakeManager();
  b.attach(manager);
  assert.equal(b.command('paste', 'line 1\nline "2"'), true);
  assert.deepEqual(pasted, ['line 1\nline "2"']);
  for (const bad of [undefined, '', 7, { text: 'a' }]) assert.equal(b.command('paste', bad), false);
  manager.pasteFromHost = () => false;
  assert.equal(b.command('paste', 'x'), false, 'refused by the page (read-only): false');
  delete manager.pasteFromHost;
  assert.equal(b.command('paste', 'x'), false);
});

test('inputTarget is in the state, and a focus change is reported in the next frame', async () => {
  const h = recorder();
  const f = frames();
  let target = 'terminal';
  let watcher = null;
  const input = { key: () => true, target: () => target, watch: (fn) => { watcher = fn; } };
  const b = createHostBridge({ handler: h, schedule: f.schedule, input, flag: fakeFlag() });
  const { manager } = fakeManager();
  b.attach(manager);
  await tick();
  assert.equal(h.msgs[0].state.inputTarget, 'terminal');
  assert.equal(typeof watcher, 'function');
  target = 'field';
  watcher();
  f.run();
  assert.equal(h.msgs.at(-1).type, 'state');
  assert.equal(h.msgs.at(-1).state.inputTarget, 'field');
  const n = h.msgs.length;
  watcher(); f.run();
  assert.equal(h.msgs.length, n, 'focus moving with no change of target says nothing');
  target = 'terminal';
  watcher(); f.run();
  assert.equal(h.msgs.at(-1).state.inputTarget, 'terminal');
  assert.equal(b.getState().inputTarget, 'terminal');
});

test('without an input host the target is the view\'s presence', () => {
  const b = createHostBridge({ handler: recorder(), schedule: frames().schedule, flag: fakeFlag() });
  const { manager } = fakeManager();
  b.attach(manager);
  assert.equal(b.getState().inputTarget, 'terminal');
  manager.focusedView = null;
  assert.equal(b.getState().inputTarget, 'none');
});

test("Exposé's hosted filter field is a field; its Show menu and its tiles are not", () => {
  // The hosted header (hostSettings has 'expose', touch) draws the filter as a real
  // <input type="search"> inside Exposé's shadow root: the text-field rule makes it
  // 'field', so the host hands over the system keyboard. Exposé itself is NOT a
  // key-taking panel: its Show <select> or a tapped tile must leave the keyboard with
  // the host ('terminal').
  const filter = el('INPUT', { attrs: { type: 'search' }, type: 'search' });
  assert.equal(inputTargetOf({ activeElement: filter, hosts: ['TMUXTOGO-EXPOSE'], hasView: true }), 'field');
  assert.equal(inputTargetOf({ activeElement: el('SELECT'), hosts: ['TMUXTOGO-EXPOSE'], hasView: true }), 'terminal');
  assert.equal(inputTargetOf({ activeElement: el('TMUXTOGO-EXPOSE'), hasView: true }), 'terminal');
  assert.equal(KEY_PANELS.includes('TMUXTOGO-EXPOSE'), false);
});
