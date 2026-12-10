// The other terminal: on a phone (a native host's profile `views: 'two'`) the page has
// exactly two views, the main terminal and "the other terminal", and none can be made by
// hand. The host turns the other one on and off and says how the pose arranges the two
// (host-bridge.js command `otherTerminal`); SplitManager draws it (split-manager.js, "the
// other terminal"). This file is the pure part: the command's argument, the state it
// leads to, where each view goes, and the window the other terminal opens on.
//
//   arrange  replace     the other view fills the terminal area; the main view is parked
//                        (its socket live, not drawn), so switching back is instant
//            stacked     both, top and bottom, half each
//            sideBySide  both, left and right, half each
//            panel       the other view in the panel region (a book split's right pane);
//                        with no panel region it is parked
//
// The second view is a grouped session of its own, like any split region. Turning it off
// parks it rather than closing it, so turning it on again is instant too. `away` (the
// host opened it in its other window, a second app instance) closes it here: that window
// shows it now. `window` hands a window back to it (the second instance closed).
// `promote` (with `on: false`) trades the two views' windows first: the main view closed by
// hand while both are drawn (closeViewCommand, worklist item 157).
//
// Pure: no DOM, no store. Run under node (test/other-terminal.test.mjs).

import { toRef, tmuxIdOf } from './item-ref.js';

export const OTHER_ARRANGES = Object.freeze(['replace', 'stacked', 'sideBySide', 'panel']);
export const VIEWS_TWO = 'two';
// The shared-store section (in the view profile's blob, @ttg_state_<profile>) that keeps
// the other terminal's window across reloads and reconnects.
export const OTHER_SECTION = 'otherTerminal';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const WINDOW_RE = /^@[0-9]+$/;

// Is the page capped at two views (the profile's `views`)?
export function viewsCapped(profile) {
  return isObj(profile) && profile.views === VIEWS_TWO;
}

// The command's argument made safe: { on?, arrange?, window?, session?, away?, promote? } with
// only the fields given, or null for anything malformed (a non-object, an unknown
// arrange, a field of the wrong type, nothing at all).
export function normalizeOtherArgs(args) {
  if (!isObj(args)) return null;
  const out = {};
  if (args.on !== undefined) {
    if (typeof args.on !== 'boolean') return null;
    out.on = args.on;
  }
  if (args.arrange !== undefined) {
    if (!OTHER_ARRANGES.includes(args.arrange)) return null;
    out.arrange = args.arrange;
  }
  if (args.window !== undefined && args.window !== null) {
    if (typeof args.window !== 'string' || !WINDOW_RE.test(args.window)) return null;
    out.window = args.window;
  }
  if (args.session !== undefined && args.session !== null) {
    if (typeof args.session !== 'string') return null;
    out.session = args.session;
  }
  if (args.away !== undefined) {
    if (typeof args.away !== 'boolean') return null;
    out.away = args.away;
  }
  if (args.promote !== undefined) {
    if (typeof args.promote !== 'boolean') return null;
    out.promote = args.promote;
  }
  return Object.keys(out).length ? out : null;
}

export const INITIAL_OTHER = Object.freeze({ on: false, arrange: 'replace', away: false });

// The state after a command: `away: true` turns it off here (the other window shows it);
// any `on` given, or a window handed back, ends being away. Fields not given keep their
// value.
export function nextOtherState(prev, a) {
  const s = { ...INITIAL_OTHER, ...(isObj(prev) ? prev : {}) };
  if (!a) return s;
  if (a.arrange) s.arrange = a.arrange;
  if (a.away === true) {
    s.away = true;
    s.on = false;
    return s;
  }
  if (a.away === false || a.window || typeof a.on === 'boolean') s.away = false;
  if (typeof a.on === 'boolean') s.on = a.on;
  return s;
}

