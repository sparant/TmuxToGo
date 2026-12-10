// Host input (host bridge version 2): a native host that supplies its own keyboard
// sends the page logical keys, text and pastes, and learns where typing should go.
// The contract is in README.md ("Host bridge", *Input*); host-bridge.js runs the
// commands, this module holds the parts that are about keys and focus.
//
//   key    { key, ctrl, alt, shift, meta, repeat }: a DOM key name ('ArrowUp', 'F5',
//          'Escape', 'c', '%'). Delivered as the browser delivers a real key — a
//          keydown (a keypress for a character), a keyup, and the release of the
//          modifiers — dispatched on the focused view's xterm input. So the page's
//          own chords (SplitManager's ⌃⌥ listener, keyed on `code`), the view's key
//          handler (terminal-unit.js's arrows and copy/paste, the reader's keys) and
//          xterm's own encoding for the terminal's current modes all see it exactly
//          as they see a key typed on a keyboard. The app never sends escape bytes.
//   hostInput   the profile flag: the host supplies the keyboard. The page's
//          soft-keyboard helpers stand down (keyboard-follow.js, the bottom bar of
//          components/mobile-controls.js) and the terminals do not take keyboard
//          focus by themselves (bindTerminal below). The terminal the keys go to
//          is still drawn with the focused cursor (setHostFocus, "the cursor").
//   inputTarget the state field: 'field' while the keyboard is in a text field of
//          the page (find, rename, a dialog's box) or in the sidebar, which runs its
//          own keyboard browse and type-ahead filter; 'terminal' while a terminal or
//          reader view is the focused view; 'none' before there is one.
//
// Dependency-free: the DOM objects are injected, so it runs under node
// (test/host-input.test.mjs).

// ---- the hostInput flag ---------------------------------------------------------

// One flag for the page, set by the host bridge from the profile. A singleton for
// the reason writeAuthority is one: the custom elements and the terminals are built
// before any wiring could reach them, so the only thing they can read is an import.
class HostInputFlag {
  constructor() { this._on = false; this._subs = new Set(); }
  get on() { return this._on; }
  set(on) {
    const next = on === true;
    if (next === this._on) return;
    this._on = next;
    for (const fn of this._subs) { try { fn(next); } catch (e) { /* one listener must not stop the rest */ } }
  }
  // fn(on) now and on every change; returns the unsubscribe.
  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this._subs.add(fn);
    try { fn(this._on); } catch (e) { /* as above */ }
    return () => this._subs.delete(fn);
  }
}

export const hostInput = new HostInputFlag();

// A terminal of a view (TerminalUnit, ReaderView) under the flag: while it is on,
// the page's own calls to term.focus() — on connect, on a reconnect, after a
// sidebar pick, when a panel or the find bar closes — do not focus xterm's input.
// They mean "the keyboard goes back to the terminal", so what has the keyboard
// instead (a field, the sidebar) lets go of it, and inputTarget returns to
// 'terminal'. And xterm's input carries inputmode="none", so a tap that does focus
// it (xterm focuses on a press) does not raise the web view's own keyboard over
// the host's. Returns the unsubscribe.
export function bindTerminal(term) {
  if (!term || typeof term.focus !== 'function') return () => {};
  const focus = term.focus.bind(term);
  term.focus = (...args) => {
    if (!hostInput.on) { focus(...args); return; }
    const ta = term.textarea;
    const doc = ta?.ownerDocument;
    const el = deepActiveElement(doc);
    if (el && el !== ta && el !== doc?.body && typeof el.blur === 'function') el.blur();
  };
  const unlook = bindCursorLook(term);
  const unsub = hostInput.subscribe((on) => {
    if (!on) setHostFocus(term, false);
    const ta = term.textarea;
    if (!ta) return;
    if (on) ta.setAttribute('inputmode', 'none');
    else ta.removeAttribute('inputmode');
  });
  return () => { unsub(); unlook(); };
}

// ---- the cursor -----------------------------------------------------------------

