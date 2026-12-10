// The PREVIEW glow — one definition of what "this is the window being previewed"
// looks like, shared by every surface that can show a window.
//
// A preview borrows a terminal region to show some other window, and nothing about a
// terminal says whether you are looking at it or have switched to it. So the region
// holding the preview wears the throbbing cyan frame (index.html, the same frame a
// split view wears when it already shows the window you are pointing at), and every
// OTHER control on screen that stands for that window — its recents tab, its sidebar
// row, its preview-bar tile — throbs the same colour at the same rate. The control the
// preview came FROM does not: you are pointing at it (or your keyboard cursor is on
// it), so it already says which one it is, and a glow under the pointer is just noise.
//
// Like alert-flash.js, two shapes for two kinds of surface:
//
//   .ttg-preview-glow       an outline for tabs and rows, drawn just INSIDE the
//                          control's edge: it never changes the control's size, and
//                          the recents strip (which clips to its own height) can't
//                          cut off its top and bottom.
//   .ttg-preview-glow-ring  an inset ring for the preview tiles, whose own overflow
//                          would clip an outline.
//
// Cyan is the focus frame's colour (index.html): the glow means "this window is in
// the view right now, for a look".
import { css } from 'lit';

// Which surfaces start a preview, passed to HoverPreview.enter as its `source`.
export const SOURCE = {
  RECENTS: 'recents',     // a recents tab in the toolbar strip
  SIDEBAR: 'sidebar',     // a windows-sidebar row (pointer or keyboard)
  TILE: 'tile',           // a preview-bar tile or a corner box
  SWITCHER: 'switcher',   // the ⌃⌥L switcher bar
  EXPOSE: 'expose',       // a finger on an Exposé tile (its scrub, expose-overlay.js)
};

// Should a control for window `id` (in `session`, '' when the surface doesn't split a
// window by session) glow? Only when it is the window being previewed and the preview
// came from some other surface.
export function glows({ id, session = '', previewId, previewSession = '', source, own }) {
  if (!id || id !== previewId || source === own) return false;
  return !session || !previewSession || session === previewSession;
}

// Put every glow on one beat. A CSS animation starts when its element picks up the
// class, so the region frame, a tab and a sidebar row that began glowing a few frames
// apart pulse out of step — and a row Lit re-creates restarts on its own. Pinning every
// one of them to the start of the document timeline puts them all at the same point of
// the same cycle, which is what makes them read as one window lit up in several places.
// `roots` is the document plus the shadow root of every component that can glow:
// document.getAnimations() covers pseudo-elements (the frame's ::before) but not
// what is inside a shadow tree, so each one is asked for its own.
const GLOW_ANIMATIONS = new Set(['holds-hovered-throb', 'ttg-preview-throb', 'ttg-preview-throb-ring']);
export function syncGlows(roots) {
  for (const root of roots) {
    for (const a of root?.getAnimations?.() || []) {
      if (GLOW_ANIMATIONS.has(a.animationName) && a.startTime !== 0) a.startTime = 0;
    }
  }
}

export const GLOW_CSS = css`
  .ttg-preview-glow {
    outline: 2px solid var(--ttg-c-4fd6ff, #4fd6ff);
    outline-offset: -2px;
    box-shadow: inset 0 0 10px rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.35);
    animation: ttg-preview-throb 0.9s ease-in-out infinite alternate;
  }
  .ttg-preview-glow-ring::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 4;
    border: 2px solid var(--ttg-c-4fd6ff, #4fd6ff);
    border-radius: inherit;
    box-shadow: inset 0 0 14px rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.35);
    pointer-events: none;
    animation: ttg-preview-throb-ring 0.9s ease-in-out infinite alternate;
  }
  /* The same curve as the region frame's holds-hovered-throb in index.html (full to
     0.15, 0.9s each way): the fades have to MATCH as well as be in phase, or the
     controls and the frame still read as separate blinks. */
  @keyframes ttg-preview-throb {
    from { outline-color: var(--ttg-c-4fd6ff, #4fd6ff); box-shadow: inset 0 0 10px rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.35); }
    to { outline-color: rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.15); box-shadow: inset 0 0 10px rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.05); }
  }
  @keyframes ttg-preview-throb-ring {
    from { opacity: 1; }
    to { opacity: 0.15; }
  }
  @media (prefers-reduced-motion: reduce) {
    .ttg-preview-glow { animation: none; outline-style: dashed; }
    .ttg-preview-glow-ring::after { animation: none; opacity: 0.7; border-style: dashed; }
  }
`;