// Where the two views go for a state: { tree: 'main' | 'other' | 'col' | 'row',
// panel: bool, park: 'main' | 'other' | null }. `tree` is what the split area shows: one
// view alone, or both stacked (col) or side by side (row); `panel` puts the other view in
// the panel region; `park` is the view kept live and not drawn. `regionActive`: there is
// a panel region now.
//
// `keyboardUp` (the host's bottom inset says its keyboard is up, keyboardInsetUp) with the
// stacked arrangement: half a screen each above a keyboard is too small, so only the
// `focused` view ('main' | 'other') is drawn, filling the area above it, and the other is
// parked (`collapsed: true`); it is drawn again when the keyboard goes down.
export function otherPlacement(state, { regionActive = false, keyboardUp = false, focused = 'main' } = {}) {
  const s = { ...INITIAL_OTHER, ...(isObj(state) ? state : {}) };
  if (!s.on || s.away) return { tree: 'main', panel: false, park: 'other' };
  if (s.arrange === 'stacked' && keyboardUp) {
    return focused === 'other'
      ? { tree: 'other', panel: false, park: 'main', collapsed: true }
      : { tree: 'main', panel: false, park: 'other', collapsed: true };
  }
  switch (s.arrange) {
    case 'replace': return { tree: 'other', panel: false, park: 'main' };
    case 'stacked': return { tree: 'col', panel: false, park: null };
    case 'sideBySide': return { tree: 'row', panel: false, park: null };
    case 'panel': return regionActive
      ? { tree: 'main', panel: true, park: null }
      : { tree: 'main', panel: false, park: 'other' };
    default: return { tree: 'main', panel: false, park: 'other' };
  }
}

// Closing one of the two views by hand (worklist item 157: its head's "Close this view",
// ⌃⌥X): only while both are drawn (`place`, from otherPlacement: side by side, stacked, or
// the other one in the panel region). The remaining terminal is then the one on screen
// alone, so it always amounts to the other terminal going off; closing the MAIN one first
// trades their windows (`promote`), so the window the other terminal showed stays on screen,
// in the main terminal, and the main one's window goes with the parked other terminal.
// `which`: 'main' | 'other'. The otherTerminal command it amounts to, or null when that view
// cannot be closed now (one view drawn: nothing to close it into).
export const CLOSE_VIEW_INTENT = 'closeView';
export function closeViewCommand(place, which) {
  const both = isObj(place) && (place.tree === 'col' || place.tree === 'row' || (place.tree === 'main' && place.panel === true));
  if (!both || (which !== 'main' && which !== 'other')) return null;
  return which === 'main' ? { on: false, promote: true } : { on: false };
}

// Is the host's keyboard up, from the bottom inset it reports (a home indicator is far
// less than a keyboard)? Same threshold as keyboard-follow.js's.
export const KEYBOARD_INSET_MIN_PX = 120;
export function keyboardInsetUp(bottom) {
  return Number.isFinite(bottom) && bottom >= KEYBOARD_INSET_MIN_PX;
}

// The window the other terminal opens on: the one it showed last (`remembered`, from the
// store) while that window is alive and no other view shows it; otherwise `pick`, the
// most recently used window not on screen (SplitManager._pickWindowFor — mru-order.js
// pickSplitWindow); otherwise a new window. `live`: the server's window ids (empty: not
// known yet, then the remembered one is trusted); `occupied`: windows another view shows.
export function otherStartWindow({ remembered = null, live = null, occupied = null, pick = null } = {}) {
  const id = isObj(remembered) && typeof remembered.window === 'string' ? remembered.window : null;
  const alive = !live || !live.size || live.has(id);
  if (id && alive && !(occupied && occupied.has(id))) return { id, session: remembered.session || '' };
  if (pick && pick.id) return { id: pick.id, session: pick.session || '' };
  return null;
}

// What the store keeps of it: { window, session } (only those). The window is stored as
// its item ref ('tmux:@3', item 106: otherSectionPatch) and read back bare; a legacy
// bare '@3' reads the same. Anything that is not a tmux window is no window to open.
export function storedOther(section) {
  if (!isObj(section) || typeof section.window !== 'string') return null;
  const id = tmuxIdOf(section.window);
  if (!id || !WINDOW_RE.test(id)) return null;
  return { window: id, session: typeof section.session === 'string' ? section.session : '' };
}

// The patch that remembers window `id` (bare) in session `session`.
export function otherSectionPatch(id, session = '') {
  return { window: toRef(id) ?? id, session: session || '' };
}

// A pick of a window another view holds: when that view is parked (the other terminal off,
// or the main one under `replace`) it is not on screen, so the pick TRADES — the visible
// view shows the window and the parked one takes the window that was showing — instead of
// moving the focus to a view nobody can see. A holder on screen keeps the focus rule.
export function isSwapPick({ holder = false, parked = false } = {}) {
  return !!holder && !!parked;
}