// Under hostInput the terminal is where keys go although its xterm input never has
// DOM focus, and xterm draws the cursor from DOM focus alone (CoreBrowserService
// .isFocused: the input had the last focus event and the document has focus) — so
// it drew the unfocused outline over the terminal being typed into. A terminal the
// host input has (setHostFocus, driven by createInputHost's sync) reads as focused
// to xterm's renderers: the focused cursor style, blinking as configured. Its input
// still never takes DOM focus (that would raise the web view's own keyboard).
// Without hostInput nothing changes: the override defers to xterm's own answer.
const HOST_FOCUS = Symbol('tmuxtogo.hostFocus');

// xterm's own focus service, or null (a stub terminal, another xterm build).
const browserService = (term) => term?._core?._coreBrowserService || null;

function xtermFocusGetter(cbs) {
  for (let o = Object.getPrototypeOf(cbs); o; o = Object.getPrototypeOf(o)) {
    const d = Object.getOwnPropertyDescriptor(o, 'isFocused');
    if (d) return typeof d.get === 'function' ? d.get : null;
  }
  return null;
}

function bindCursorLook(term) {
  const cbs = browserService(term);
  const own = cbs && xtermFocusGetter(cbs);
  if (!own) return () => {};
  try {
    Object.defineProperty(cbs, 'isFocused', {
      configurable: true,
      get() { return (hostInput.on && term[HOST_FOCUS] === true) || own.call(this); },
    });
  } catch (e) { return () => {}; }
  // A real blur of the input (a tap focused it, then the page dropped it) pauses
  // xterm's blink; while the host input still has the terminal, resume it.
  const ta = term.textarea;
  const onBlur = () => queueMicrotask(() => { if (hostInput.on && term[HOST_FOCUS] === true) drawFocus(term); });
  ta?.addEventListener?.('blur', onBlur);
  return () => {
    ta?.removeEventListener?.('blur', onBlur);
    try { delete cbs.isFocused; } catch (e) { /* as above */ }
  };
}

// Redraw the cursor for the terminal's focus as xterm now reads it: the renderer's
// focus/blur hooks start or pause the blink and redraw the cursor.
function drawFocus(term) {
  const cbs = browserService(term);
  const rs = term?._core?._renderService;
  if (!cbs || !rs) return;
  try { if (cbs.isFocused) rs.handleFocus(); else rs.handleBlur(); } catch (e) { /* torn down */ }
}

// The host input has (on) or no longer has (off) this terminal. Only true counts;
// redraws only on a change.
export function setHostFocus(term, on) {
  if (!term) return;
  const next = on === true;
  if ((term[HOST_FOCUS] === true) === next) return;
  term[HOST_FOCUS] = next;
  drawFocus(term);
}

export const hasHostFocus = (term) => !!term && term[HOST_FOCUS] === true;

// ---- keys -----------------------------------------------------------------------

// The named keys a host may send, with the legacy keyCode xterm encodes from and
// the `code` the page's chords match. The DOM names them (KeyboardEvent.key), so a
// hardware keyboard's events map with no table on the app's side.
const NAMED = {
  Escape: [27, 'Escape'], Tab: [9, 'Tab'], Enter: [13, 'Enter'], Backspace: [8, 'Backspace'],
  Delete: [46, 'Delete'], Insert: [45, 'Insert'], Home: [36, 'Home'], End: [35, 'End'],
  PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'],
  ArrowLeft: [37, 'ArrowLeft'], ArrowUp: [38, 'ArrowUp'], ArrowRight: [39, 'ArrowRight'], ArrowDown: [40, 'ArrowDown'],
};
for (let i = 1; i <= 12; i++) NAMED[`F${i}`] = [111 + i, `F${i}`];

