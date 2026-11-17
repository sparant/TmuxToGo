// Full-screen panels (host bridge profile field `panelFull`, feature `panelFull`).
//
// On a phone-sized screen (the iPhone app sends the field for its closed layout: the
// closed iPhone Duo, or any ordinary narrow iPhone window) the windows list and the
// pinned windows must not compete with the terminal for room. With the field, outside
// a panel region:
//
//   • the windows sidebar, when open, covers the whole box inside the host's insets —
//     the toolbar row too — opaque, with a close button on the right of its head. The
//     terminal under it keeps its exact size (the sidebar is out of the flow, as when
//     it floats; no re-fit, no tmux resize): it is covered, not squeezed. It is a
//     picker there: a tap on a window selects it and closes the list; the rows' other
//     actions (the touch "⋯" menu: pin, rename, kill) leave it open. Wide enough
//     (the closed Duo in landscape) its rows go two to a line, row-wise, as in the
//     panel region (components/sidebar.js); one column in portrait. Float and
//     auto-hide are forced, whatever the saved float|mount and pin|auto say
//     (hosted-sidebar.js sidebarForced).
//   • the pinned windows are not the docked bar nor the corner boxes (the bar reserves
//     its room from the terminal): they are drawn only while OPENED, as a grid of live
//     tiles that fills the same box, with a close button on the right of its head. A
//     tap on a tile selects that window and closes the grid. Opened and closed by
//     setPreviewShown / ⌃⌥H; while closed nothing of them is drawn and nothing is
//     reserved. The opening is this tab's alone: the shared hidden flag (the bar's
//     hide/show, other browsers) is neither read nor written by it, and `previewHidden`
//     in the bridge's state says "not open" (the host's button reads it as off).
//   • while either is open the host's keys are the overlay's, not the covered
//     terminal's (fullKeyTarget): the windows list takes the arrows, Enter, Escape and
//     type-ahead as from a keyboard; the pinned grid closes on Escape and ignores the
//     rest. ⌃⌥ chords still reach the page's chord handler. Escape from a real
//     keyboard closes either too.
//   • a panel region coming, or the field going, closes them (opening a foldable lands
//     in its split's own panel; a rotation within the narrow layout keeps them open,
//     re-laid out).
//
// Without the field (desktops, unhosted pages, a host from before it) nothing here
// applies: the sidebar floats or mounts as saved and the pinned windows are the bar
// and corners, exactly as before.
//
// Dependency-free, so it is unit-tested under node (test/full-panels.test.mjs).

export const FULL_FEATURE = 'panelFull';

// The full-screen panels apply: the profile asks, and the panel is not in a panel
// region (in one it fills the region as before).
export function panelFull(profile, inRegion = false) {
  return profile?.panelFull === true && !inRegion;
}

// Where a host key goes while a full-screen panel is open: 'sidebar' (the windows list
// takes it as a keyboard key), 'pinned' (the grid: Escape closes, the rest is
// swallowed), or null (no full panel open, or a ⌃⌥ chord, which the page's own chord
// handler takes as always). `init` is host-input.js keyEventInit's shape.
export function fullKeyTarget({ sidebarOpen = false, pinnedOpen = false } = {}, init = null) {
  if (!init || typeof init.key !== 'string') return null;
  if (init.ctrlKey && init.altKey) return null;
  if (sidebarOpen) return 'sidebar';
  if (pinnedOpen) return 'pinned';
  return null;
}

// What the pinned grid does with a key: 'close' for Escape, else 'ignore'.
export function pinnedKeyAction(init) {
  return init?.key === 'Escape' ? 'close' : 'ignore';
}

// The full-screen panels close: the field is going, or a panel region is coming
// (`next` is the profile about to be applied; a region in it takes the panels).
export function fullPanelsEnd(wasFull, next) {
  if (!wasFull) return false;
  return !(next?.panelFull === true && !next?.panelRegion);
}

// Typed text, as the windows list's type-ahead keys: one key per character that a
// keyboard could type (control characters dropped), at most `max`.
export function textKeys(text, max = 64) {
  if (typeof text !== 'string') return [];
  const out = [];
  for (const ch of text) {
    if (out.length >= max) break;
    if (ch.length !== 1) continue;
    const cp = ch.charCodeAt(0);
    if (cp < 0x20 || cp === 0x7f) continue;
    out.push(ch);
  }
  return out;
}
