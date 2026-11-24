// THE TOOLS — one definition list for every surface that shows them.
//
//   • the toolbar's "⋯" tray (components/toolbar.js: `_trayItem(id)` draws each id of
//     SURFACES.tray, in that order — the tray has no list of its own), and
//   • a native host's tools menu (host bridge *Settings*, group `tools`: the registry
//     entries below, in the order of SURFACES.host — the iPhone app draws exactly these).
//
// A tool is defined ONCE, in TOOLS: its id, label, system symbol, what it runs, when it
// applies, whether what it shows is shown (`on`), the form it opens (`form`), and the
// host button that may stand in for it (`hostControl`). Each surface only ORDERS and
// FILTERS, through the declared tables below (SURFACES, TRAY_ONLY, EXCLUDED) — never a
// second hand-written list. test/tools-surfaces.test.mjs fails when a tool is on one
// surface and not the other without a named exclusion, when the tray draws an id that
// is not declared, or when the tray draws a button outside `_trayItem`. To add a tool:
// add it to TOOLS, put its id in SURFACES.tray and SURFACES.host (or name why not in
// EXCLUDED), and give it a `case` in toolbar.js `_trayItem`. README § Host bridge,
// *Settings*, "Tools", states the same rule.
//
// Each tool runs the same function from either surface (the tray's buttons call
// settings.run(id)), so a tap in the host's menu and a click in the page are one path.
//
// FORMS (`form`): find, the split chooser, Save Buffer, Transfer Files, the scrollback buffer and
// the clear question. In a page that draws its tray they hang from the tray as always
// (desktop: unchanged). Where a host lists the tools (`tools` in its hostSettings,
// toolbar.js `formsAlone`) the tray never opens: the form is shown ALONE, as its own
// surface (tool-form.js, laid out by menu-place.js), with a title and a × — and on a
// touch screen without a host the tray's dropdown forms open the same way. Running the
// tool again closes its form; `on` says whether it is shown.
//
// Pinning the focused window is not a tool (user, 2026-11-17: pin management lives on
// the windows sidebar's rows and the item menus, so a tray button was redundant — and
// with it the host's menu item). Its chord stays: ⌃⌥I (⌃⌥⇧I to a corner).
//
// Copy mode and the sidebar toggle are native host buttons and toolbar buttons of their
// own, not tools (hostControls `mode`, `sidebar`).

import { previewGroup, readEdge, readPlacement } from './preview.js';
import { pinsForced } from '../hosted-pins.js';
import { BAR_EDGE_ORDER } from '../item-actions.js';
import { BAR_THICK_DEFAULT } from '../preview-slots.js';
import { keyHints } from '../key-hints.js';

const tbOf = (deps) => deps?.manager?.toolbar || null;
const mOf = (deps) => deps?.manager || null;

// Put the tray out (its forms hang in it); nothing when it is out already.
const openTray = (tb) => { if (tb && !tb.toolsOpen) tb._toggleTools(); };
// A host lists the tools: forms are shown alone, the tray never opens (toolbar.js).
const alone = (tb) => !!tb?.formsAlone;
// Where a form is about to show: alone, every other form closes first (one surface at
// a time); with the tray, the tray goes out.
const makeRoom = (tb, form) => { if (alone(tb)) tb.closeToolForms?.(form); else openTray(tb); };

// Save Buffer and Transfer Files are the two halves of one form (toolbar `_saveBody`).
const saveForm = (form, mode) => call((deps) => {
  const tb = tbOf(deps);
  if (typeof tb?._toggleSaveMenu !== 'function') return false;
  if (!tb.saveOpen || tb.saveMode !== mode) makeRoom(tb, form);
  tb._toggleSaveMenu(mode);
});

export const SPLITS = Object.freeze([
  { value: 'row', label: 'Left | right', dir: 'row', span: false },
  { value: 'col', label: 'Top / bottom', dir: 'col', span: false },
  { value: 'rowSpan', label: 'Full height, on the right', dir: 'row', span: true },
  { value: 'colSpan', label: 'Full width, along the bottom', dir: 'col', span: true },
]);
// Across the whole screen only once it is split (the page's chooser shows the same).
export const splitOptions = (deps) => {
  const split = (mOf(deps)?.units?.length || 0) > 1;
  return SPLITS.filter((s) => split || !s.span).map(({ value, label }) => ({ value, label }));
};