// The keys of a US layout that type a character: [unshifted, shifted, keyCode, code].
// A character's key carries the code and keyCode of the key that types it, and Shift
// when that takes Shift, as a real keydown does — the chords match ⌃⌥% as Shift +
// Digit5, and xterm encodes Alt and Ctrl combinations from the keyCode.
const KEYS = [
  ['`', '~', 192, 'Backquote'], ['1', '!', 49, 'Digit1'], ['2', '@', 50, 'Digit2'], ['3', '#', 51, 'Digit3'],
  ['4', '$', 52, 'Digit4'], ['5', '%', 53, 'Digit5'], ['6', '^', 54, 'Digit6'], ['7', '&', 55, 'Digit7'],
  ['8', '*', 56, 'Digit8'], ['9', '(', 57, 'Digit9'], ['0', ')', 48, 'Digit0'], ['-', '_', 189, 'Minus'],
  ['=', '+', 187, 'Equal'], ['[', '{', 219, 'BracketLeft'], [']', '}', 221, 'BracketRight'],
  ['\\', '|', 220, 'Backslash'], [';', ':', 186, 'Semicolon'], ["'", '"', 222, 'Quote'],
  [',', '<', 188, 'Comma'], ['.', '>', 190, 'Period'], ['/', '?', 191, 'Slash'], [' ', ' ', 32, 'Space'],
];
for (let c = 97; c <= 122; c++) {
  const l = String.fromCharCode(c);
  KEYS.push([l, l.toUpperCase(), c - 32, `Key${l.toUpperCase()}`]);
}
const CHAR = new Map();   // character → { base, shifted, keyCode, code, shift }
for (const [base, shifted, keyCode, code] of KEYS) {
  CHAR.set(base, { base, shifted, keyCode, code, shift: false });
  if (shifted !== base) CHAR.set(shifted, { base, shifted, keyCode, code, shift: true });
}

export const NAMED_KEYS = Object.freeze(Object.keys(NAMED));

const bool = (v) => v === true;

// The keyboard event a `key` command stands for, or null for a bad argument.
// { key, code, keyCode, charCode, shiftKey, ctrlKey, altKey, metaKey, repeat }.
// charCode is the character's code for a character typed without Ctrl, Alt or Meta
// (it then also gets a keypress, as in a browser), else 0.
//
// A character and Shift agree as on a keyboard: { key: 'b', shift: true } is 'B'
// and { key: '%' } has Shift; a letter's case follows Shift both ways. A character
// a US layout has no key for (é, ß) is sent with keyCode 0 and code '' — xterm
// types it through its keypress; it has no chords. One character only, in the
// Basic Multilingual Plane (anything else is `text`). F13 and up, the keypad and
// lone modifier keys are not keys here.
export function keyEventInit(arg) {
  if (!arg || typeof arg !== 'object' || Array.isArray(arg) || typeof arg.key !== 'string') return null;
  const ctrlKey = bool(arg.ctrl), altKey = bool(arg.alt), metaKey = bool(arg.meta), repeat = bool(arg.repeat);
  let shiftKey = bool(arg.shift);
  let key = arg.key, keyCode, code, charCode = 0;
  if (Object.prototype.hasOwnProperty.call(NAMED, key)) {
    [keyCode, code] = NAMED[key];
  } else {
    if (key.length !== 1) return null;                     // one UTF-16 unit: BMP only
    const cp = key.charCodeAt(0);
    if (cp < 0x20 || cp === 0x7f || (cp >= 0xd800 && cp <= 0xdfff)) return null;   // control bytes, halves
    const k = CHAR.get(key);
    if (k) {
      if (k.base !== k.shifted) {
        if (k.shift) shiftKey = true;                      // '%' is typed with Shift
        key = shiftKey ? k.shifted : k.base;               // 'b' + Shift is 'B'
      }
      keyCode = k.keyCode;
      code = k.code;
    } else {
      keyCode = 0;
      code = '';
    }
    if (!ctrlKey && !altKey && !metaKey) charCode = key.charCodeAt(0);
  }
  return { key, code, keyCode, charCode, shiftKey, ctrlKey, altKey, metaKey, repeat };
}

