// The prose layer's wiring, shared by every terminal that draws Smart text: a live view
// (terminal-unit.js) and a capture (reader-view.js, item 306). One switch (prose-mode.js),
// one per-application "Always monospace" (applications.js), one point <-> cell translation
// (prose-layer.js xToCell / cellToX) for whatever a view places or reads on its text.
// test/prose-wiring.test.mjs.
import { ProseLayer } from './prose-layer.js';
import { proseMode } from './prose-mode.js';
import { isProseProgram } from './prose-classify.js';
import { monoOverride } from './applications.js';
import { pointToCell, proseColAt } from './selection-handles.js';

// A terminal's prose layer on the page's one switch. plan() and webgl(): ProseLayer's.
export function attachProse(terminal, { plan, webgl = () => false, mode = proseMode } = {}) {
  return new ProseLayer(terminal, { mode, plan, webgl });
}

// The buffer cell a client point names on `screen` (pointToCell). `drawn`: the point is a
// finger's, on the screen as drawn, so on a prose row the column is that of the character
// drawn there. A mouse event's point is already in cells (the layer moved it): never `drawn`.
export function drawnCell({ terminal, screen, prose, x, y, drawn = false, floor = false }) {
  if (!terminal || !screen) return null;
  return pointToCell({ x, y, box: screen.getBoundingClientRect(), cols: terminal.cols, rows: terminal.rows,
    viewportY: terminal.buffer?.active?.viewportY || 0, floor, colAt: drawn ? proseColAt(prose) : null });
}

// The reverse: the client x of boundary `col` of screen row `row`, where it is drawn (`side`
// as ProseLayer.cellToX), else on the cell grid. box: the screen's client rect.
export function drawnClientX({ prose, cols, row, col, side = 'start', box }) {
  const d = prose?.cellToX?.(row, col, side);
  return box.left + (Number.isFinite(d) ? d : (col / cols) * box.width);
}

// The plan of a picture of one pane: a capture (a frozen copy of its buffer), or a
// full-size preview of a window (the two-finger swipe's pages, a hover preview). One region;
// nothing is typed into it (no typing block), and it has no alternate screen, mouse or
// rectangle selection: only its application, when that is set to Always monospace.
// layer: the server's applications ({ applications }); app: the picture's application key;
// cursor: { x, y } for the swipe's page of the window on screen, whose typing block stays.
export function capturePlan({ cols = 0, rows = 0, layer = null, app = null, cursor = null } = {}) {
  const override = monoOverride(layer, { app });
  return {
    regions: [{ left: 0, top: 0, width: cols, height: rows,
      gate: override ? { mono: true, reason: `${override} is set to Always monospace` } : { mono: false, reason: '' } }],
    info: { snapshot: true, cursor, layout: true, app, command: null, panes: 1, prose: isProseProgram({ app }) },
  };
}