// The pinned bar's choices (tools.pinnedBar): the four edges (the current one `on`),
// then a reset of its size while the size is not the default (the grip's double-click).
const EDGE_LABEL = { top: 'Move to top', bottom: 'Move to bottom', left: 'Move to left', right: 'Move to right' };
const pipOf = (deps) => deps?.manager?.pip || null;
const resetSize = (pip) => (typeof pip?._thickLimit === 'function' ? pip._thickLimit(BAR_THICK_DEFAULT) : BAR_THICK_DEFAULT);
export function pinnedBarOptions(deps) {
  const pip = pipOf(deps);
  const edge = readEdge(deps);
  const out = BAR_EDGE_ORDER.map((e) => ({ value: e, label: EDGE_LABEL[e], on: e === edge }));
  if (!pinsForced(pip?.hostProfile)) {
    const fl = readPlacement(deps) === 'float';
    out.push({ value: fl ? 'mount' : 'float', label: fl ? 'Mount beside the terminal' : 'Float over the terminal' });
  }
  if (pip && Number.isFinite(pip._thick) && pip._thick !== resetSize(pip)) out.push({ value: 'reset', label: 'Reset bar size' });
  return out;
}
// The preview group's own writers, so the tool and the setting are one path.
const previewWrite = (deps, id, v) => {
  const def = previewGroup.entries().find((x) => x.id === id);
  return !!def && def.write(deps, v) === true;
};

const call = (fn) => (deps, ...a) => {
  try { return fn(deps, ...a) !== false; } catch { return false; }
};

