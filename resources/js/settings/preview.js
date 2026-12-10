// The preview's settings (components/pip-overlay.js): the edge the bar docks to,
// whether the preview is hidden, the bar's thickness on its current axis, and the
// corner the next pinned window goes to. All in the shared store's `pip` section, so
// every browser on this tmux server sees the same (the thickness per tmuxtogo
// instance and axis: preview-slots.js barThickFor).
//
// The preview's own bar buttons (dock, hide) and its grip's release change them only
// through settings.set; the writers use the preview's existing setters (setEdge,
// setHidden, setBarThick), which also re-lay the bar out, and write the store
// directly only before the preview exists. The default corner had no control before
// (it was set as a side effect of a pin).
//
// Edge and size do not apply while the preview is the panel region's panel: it is
// drawn there as a grid, with no bar.
import { pinsForced, pinsOverlay, pinsByView, pinsFloat, PINS_FORCED_REASON } from '../hosted-pins.js';
import {
  EDGES, CORNERS, BAR_THICK_MIN, BAR_THICK_MAX_FRAC, barAxis, barThickFor, withBarThick,
} from '../preview-slots.js';

const section = (deps) => deps?.stateStore?.section?.('pip') || {};
const pipOf = (deps) => deps?.manager?.pip || null;
const instance = (win) => (win && win.tmuxtogo_instance) || '';

// Top / Bottom / Left / Right, the order the bar's "⋯" menu uses (item-actions.js
// BAR_EDGE_ORDER). The value is the stored `pip.previewEdge` the dock buttons write.
export const EDGE_OPTIONS = Object.freeze([
  { value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' },
  { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' },
]);
export const CORNER_OPTIONS = Object.freeze([
  { value: 'tl', label: 'Top left' }, { value: 'tr', label: 'Top right' },
  { value: 'bl', label: 'Bottom left' }, { value: 'br', label: 'Bottom right' },
]);

export const readEdge = (deps) => (EDGES.includes(section(deps).previewEdge) ? section(deps).previewEdge : 'bottom');
export const readCorner = (deps) => (CORNERS.includes(section(deps).corner) ? section(deps).corner : 'tr');
export const readHidden = (deps) => {
  const pip = pipOf(deps);
  return pip ? !!pip.hidden : section(deps).hidden === true;
};

export const PLACEMENT_OPTIONS = Object.freeze([{ value: 'float', label: 'Float' }, { value: 'mount', label: 'Mount' }]);
const profileOf = (deps) => deps?.manager?.pip?.hostProfile || deps?.manager?.sidebar?.hostProfile || null;
// float|mount of the docked bar (hosted-pins.js): the saved value, float when a host forces it, or
// what the app's view says (pinsByView).
export const readPlacement = (deps) => (pinsFloat(section(deps), profileOf(deps)) ? 'float' : 'mount');

const inRegion = (deps) => pipOf(deps)?.placement === 'region';
const regionApplies = (deps) => (inRegion(deps) ? { applies: false, reason: 'Shown as a grid in the panel' } : { applies: true });

export const previewGroup = Object.freeze({
  id: 'preview',
  label: 'Pinned',
  entries: (env = {}) => {
    const W = () => env.win ?? globalThis.window;
    // The bar's largest thickness: the grip's limit, a share of the window along its axis.
    const maxThick = (deps) => {
      const w = W();
      const vp = barAxis(readEdge(deps)) === 'tb' ? w?.innerHeight : w?.innerWidth;
      return vp > 0 ? Math.max(BAR_THICK_MIN, Math.floor(vp * BAR_THICK_MAX_FRAC)) : 2000;
    };
    const readThick = (deps) => barThickFor(section(deps), instance(W()), readEdge(deps));
    return [
      {
        id: 'preview.edge',
        label: 'Pinned bar position',
        help: 'The window edge the pinned bar docks to. Left and right take a side of the window: the bar size, at most 3/4 of its width.',
        kind: 'choice',
        scope: 'shared',
        options: EDGE_OPTIONS.map((o) => ({ ...o })),
        read: readEdge,
        write: (deps, v) => {
          const pip = pipOf(deps);
          if (typeof pip?.setEdge === 'function') { pip.setEdge(v); return readEdge(deps) === v; }
          if (readEdge(deps) === v) return true;
          return deps?.stateStore?.patchSection?.('pip', { previewEdge: v }) === true;
        },
        applies: regionApplies,
      },
      {
        id: 'preview.placement',
        label: 'Pinned bar placement',
        help: 'Float over the terminal (it keeps its size, so tmux windows do not resize when the bar comes and goes), or sit beside it (the terminal shrinks).',
        kind: 'choice',
        scope: 'shared',
        options: PLACEMENT_OPTIONS.map((o) => ({ ...o })),
        read: readPlacement,
        write: (deps, v) => {
          if (v !== 'float' && v !== 'mount') return false;
          const pip = pipOf(deps);
          // Under the app's view the bar is as the view says: a change is the app's to make (the
          // pip's setBarOverlay is gated into the dockPinnedBar intent, view-gate.js).
          const saved = pinsByView(profileOf(deps)) ? readPlacement(deps) : (pinsOverlay(section(deps), false) ? 'float' : 'mount');
          if (typeof pip?.setBarOverlay === 'function') { if (saved !== v) pip.setBarOverlay(v === 'float'); return true; }
          if (saved === v) return true;
          return deps?.stateStore?.patchSection?.('pip', { barOverlay: v === 'float' }) === true;
        },
        applies: (deps) => {
          if (inRegion(deps)) return { applies: false, reason: 'Shown as a grid in the panel' };
          if (pinsForced(profileOf(deps))) return { applies: false, reason: PINS_FORCED_REASON };
          return { applies: true };
        },
      },
      {
        id: 'preview.hidden',
        label: 'Hide pinned windows',
        help: 'Tuck the pinned windows away; they stay pinned.',
        kind: 'toggle',
        scope: 'shared',
        read: readHidden,
        write: (deps, v) => {
          const pip = pipOf(deps);
          if (typeof pip?.setHidden !== 'function') return false;
          pip.setHidden(v);
          return !!pip.hidden === v;
        },
      },
      {
        id: 'preview.barSize',
        label: 'Bar size',
        help: "The bar's height (top, bottom) or width (left, right).",
        kind: 'range',
        scope: 'shared',
        min: BAR_THICK_MIN,
        max: maxThick,
        step: 1,
        unit: 'px',
        read: readThick,
        write: (deps, v) => {
          const pip = pipOf(deps);
          if (typeof pip?.setBarThick === 'function') { pip.setBarThick(v); return readThick(deps) === v; }
          if (readThick(deps) === v) return true;
          const s = section(deps);
          return deps?.stateStore?.patchSection?.('pip', { barSize: withBarThick(s, instance(W()), readEdge(deps), v) }) === true;
        },
        applies: regionApplies,
      },
      {
        id: 'preview.corner',
        label: 'Next floating window goes to',
        help: 'The corner a window floated out of the bar goes to, when it is free.',
        kind: 'choice',
        scope: 'shared',
        options: CORNER_OPTIONS.map((o) => ({ ...o })),
        read: readCorner,
        write: (deps, v) => {
          if (readCorner(deps) === v) return true;
          return deps?.stateStore?.patchSection?.('pip', { corner: v }) === true;
        },
      },
    ];
  },
});
