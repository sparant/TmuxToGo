// Left Option sends Alt (resources/js/option-alt.js): the pure decision, the held-Option
// tracker, the platform test and the stored choice.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_KEYS, LEFT_OPTION_KEY, createAltTracker, leftOptionBytes, optionComposes, leftOptionApplies,
  loadLeftOptionAlt, saveLeftOptionAlt,
} from '../resources/js/option-alt.js';

const LEFT = { left: true, right: false };
const RIGHT = { left: false, right: true };
const ON = { enabled: true, mac: true };
// A Mac's keydown for Option+<code>: ev.key is the composed character (or Dead), never the base key.
const key = (code, extra = {}) => ({ type: 'keydown', code, key: 'ƒ', altKey: true, shiftKey: false, ctrlKey: false, metaKey: false, ...extra });

test('left Option + a letter sends ESC and the base letter, from ev.code not ev.key', () => {
  assert.equal(leftOptionBytes(key('KeyF'), LEFT, ON), '\x1bf');
  assert.equal(leftOptionBytes(key('KeyE', { key: 'Dead' }), LEFT, ON), '\x1be', 'a dead key (Option+E) too');
  assert.equal(leftOptionBytes(key('KeyU', { key: 'Dead' }), LEFT, ON), '\x1bu');
  assert.equal(leftOptionBytes(key('KeyN', { key: 'Dead' }), LEFT, ON), '\x1bn');
  assert.equal(leftOptionBytes(key('KeyI', { key: 'Dead' }), LEFT, ON), '\x1bi');
  assert.equal(leftOptionBytes(key('Backquote', { key: 'Dead' }), LEFT, ON), '\x1b`');
});

test('Shift picks the shifted character (US layout)', () => {
  assert.equal(leftOptionBytes(key('KeyF', { shiftKey: true, key: 'Ï' }), LEFT, ON), '\x1bF');
  assert.equal(leftOptionBytes(key('Digit1', { shiftKey: true }), LEFT, ON), '\x1b!');
  assert.equal(leftOptionBytes(key('Slash', { shiftKey: true }), LEFT, ON), '\x1b?');
  assert.equal(leftOptionBytes(key('Period'), LEFT, ON), '\x1b.');
  assert.equal(leftOptionBytes(key('Period', { shiftKey: true }), LEFT, ON), '\x1b>');
});

test('the table covers letters, digits, punctuation and Space, base and shifted', () => {
  const codes = Object.keys(BASE_KEYS);
  assert.equal(codes.length, 26 + 10 + 11 + 1);
  for (let c = 0; c < 26; c += 1) {
    const l = String.fromCharCode(97 + c);
    assert.deepEqual(BASE_KEYS[`Key${l.toUpperCase()}`], [l, l.toUpperCase()]);
  }
  assert.deepEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => BASE_KEYS[`Digit${d}`].join('')),
    ['0)', '1!', '2@', '3#', '4$', '5%', '6^', '7&', '8*', '9(']);
  assert.deepEqual(Object.fromEntries(['Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash', 'Backquote', 'Space']
    .map((c) => [c, BASE_KEYS[c].join('')])), {
    Minus: '-_', Equal: '=+', BracketLeft: '[{', BracketRight: ']}', Backslash: '\\|', Semicolon: ';:', Quote: '\'"',
    Comma: ',<', Period: '.>', Slash: '/?', Backquote: '`~', Space: '  ',
  });
  assert.equal(leftOptionBytes(key('Space'), LEFT, ON), '\x1b ');
});

test('the right Option, or both, keep composing', () => {
  assert.equal(leftOptionBytes(key('KeyF'), RIGHT, ON), null);
  assert.equal(leftOptionBytes(key('KeyF'), { left: true, right: true }, ON), null);
  assert.equal(leftOptionBytes(key('KeyF'), { left: false, right: false }, ON), null, 'no Option seen going down: as before');
});