export const TOOLS = Object.freeze([
    {
      id: 'tools.shortcuts', label: 'Keyboard shortcuts', kind: 'action', scope: 'device', symbol: 'keyboard',
      // Only where shortcuts work: not on a touch screen in the iPhone app with no hardware
      // keyboard attached (user, 2026-11-19; the same rule as the other key hints).
      present: () => keyHints(),
      run: call((deps) => {
        const s = mOf(deps)?.shortcuts;
        if (typeof s?.toggle !== 'function') return false;
        s.toggle();
      }),
    },
    {
      id: 'tools.find', label: 'Find in the scrollback', kind: 'action', scope: 'device', symbol: 'magnifyingglass',
      form: 'find',
      // HANDLED BY THE HOST when it has `hostFind` (the iPhone app's own find field,
      // profile `hostFind: true`): splitManager.requestFind() asks the host (it posts
      // { type: 'find' }) and the page opens nothing — not the field, not the tray. Only
      // when that answers false does the page open its own field.
      hostHandles: 'hostFind',
      // A host that draws its own search-content button leaves this out of its tools
      // menu while that button is on screen (the iPhone app's bottom-left search,
      // 2026-11-18). 'find' is not a profile hostControls value, so the tray keeps it.
      hostControl: 'find',
      hostRun: (deps) => mOf(deps)?.requestFind?.() === true,
      help: 'Opens the find field over the focused pane.',
      on: (deps) => !!tbOf(deps)?.findVisible,
      run: call((deps) => {
        const tb = tbOf(deps);
        if (typeof tb?.openFind !== 'function') return false;
        // Alone (a host's list), choosing it again closes it, as every form does.
        if (alone(tb) && tb.findOpen) { if (mOf(deps)?.closeFind) mOf(deps).closeFind(); else tb.closeFind(); return true; }
        tb.openFind();
      }),
    },
    {
      id: 'tools.split', label: 'Split view', kind: 'action', scope: 'device', symbol: 'rectangle.split.2x1',
      form: 'split',
      help: 'Split the focused view, or add a view across the whole screen.',
      options: splitOptions,
      // Not there while the page is capped at two views (a host's profile views 'two', the
      // phone): the second view is the host's other terminal, never made by hand.
      present: (deps) => !mOf(deps)?.viewsCapped,
      run: call((deps, value) => {
        const m = mOf(deps);
        if (value === undefined) {
          // No choice made: the page's own chooser.
          const tb = tbOf(deps);
          if (!tb) return false;
          if (alone(tb)) {
            const was = tb.splitMenuOpen;
            tb.closeToolForms?.('split');
            tb.splitMenuOpen = !was;
            return true;
          }
          openTray(tb);
          tb.splitMenuOpen = true;
          return true;
        }
        const s = SPLITS.find((x) => x.value === value);
        if (!s || typeof m?.splitAdd !== 'function') return false;
        if (tbOf(deps)) tbOf(deps).splitMenuOpen = false;
        m.splitAdd(s.dir, { span: s.span });
      }),
    },
    {
      id: 'tools.expose', label: 'Exposé', kind: 'action', scope: 'device', symbol: 'square.grid.2x2',
      hostControl: 'expose',
      on: (deps) => !!(mOf(deps)?.expose?.open && mOf(deps).expose.mode !== 'queue'),
      help: 'Every window at once, live.',
      run: call((deps) => {
        const ex = mOf(deps)?.expose;
        if (typeof ex?.toggle !== 'function') return false;
        ex.toggle();
      }),
    },
    {
      id: 'tools.workQueue', label: 'Work Queue', kind: 'action', scope: 'device', symbol: 'list.bullet.rectangle',
      hostControl: 'workQueue',
      on: (deps) => !!(mOf(deps)?.expose?.open && mOf(deps).expose.mode === 'queue'),
      help: 'Every window grouped by what it is doing: needs you, stopped, busy but green, busy.',
      run: call((deps) => {
        const ex = mOf(deps)?.expose;
        if (typeof ex?.toggleQueue !== 'function') return false;
        ex.toggleQueue();
      }),
    },
    {
      id: 'tools.reader', label: 'Scrollback reader', kind: 'action', scope: 'device', symbol: 'text.alignleft',
      help: "Read the focused pane's history in its place.",
      run: call((deps) => {
        const m = mOf(deps);
        if (typeof m?.openReader !== 'function') return false;
        m.openReader();
      }),
    },
    {
      id: 'tools.saveBuffer', label: 'Save Buffer…', kind: 'action', scope: 'device', symbol: 'square.and.arrow.down',
      form: 'save',
      on: (deps) => !!(tbOf(deps)?.saveOpen && tbOf(deps)?.saveMode === 'buffer' && (tbOf(deps)?.toolsOpen || alone(tbOf(deps)))),
      help: "Save the focused pane's scrollback or screen: download it, copy it, or write it to a file on the machine tmux runs on.",
      run: saveForm('save', 'buffer'),
    },
    {
      id: 'tools.transfer', label: 'Transfer Files…', kind: 'action', scope: 'device', symbol: 'arrow.left.arrow.right',
      form: 'transfer',
      on: (deps) => !!(tbOf(deps)?.saveOpen && tbOf(deps)?.saveMode === 'transfer' && (tbOf(deps)?.toolsOpen || alone(tbOf(deps)))),
      help: "Copy files and folders between this machine and the machine tmux runs on.",
      run: saveForm('transfer', 'transfer'),
    },
    {
      id: 'tools.history', label: 'Scrollback buffer…', kind: 'action', scope: 'device', symbol: 'clock.arrow.circlepath',
      form: 'history',
      on: (deps) => !!(tbOf(deps)?.historyOpen && (tbOf(deps)?.toolsOpen || alone(tbOf(deps)))),
      help: "The focused window's history size, its default, and clearing it.",
      run: call((deps) => {
        const tb = tbOf(deps);
        if (typeof tb?._toggleHistoryMenu !== 'function') return false;
        if (!tb.historyOpen) makeRoom(tb, 'history');
        tb._toggleHistoryMenu();
      }),
    },
    {
      id: 'tools.togglePreview', kind: 'action', scope: 'shared',
      hostControl: 'pinned',
      symbol: (deps) => (tbOf(deps)?.previewHidden ? 'eye' : 'eye.slash'),
      label: (deps) => (tbOf(deps)?.previewHidden ? 'Show pinned windows' : 'Hide pinned windows'),
      applies: (deps) => (tbOf(deps)?.previewCount ? { applies: true } : { applies: false, reason: 'No pinned windows' }),
      run: call((deps) => {
        const m = mOf(deps);
        if (typeof m?.togglePreviewHidden !== 'function') return false;
        m.togglePreviewHidden();
      }),
    },
    {
      // Where the DOCKED pinned bar sits. PRESENT only while that bar is on screen beside
      // the terminal (pip.barDocked): not in the full-screen grid, not in a panel region,
      // not with only corner boxes, hidden or nothing pinned — out of the host's list
      // then (registry present()), and not drawn in the tray. On both surfaces; in the
      // tray only on a touch screen, where the bar draws no dock buttons (a mouse keeps
      // the bar's own ↑↓←→ buttons, which do the same) — a runtime filter by input, like
      // hostControl's, not an exclusion. The same writes as the setting preview.edge and
      // the bar size's reset (settings/preview.js).
      id: 'tools.pinnedBar', label: 'Pinned bar position', kind: 'action', scope: 'shared',
      symbol: (deps) => ({ top: 'rectangle.topthird.inset.filled', bottom: 'rectangle.bottomthird.inset.filled',
        left: 'rectangle.leftthird.inset.filled', right: 'rectangle.rightthird.inset.filled' })[readEdge(deps)],
      help: 'Where the pinned bar docks beside the terminal.',
      present: (deps) => pipOf(deps)?.barDocked === true,
      options: pinnedBarOptions,
      run: call((deps, value) => {
        if (value === 'reset') {
          const pip = pipOf(deps);
          if (!pip) return false;
          return previewWrite(deps, 'preview.barSize', resetSize(pip));
        }
        if (value === 'float' || value === 'mount') return previewWrite(deps, 'preview.placement', value);
        if (!BAR_EDGE_ORDER.includes(value)) return false;
        return previewWrite(deps, 'preview.edge', value);
      }),
    },
    {
      id: 'tools.clearRecents', label: 'Clear the recents strip…', kind: 'action', scope: 'shared', symbol: 'xmark.circle',
      form: 'clear',
      help: 'Asks first. The windows keep running; only the strip forgets them.',
      applies: (deps) => (tbOf(deps)?.recentTotal ? { applies: true } : { applies: false, reason: 'The strip is empty' }),
      // `ctx.anchor`: the control that asked (the page's ✕ or menu item); the
      // question is anchored there, else at the strip's own ✕, else the toolbar.
      // Asked from a host's list (no page control asked, the tray never out) the
      // question is a form of its own, like the others (toolbar.js).
      run: call((deps, _value, ctx) => {
        const tb = tbOf(deps);
        if (typeof tb?._askClearRecents !== 'function') return false;
        if (!ctx?.anchor && alone(tb) && typeof tb.askClearRecentsAlone === 'function') {
          tb.closeToolForms?.('clear');
          tb.askClearRecentsAlone();
          return true;
        }
        const anchor = ctx?.anchor || tb.renderRoot?.querySelector?.('.label-clear') || tb;
        tb._askClearRecents(anchor);
      }),
    },
].map((t) => Object.freeze({ kind: 'action', ...t })));

