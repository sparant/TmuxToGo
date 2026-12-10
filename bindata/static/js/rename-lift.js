// Keep a row being renamed above the keyboard (tmuxtogo-ios item 152).
//
// A double tap on a window (or session) in the windows sidebar starts its rename, and focusing
// the name field raises the keyboard. The sidebar is not always shortened by the keyboard (a
// panel drawn over the terminal keeps its size), so scrolling the field "into view" in its own
// box can leave it under the keyboard. Before the field takes focus, the sidebar's list is
// scrolled so the row's bottom sits above the keyboard's top, and again after each layout
// while the rename lasts.
//
// Where the keyboard's top is, in the page's coordinates:
//   - the host's profile `insets.bottom` (what the page keeps clear of at the bottom now; while
//     the keyboard is up it includes the keyboard), and
//   - the host's profile `fieldKeyboard` (the bottom inset the page WILL have once a field of
//     the page has the keyboard: the app's last measured keyboard in this pose), so the scroll
//     happens before the keyboard comes up, not after;
//   - the visual viewport's bottom, where the browser shrinks it for the keyboard.
// The highest of those is the line the row must stay above.
//
// Pure (no DOM): `node --test` loads it (test/rename-lift.test.mjs).

/** The gap kept between the row and the keyboard's top, px. */
export const RENAME_LIFT_MARGIN = 8;

const pos = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * The keyboard's top (the line the row stays above), in viewport px; null when nothing at the
 * bottom is to be kept clear of.
 * @param {{ viewportHeight: number, profile?: object|null, visualBottom?: number|null }} o
 */
export function keyboardTop({ viewportHeight, profile = null, visualBottom = null } = {}) {
  const kb = Math.max(pos(profile?.insets?.bottom), pos(profile?.fieldKeyboard));
  let top = kb > 0 && pos(viewportHeight) > 0 ? viewportHeight - kb : null;
  const vb = typeof visualBottom === 'number' && Number.isFinite(visualBottom) ? visualBottom : null;
  if (vb !== null && pos(viewportHeight) > 0 && vb < viewportHeight - 0.5) top = top === null ? vb : Math.min(top, vb);
  return top;
}

/**
 * How far to scroll the row's scroll box so the row's bottom is `margin` above `kbTop`, and how
 * much room to add at the box's end so it can scroll that far (a row near the end of the list).
 * The row's top is never scrolled above the box's top (a box too short for both keeps the
 * row's top in view). → { scroll, pad }, both >= 0.
 * @param {{ row: {top:number,bottom:number}, box: {top:number,scrollTop:number,scrollHeight:number,clientHeight:number},
 *           kbTop: number|null, margin?: number }} o
 */
export function renameLift({ row, box, kbTop, margin = RENAME_LIFT_MARGIN }) {
  const none = { scroll: 0, pad: 0 };
  if (kbTop === null || kbTop === undefined || !row || !box) return none;
  let want = row.bottom + margin - kbTop;
  if (!(want > 0)) return none;
  want = Math.min(want, row.top - box.top);
  if (!(want > 0)) return none;
  want = Math.ceil(want);
  const room = Math.max(0, box.scrollHeight - box.clientHeight - box.scrollTop);
  return { scroll: want, pad: Math.max(0, want - Math.floor(room)) };
}