// Bytes for a key xterm encodes as nothing although a terminal sends something for
// it, used only when the key reached a live terminal, no chord took it and xterm
// sent nothing: Ctrl-^ (RS), Ctrl-/ (US), Ctrl-? (DEL), Ctrl-2 (NUL) — xterm leaves
// the shifted ones out and Ctrl-/ entirely — and Alt with a character as Esc then
// the character, which xterm drops where it takes Option for a third-level shift
// (an iPad reports itself as a Mac). Null otherwise.
export function fallbackBytes(init) {
  if (!init || init.metaKey || init.code === undefined) return null;
  if (init.ctrlKey && !init.altKey) {
    return { '^': '\x1e', '/': '\x1f', '?': '\x7f', '2': '\x00' }[init.key] ?? null;
  }
  if (init.altKey && !init.ctrlKey && init.key.length === 1) return '\x1b' + init.key;
  return null;
}

// The modifier keys a key was sent with, as keyup events (released after the key,
// as when a person lets go): ends what waits for a release, such as the ⌃⌥L walk.
const MODS = [['shiftKey', 'Shift', 16, 'ShiftLeft'], ['ctrlKey', 'Control', 17, 'ControlLeft'],
  ['altKey', 'Alt', 18, 'AltLeft'], ['metaKey', 'Meta', 91, 'MetaLeft']];

// A KeyboardEvent with the legacy fields set. Browsers ignore keyCode/charCode/which
// in the init dictionary (or not, depending on the engine), so they are defined on
// the event itself, where xterm reads them.
function makeEvent(KeyboardEvent, type, init, { keyCode, charCode, ...mods }) {
  const ev = new KeyboardEvent(type, {
    key: init.key, code: init.code, location: 0, repeat: init.repeat,
    shiftKey: mods.shiftKey, ctrlKey: mods.ctrlKey, altKey: mods.altKey, metaKey: mods.metaKey,
    bubbles: true, cancelable: true, composed: true,
  });
  const which = type === 'keypress' ? charCode : keyCode;
  for (const [k, v] of [['keyCode', type === 'keypress' ? charCode : keyCode], ['charCode', charCode], ['which', which]]) {
    try { Object.defineProperty(ev, k, { get: () => v, configurable: true }); } catch (e) { /* read-only engine */ }
  }
  return ev;
}

// Deliver a key to a view: dispatch it on the view's xterm input (`term.textarea`)
// as a browser does. `send(bytes)` is the view's way to type the fallback bytes
// (null for a view that takes no input, the reader). Returns
// { prevented, sent } — whether a listener cancelled the keydown, and whether any
// bytes were typed into the terminal.
//
// The keyup would make xterm focus its input (it does after every non-modifier key,
// assuming the key came from there), which a host key must not do: the input's
// focus() is stubbed out while the events run.
export function deliverKey(term, init, { KeyboardEvent, send = null }) {
  const ta = term?.textarea;
  if (!ta || typeof ta.dispatchEvent !== 'function' || typeof KeyboardEvent !== 'function') return null;
  let sent = false;
  const sub = typeof term.onData === 'function' ? term.onData(() => { sent = true; }) : null;
  const ownFocus = Object.prototype.hasOwnProperty.call(ta, 'focus');
  const keepFocus = ta.focus;
  try { ta.focus = () => {}; } catch (e) { /* not writable */ }
  let prevented = false;
  try {
    const down = makeEvent(KeyboardEvent, 'keydown', init, init);
    ta.dispatchEvent(down);
    prevented = down.defaultPrevented;
    if (!prevented && init.charCode) ta.dispatchEvent(makeEvent(KeyboardEvent, 'keypress', init, init));
    ta.dispatchEvent(makeEvent(KeyboardEvent, 'keyup', init, init));
    let held = { ...init };
    for (const [flag, key, keyCode, code] of MODS) {
      if (!init[flag]) continue;
      held = { ...held, [flag]: false };
      ta.dispatchEvent(makeEvent(KeyboardEvent, 'keyup', { key, code, repeat: false }, { ...held, keyCode, charCode: 0 }));
    }
  } finally {
    try { if (ownFocus) ta.focus = keepFocus; else delete ta.focus; } catch (e) { /* as above */ }
    try { sub?.dispose?.(); } catch (e) { /* gone with the terminal */ }
  }
  if (!sent && !prevented && send) {
    const bytes = fallbackBytes(init);
    if (bytes) { send(bytes); sent = true; }
  }
  return { prevented, sent };
}

