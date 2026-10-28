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
//   .wt-preview-glow       an outline for tabs and rows, drawn just INSIDE the
//                          control's edge: it never changes the control's size, and
//                          the recents strip (which clips to its own height) can't
//                          cut off its top and bottom.
//   .wt-preview-glow-ring  an inset ring for the preview tiles, whose own overflow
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
};

// Should a control for window `id` (in `session`, '' when the surface doesn't split a
// window by session) glow? Only when it is the window being previewed and the preview
// came from some other surface.
export function glows({ id, session = '', previewId, previewSession = '', source, own }) {
  if (!id || id !== previewId || source === own) return false;
  return !session || !previewSession || session === previewSession;
}

export const GLOW_CSS = css`
  .wt-preview-glow {
    outline: 2px solid #4fd6ff;
    outline-offset: -2px;
    box-shadow: inset 0 0 10px rgba(79, 214, 255, 0.35);
    animation: wt-preview-throb 0.9s ease-in-out infinite alternate;
  }
  .wt-preview-glow-ring::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 4;
    border: 2px solid #4fd6ff;
    border-radius: inherit;
    box-shadow: inset 0 0 14px rgba(79, 214, 255, 0.35);
    pointer-events: none;
    animation: wt-preview-throb-ring 0.9s ease-in-out infinite alternate;
  }
  @keyframes wt-preview-throb {
    from { outline-color: #4fd6ff; }
    to { outline-color: rgba(79, 214, 255, 0.2); }
  }
  @keyframes wt-preview-throb-ring {
    from { opacity: 1; }
    to { opacity: 0.2; }
  }
  @media (prefers-reduced-motion: reduce) {
    .wt-preview-glow { animation: none; outline-style: dashed; }
    .wt-preview-glow-ring::after { animation: none; opacity: 0.7; border-style: dashed; }
  }
`;