test('left alone: Control, Command, no Alt, a composition, keys outside the table, other events', () => {
  assert.equal(leftOptionBytes(key('KeyT', { ctrlKey: true }), LEFT, ON), null, 'a ⌃⌥ chord is tmuxtogo\'s');
  assert.equal(leftOptionBytes(key('KeyC', { metaKey: true }), LEFT, ON), null, 'anything with Command');
  assert.equal(leftOptionBytes(key('KeyF', { altKey: false, key: 'f' }), LEFT, ON), null);
  assert.equal(leftOptionBytes(key('KeyF', { isComposing: true }), LEFT, ON), null);
  for (const code of ['ArrowLeft', 'Backspace', 'Enter', 'Tab', 'Escape', 'F1', 'Numpad1', 'AltLeft', 'IntlBackslash']) {
    assert.equal(leftOptionBytes(key(code), LEFT, ON), null, code);
  }
  assert.equal(leftOptionBytes(key('KeyF', { type: 'keyup' }), LEFT, ON), null);
  assert.equal(leftOptionBytes(key('KeyF', { type: 'keypress' }), LEFT, ON), null);
  assert.equal(leftOptionBytes(null, LEFT, ON), null);
});

test('off, or not a Mac: nothing (xterm.js already sends ESC + key for Alt elsewhere)', () => {
  assert.equal(leftOptionBytes(key('KeyF'), LEFT, { enabled: false, mac: true }), null);
  assert.equal(leftOptionBytes(key('KeyF'), LEFT, { enabled: true, mac: false }), null);
  assert.equal(leftOptionBytes(key('KeyF'), LEFT, {}), null, 'mac defaults to false');
  assert.equal(leftOptionBytes(key('KeyF'), LEFT, { mac: true }), '\x1bf', 'the setting defaults to on');
});

test('the tracker follows AltLeft / AltRight keydown and keyup', () => {
  const t = createAltTracker();
  assert.deepEqual([t.left, t.right], [false, false]);
  t.key({ type: 'keydown', code: 'AltLeft', key: 'Alt', altKey: true });
  assert.deepEqual([t.left, t.right], [true, false]);
  t.key({ type: 'keydown', code: 'KeyF', key: 'ƒ', altKey: true });
  assert.deepEqual([t.left, t.right], [true, false], 'a letter with Alt changes nothing');
  t.key({ type: 'keydown', code: 'AltRight', key: 'Alt', altKey: true });
  assert.deepEqual([t.left, t.right], [true, true]);
  t.key({ type: 'keyup', code: 'AltLeft', key: 'Alt', altKey: true });
  assert.deepEqual([t.left, t.right], [false, true]);
  t.key({ type: 'keyup', code: 'AltRight', key: 'Alt', altKey: false });
  assert.deepEqual([t.left, t.right], [false, false]);
});

test('the tracker forgets on reset (blur) and on a key that says no Alt is down', () => {
  const t = createAltTracker();
  t.key({ type: 'keydown', code: 'AltLeft', altKey: true });
  t.reset();
  assert.equal(t.left, false, 'blur: the keyup will never come');
  t.key({ type: 'keydown', code: 'AltLeft', altKey: true });
  t.key({ type: 'keydown', code: 'KeyF', altKey: false });
  assert.equal(t.left, false, 'a keyup lost elsewhere is not held forever');
  t.key(null);
  assert.equal(t.left, false);
});

test('Option composes where xterm.js says the platform is a Mac', () => {
  for (const p of ['MacIntel', 'Macintosh', 'MacPPC', 'Mac68K']) assert.equal(optionComposes(p), true, p);
  for (const p of ['Linux x86_64', 'Win32', 'iPhone', 'iPad', '', undefined, 'darwin']) assert.equal(optionComposes(p), false, String(p));
  assert.equal(leftOptionApplies('MacIntel', false), true);
  assert.equal(leftOptionApplies('MacIntel', true), false, 'a native host supplies the keyboard');
  assert.equal(leftOptionApplies('Linux x86_64', false), false);
});

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
}

test('the stored choice: on by default, off once switched off, back on', () => {
  const st = fakeStorage();
  assert.equal(loadLeftOptionAlt(st), true);
  assert.equal(saveLeftOptionAlt(false, st), true);
  assert.equal(st.m.get(LEFT_OPTION_KEY), '0');
  assert.equal(loadLeftOptionAlt(st), false);
  assert.equal(saveLeftOptionAlt(true, st), true);
  assert.equal(loadLeftOptionAlt(st), true);
  assert.equal(loadLeftOptionAlt(fakeStorage({ [LEFT_OPTION_KEY]: 'junk' })), true, 'anything else: the default');
  assert.equal(loadLeftOptionAlt(null), true, 'no storage: the default');
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(loadLeftOptionAlt(broken), true);
  assert.equal(saveLeftOptionAlt(false, broken), false);
});
