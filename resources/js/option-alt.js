// Left Option sends Alt (Settings > Terminal > "Left Option sends Alt", on by default).
//
// On a Mac, xterm.js treats Option as the key that composes characters: macOptionIsMeta is
// off, so Option+F reaches the program as `ƒ` and Option+E starts a dead key, never as
// Alt+F (`ESC f`). TUIs that bind Alt keys (micro, Emacs, readline's Meta bindings) never
// get them. Turning macOptionIsMeta on would fix that for BOTH Option keys and take away
// é, ü, ß … from anyone who types them, so instead the LEFT Option sends Alt and the RIGHT
// Option keeps composing, as Terminal.app and iTerm2 let you choose.
//
// A letter's KeyboardEvent does not say which Option is held, so the page tracks it from
// the keydown/keyup of `AltLeft` / `AltRight` (createAltTracker; terminal-unit.js feeds it
// from window listeners and resets it on blur). And `ev.key` is useless here: it is the
// composed character (`ƒ`) or `Dead`, so the byte sent is worked out from `ev.code`, the
// physical key, through a US-layout table (BASE_KEYS). On another layout the key sends what
// its US legend would (Option+the key labelled Z on a German keyboard sends ESC y): the
// physical key is all a composing keyboard tells the page.
//
// Untouched: anything with Control (tmuxtogo's own ⌃⌥ chords) or Command; keys outside the
// table (arrows, Backspace, Enter … xterm.js and arrow-keys.js already send their Alt
// forms); every platform but a Mac (xterm.js already sends ESC + key for Alt there); and a
// page under a native host, which supplies its own keyboard.
//
// Import-free and pure apart from the default storage and navigator, so it runs under node
// (test/option-alt.test.mjs).

export const LEFT_OPTION_KEY = 'tmuxtogo-left-option-alt';
export const LEFT_OPTION_DEFAULT = true;

// US-layout base and shifted character for each physical key the setting covers.
export const BASE_KEYS = (() => {
  const t = {
    Backquote: ['`', '~'], Minus: ['-', '_'], Equal: ['=', '+'],
    BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'],
    Semicolon: [';', ':'], Quote: ["'", '"'], Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'],
    Space: [' ', ' '],
  };
  const shiftedDigits = ')!@#$%^&*(';
  for (let d = 0; d <= 9; d += 1) t[`Digit${d}`] = [String(d), shiftedDigits[d]];
  for (let c = 0; c < 26; c += 1) {
    const lower = String.fromCharCode(97 + c);
    t[`Key${lower.toUpperCase()}`] = [lower, lower.toUpperCase()];
  }
  return Object.freeze(t);
})();

// Option composes characters where xterm.js says the platform is a Mac: its own test
// (Browser.ts isMac), so the setting acts exactly where xterm would otherwise compose.
const MAC_PLATFORMS = ['Macintosh', 'MacIntel', 'MacPPC', 'Mac68K'];
export function optionComposes(platform) {
  return MAC_PLATFORMS.includes(platform);
}

// Where the setting means anything: Option composes, and no native host supplies the
// keyboard. The settings entry is present, and the key handler acts, only here.
export function leftOptionApplies(platform = globalThis.navigator?.platform, hosted = !!globalThis.tmuxToGoHost) {
  return optionComposes(platform) && !hosted;
}

const local = () => { try { return globalThis.localStorage ?? null; } catch (e) { return null; } };

// The stored choice (this browser's local storage): on unless switched off.
export function loadLeftOptionAlt(storage = local()) {
  try {
    const v = storage?.getItem?.(LEFT_OPTION_KEY);
    if (v === '0') return false;
    if (v === '1') return true;
  } catch (e) { /* storage blocked: the default */ }
  return LEFT_OPTION_DEFAULT;
}

export function saveLeftOptionAlt(on, storage = local()) {
  try {
    storage.setItem(LEFT_OPTION_KEY, on ? '1' : '0');
    return true;
  } catch (e) { return false; }
}

// Which Option keys are down, from the keydown/keyup of AltLeft and AltRight. Any other key
// event that says no Alt is down clears both (a keyup lost to another window, say).
export function createAltTracker() {
  const held = {
    left: false,
    right: false,
    key(ev) {
      if (!ev) return;
      if (ev.code === 'AltLeft') held.left = ev.type === 'keydown';
      else if (ev.code === 'AltRight') held.right = ev.type === 'keydown';
      else if (ev.altKey === false) { held.left = false; held.right = false; }
    },
    reset() { held.left = false; held.right = false; },
  };
  return held;
}

/**
 * The bytes a keydown should send because the left Option is held, or null to leave the
 * event to xterm.js as before.
 * @param {{type: string, code?: string, altKey?: boolean, shiftKey?: boolean, ctrlKey?: boolean, metaKey?: boolean, isComposing?: boolean}} ev
 * @param {{left: boolean, right: boolean}} held  which Option keys are down (createAltTracker)
 * @param {{enabled?: boolean, mac?: boolean}} opts  the setting, and whether Option composes here
 * @returns {string|null}
 */
export function leftOptionBytes(ev, held, { enabled = LEFT_OPTION_DEFAULT, mac = false } = {}) {
  if (!enabled || !mac || !ev || ev.type !== 'keydown') return null;
  if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return null;
  // Only the left Option, alone: the right one (or both) keeps composing.
  if (!held?.left || held.right) return null;
  const pair = BASE_KEYS[ev.code];
  if (!pair) return null;
  return '\x1b' + pair[ev.shiftKey ? 1 : 0];
}
