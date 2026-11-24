// Where the clip preview card goes under a finger (worklist 128).
//
// With a mouse, or a pane wide enough to sit beside the sidebar, the card keeps the whole
// pane (split-manager.js _showBuffer). On a phone the sidebar is laid over most of the
// pane, and a whole-pane card would sit on the very list being scrubbed. Then the card is a
// block in the half of the viewport the held row is NOT in — above the list's rows when the
// finger is low, below them when it is high — so the row under the finger and everything
// on its side stay visible, and the finger can still slide onto any row.
//
// Pure, so `node --test` loads it (test/clip-card-place.test.mjs).

// The card's share of the viewport height.
export const CARD_SHARE = 0.38;
// The pane needs at least this much room beside the sidebar for the card to stay in it.
export const MIN_BESIDE_PX = 220;

/** `sidebar` / `pane` are {left, right}, `row` the held row's rect, `vw`/`vh` the viewport.
 *  Returns null (keep the pane) or { at: 'top' | 'bottom', height }. */
export function clipCardPlace({ sidebar, pane, row, vw, vh }) {
  if (!(vw > 0 && vh > 0) || !sidebar || !pane || !row) return null;
  const overlap = Math.max(0, Math.min(sidebar.right, pane.right) - Math.max(sidebar.left, pane.left));
  if (overlap <= 0) return null;
  const beside = Math.max(0, pane.right - pane.left - overlap);
  if (beside >= MIN_BESIDE_PX) return null;
  const mid = (row.top + row.bottom) / 2;
  return { at: mid > vh / 2 ? 'top' : 'bottom', height: Math.round(vh * CARD_SHARE) };
}
