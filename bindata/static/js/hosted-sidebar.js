// The windows sidebar under a native host's `sidebar` profile field (host-bridge.js,
// feature sidebarMode). The iPhone app sends `sidebar: 'floating'` on the closed
// iPhone Duo, where its own button in the side bar brings the panel out over the
// terminal for a pick.
//
// 'floating': the panel ALWAYS floats and ALWAYS auto-hides, whatever the shared
// float|mount and pin|auto settings say — mounted, it would shrink the only terminal
// on a phone-width screen; pinned, a tap in the terminal or Enter on a window would
// leave it covering the terminal — and those two switches are not drawn (they would
// show a setting that does not apply). The settings themselves are left alone: the
// forcing is a reading of them, not a write, so when the field goes (or the host does)
// the saved ones apply again.
//
// 'saved' (the default): the saved settings apply and the switches are drawn, even
// when the host draws the sidebar's toggle (hostControls 'sidebar') — the open Duo in
// landscape has the native buttons and room for a mounted, pinned panel.
//
// Not in a native host's panel region (panel-host.js): there the sidebar fills its own
// rectangle beside the terminals and stays open like a pinned panel, which is right.
//
// The keystroke hint (Toggle panel: ⌃⌥W) goes with 'floating' and in the panel region.
//
// Dependency-free, so it is unit-tested under node (test/hosted-sidebar.test.mjs).

export const SIDEBAR_MODES = Object.freeze(['saved', 'floating']);

// Float and auto-hide are forced: the profile asks for 'floating', or for the
// full-screen panels (`panelFull`, full-panels.js: the list covers the whole screen and
// closes on a pick), and the sidebar is not in the panel region (`inRegion`: its
// `region` placement, set only while a usable panelRegion exists).
export function sidebarForced(profile, inRegion = false) {
  return (profile?.sidebar === 'floating' || profile?.panelFull === true) && !inRegion;
}

// The sidebar may peek by itself (a capture taken, a mark added: it slides out over the
// terminals for a moment, and a touch on it opens it for real): not where a host draws the
// sidebar's button (hostControls 'sidebar'). There the host's view description decides which
// panel shows (DESIGN-view-description.md in the iPhone app: no panel drawn outside it), and
// a peek over the phone's only terminal took the taps meant for a reader and the keyboard's
// input target with them (worklist item 164). The row the thing landed in is still lit.
export function peeksAlone(profile) {
  return !profile?.hostControls?.includes('sidebar');
}

// The ⌃⌥W hint is drawn: not with 'floating' or the full-screen panels, not in the
// panel region.
export function showsToggleHint(profile, inRegion = false) {
  return profile?.sidebar !== 'floating' && profile?.panelFull !== true && !inRegion;
}

// The float|mount and pin|auto switches are drawn: not while forced, and not in the
// panel region, where the sidebar fills its rectangle and stays open whatever they say
// (user, 2026-11-16: they did nothing there). session|all is drawn everywhere.
export function showsPlacementSwitches(profile, inRegion = false) {
  return !sidebarForced(profile, inRegion) && !inRegion;
}

// The float/pin values the sidebar uses: the saved ones, or float + auto-hide when
// forced. `saved` is the shared 'sidebar' section (state-store.js), read the way
// sidebar.js always has: float unless overlay is false, pinned only if pinned is true.
export function sidebarPlacement(saved, forced) {
  if (forced) return { overlay: true, pinned: false };
  return { overlay: saved?.overlay !== false, pinned: saved?.pinned === true };
}

// Why float|mount and pin|auto have no effect now, or null when they do. In the
// panel region the sidebar fills its own rectangle beside the terminals (it neither
// floats nor hides); under 'floating' both are forced. The settings registry reports
// the reason (settings/sidebar.js, applies: false) and the sidebar does not draw the
// two switches then (a switch that does nothing would show a setting that does not
// apply).
export const PLACEMENT_REASONS = Object.freeze({
  region: 'The sidebar fills the panel beside the terminals',
  overlay: 'Always floats on this screen',
  pinned: 'Always hides after a pick on this screen',
});
export function placementReason(which, profile, inRegion = false) {
  if (inRegion) return PLACEMENT_REASONS.region;
  if (sidebarForced(profile, inRegion)) return PLACEMENT_REASONS[which] || PLACEMENT_REASONS.overlay;
  return null;
}

// The open sidebar's box as a host reads it (feature sidebarFrame, state.sidebarFrame; the
// iPhone app, user 2026-12-20): `{ x, y, width, height, floating }` in CSS px, viewport
// coordinates (the web view's own), rounded outward to whole px, while the sidebar is on screen
// beside or over the terminals; null while it is closed, peeking, in the panel region or full
// screen (there it covers everything). `floating` says it floats over the terminals (the
// float|mount setting, or forced) rather than mounted beside them. The app keeps a service it
// shows beside a mounted sidebar, and leaves a floating one showing through the service.
export const sidebarFrame = (open, floating, rect) => {
  if (open !== true || !rect) return null;
  const { left, top, right, bottom } = rect;
  if (![left, top, right, bottom].every(Number.isFinite) || !(right > left) || !(bottom > top)) return null;
  const x = Math.floor(left), y = Math.floor(top);
  return { x, y, width: Math.ceil(right) - x, height: Math.ceil(bottom) - y, floating: floating === true };
};