// ---- where typing goes ----------------------------------------------------------

// Input types that take typed text. A checkbox, a range or a button that has focus
// is not a text field: the host keeps the keyboard.
const TEXT_INPUTS = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']);

// Is `el` a text field of the page? xterm's own input (a textarea) is the
// terminal's, not a field.
export function isTextField(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.classList?.contains('xterm-helper-textarea')) return false;
  if (el.isContentEditable) return true;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA') return !el.disabled && !el.readOnly;
  if (tag === 'INPUT') return TEXT_INPUTS.has(String(el.getAttribute?.('type') ?? el.type ?? '').toLowerCase()) && !el.disabled && !el.readOnly;
  return false;
}

// The element that really has focus: through open shadow roots (a Lit component's
// field reads as the component on document.activeElement).
export function deepActiveElement(doc) {
  let el = doc?.activeElement || null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

// The panels that take typed keys themselves (SplitManager._keyboardInPanel): the
// windows sidebar (keyboard browse, type-ahead filter) and its clipboard and marks.
export const KEY_PANELS = Object.freeze(['TMUXTOGO-SIDEBAR', 'TMUXTOGO-COPY-SIDEBAR']);

// The element that really has focus and the shadow hosts it is inside, outermost first.
export function deepFocus(doc) {
  let el = doc?.activeElement || null;
  const hosts = [];
  while (el?.shadowRoot?.activeElement) { hosts.push(String(el.tagName || '').toUpperCase()); el = el.shadowRoot.activeElement; }
  return { el, hosts };
}

// The rule: the keyboard in a text field or a key-taking panel is 'field'; else the
// terminal side when the page has a focused view (a terminal or a reader — under
// hostInput its xterm input need not have DOM focus, the view is still where keys
// go); else 'none'. A button that kept focus after a tap is not a field.
export function inputTargetOf({ activeElement = null, hosts = [], hasView = false } = {}) {
  if (isTextField(activeElement)) return 'field';
  const tag = String(activeElement?.tagName || '').toUpperCase();
  if (activeElement && (KEY_PANELS.includes(tag) || hosts.some((h) => KEY_PANELS.includes(h)))) return 'field';
  return hasView ? 'terminal' : 'none';
}

// ---- on the real page -----------------------------------------------------------

// What host-bridge.js injects as `input`: key delivery to the SplitManager's
// focused view, the inputTarget rule over the document's focus, and a watch on
// focus moving (focusin/focusout, which cross shadow roots).
export function createInputHost({ win = globalThis }) {
  const doc = win.document;
  return {
    key(manager, init) {
      const view = manager?.focusedView;
      const term = view?.terminal;
      if (!term) return false;
      // A live view types the fallback bytes as typing; a reader takes no input.
      const send = typeof view.sendInput === 'function' && typeof term.input === 'function'
        ? (bytes) => term.input(bytes, true) : null;
      return !!deliverKey(term, init, { KeyboardEvent: win.KeyboardEvent, send });
    },
    target(manager) {
      const { el, hosts } = deepFocus(doc);
      return inputTargetOf({ activeElement: el, hosts, hasView: !!manager?.focusedView });
    },
    // The cursor: the focused view's terminal is drawn focused while hostInput is on
    // and the keyboard is the terminal's ('terminal'); every other one, and all of
    // them without hostInput or while a field has the keyboard, as xterm sees it.
    sync(manager) {
      const focused = hostInput.on && this.target(manager) === 'terminal' ? manager?.focusedView : null;
      const views = typeof manager?._allViews === 'function' ? manager._allViews() : [manager?.focusedView];
      for (const v of views) if (v?.terminal) setHostFocus(v.terminal, v === focused);
    },
    watch(onChange) {
      if (!doc?.addEventListener) return;
      doc.addEventListener('focusin', onChange, true);
      doc.addEventListener('focusout', onChange, true);
    },
  };
}