const byId = new Map(TOOLS.map((t) => [t.id, t]));
/** The tool definition for an id, or undefined. */
export const toolDef = (id) => byId.get(id);

// ---- the surfaces: order and filter, declared -------------------------------------

// Tray items that are not tools: each draws something else, and says where a host
// finds it instead. `holds`: tools drawn INSIDE the item rather than as their own
// button (the clear ✕ sits beside the strip's options).
export const TRAY_ONLY = Object.freeze({
  'tray.recent': Object.freeze({
    holds: ['tools.clearRecents'],
    why: "The strip's options (group `toolbar`: tabs kept, labels) — a host draws them in its settings.",
  }),
  'tray.findMarks': Object.freeze({
    holds: [],
    why: 'A status chip: the highlighted finds while the find field is closed; a tap opens find (tools.find).',
  }),
  'tray.mouse': Object.freeze({
    holds: [],
    why: 'Mouse capture & text (group `terminal`) — a host draws them in its settings.',
  }),
});

// Each surface's ids, in its own order.
export const SURFACES = Object.freeze({
  // The toolbar's "⋯" tray, left to right (components/toolbar.js `_trayItem`).
  tray: Object.freeze([
    'tools.shortcuts', 'tray.recent', 'tools.find', 'tray.findMarks', 'tools.split', 'tools.expose', 'tools.workQueue',
    'tools.reader', 'tools.saveBuffer', 'tools.transfer', 'tools.history', 'tray.mouse', 'tools.togglePreview', 'tools.pinnedBar',
  ]),
  // A native host's tools menu: the registry's `tools` group, top to bottom.
  host: Object.freeze([
    'tools.shortcuts', 'tools.find', 'tools.split', 'tools.expose', 'tools.workQueue', 'tools.reader',
    'tools.saveBuffer', 'tools.transfer', 'tools.history', 'tools.togglePreview', 'tools.pinnedBar', 'tools.clearRecents',
  ]),
});

// Tools a surface leaves out ON PURPOSE, each with its reason. Empty today: every tool
// is on both. (Runtime filters are not exclusions: a tool with `hostControl` is left
// out of either surface while the host draws that button itself — the tray hides it
// under the profile's hostControls, the app while its own buttons are on screen — and
// a tool with `applies: false` is drawn disabled, or not at all in the tray.)
export const EXCLUDED = Object.freeze({
  tray: Object.freeze({}),
  host: Object.freeze({}),
});

/** The tool ids a surface shows (the tray's held tools included), in its order. */
export function surfaceTools(name) {
  const out = [];
  for (const id of SURFACES[name] || []) {
    if (byId.has(id)) out.push(id);
    for (const h of TRAY_ONLY[id]?.holds || []) out.push(h);
  }
  return out;
}

// The registry group a host reads: the tools in SURFACES.host order.
export const toolsGroup = Object.freeze({
  id: 'tools',
  label: 'Tools',
  entries: () => SURFACES.host.map((id) => byId.get(id)),
});
