// The page's tools (components/toolbar.js, the "⋯ More tools" tray), as actions a
// host can draw as a native menu, in the tray's order. Each runs the same function
// as its tray button — the tray buttons themselves call settings.run — so a tap in
// the host's menu and a click in the page are one code path:
//
//   tools.shortcuts     the keyboard shortcuts list
//   tools.find          find in the scrollback: opens the page's find field
//   tools.split         split view; `options` row | col (| rowSpan | colSpan once the
//                       screen is split); without a value it opens the page's chooser
//   tools.expose        Exposé (opens it, or closes it when open)
//   tools.reader        the scrollback reader for the focused pane
//   tools.save          save & transfer: opens (or closes) the page's form
//   tools.history       the scrollback buffer form (history size, clear)
//   tools.addFocused    add the focused window to the preview, or take it out
//   tools.togglePreview hide or show the preview (only with a window in it)
//   tools.clearRecents  clear the recents strip; asks in the page first
//
// The forms (find, save, scrollback buffer, the split chooser) live in the tray, so
// an action that opens one opens the tray too, as the page's own ⌃⌥S always has.
// Copy mode and the sidebar toggle are native buttons already: not here.

const tbOf = (deps) => deps?.manager?.toolbar || null;
const mOf = (deps) => deps?.manager || null;

// Put the tray out (its forms hang in it); nothing when it is out already.
const openTray = (tb) => { if (tb && !tb.toolsOpen) tb._toggleTools(); };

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

const call = (fn) => (deps, ...a) => {
  try { return fn(deps, ...a) !== false; } catch { return false; }
};

export const toolsGroup = Object.freeze({
  id: 'tools',
  label: 'Tools',
  entries: () => [
    {
      id: 'tools.shortcuts', label: 'Keyboard shortcuts', kind: 'action', scope: 'device',
      run: call((deps) => {
        const s = mOf(deps)?.shortcuts;
        if (typeof s?.toggle !== 'function') return false;
        s.toggle();
      }),
    },
    {
      id: 'tools.find', label: 'Find in the scrollback', kind: 'action', scope: 'device',
      help: 'Opens the find field over the focused pane.',
      run: call((deps) => {
        const tb = tbOf(deps);
        if (typeof tb?.openFind !== 'function') return false;
        tb.openFind();
      }),
    },
    {
      id: 'tools.split', label: 'Split view', kind: 'action', scope: 'device',
      help: 'Split the focused view, or add a view across the whole screen.',
      options: splitOptions,
      run: call((deps, value) => {
        const m = mOf(deps);
        if (value === undefined) {
          // No choice made: the page's own chooser.
          const tb = tbOf(deps);
          if (!tb) return false;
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
      id: 'tools.expose', label: 'Exposé', kind: 'action', scope: 'device',
      help: 'Every window at once, live.',
      run: call((deps) => {
        const ex = mOf(deps)?.expose;
        if (typeof ex?.toggle !== 'function') return false;
        ex.toggle();
      }),
    },
    {
      id: 'tools.reader', label: 'Scrollback reader', kind: 'action', scope: 'device',
      help: "Read the focused pane's history in its place.",
      run: call((deps) => {
        const m = mOf(deps);
        if (typeof m?.openReader !== 'function') return false;
        m.openReader();
      }),
    },
    {
      id: 'tools.save', label: 'Save & transfer…', kind: 'action', scope: 'device',
      help: "Save the focused pane's buffer, or move files to and from the machine tmux runs on.",
      run: call((deps) => {
        const tb = tbOf(deps);
        if (typeof tb?._toggleSaveMenu !== 'function') return false;
        openTray(tb);
        tb._toggleSaveMenu();
      }),
    },
    {
      id: 'tools.history', label: 'Scrollback buffer…', kind: 'action', scope: 'device',
      help: "The focused window's history size, its default, and clearing it.",
      run: call((deps) => {
        const tb = tbOf(deps);
        if (typeof tb?._toggleHistoryMenu !== 'function') return false;
        openTray(tb);
        tb._toggleHistoryMenu();
      }),
    },
    {
      id: 'tools.addFocused', kind: 'action', scope: 'shared',
      label: (deps) => (tbOf(deps)?.previewHasFocused ? 'Remove focused window from preview' : 'Add focused window to preview'),
      run: call((deps) => {
        const m = mOf(deps);
        if (typeof m?.toggleFocusedInPreview !== 'function') return false;
        m.toggleFocusedInPreview();
      }),
    },
    {
      id: 'tools.togglePreview', kind: 'action', scope: 'shared',
      label: (deps) => (tbOf(deps)?.previewHidden ? 'Show the preview' : 'Hide the preview'),
      applies: (deps) => (tbOf(deps)?.previewCount ? { applies: true } : { applies: false, reason: 'No window in the preview' }),
      run: call((deps) => {
        const m = mOf(deps);
        if (typeof m?.togglePreviewHidden !== 'function') return false;
        m.togglePreviewHidden();
      }),
    },
    {
      id: 'tools.clearRecents', label: 'Clear the recents strip…', kind: 'action', scope: 'shared',
      help: 'Asks first. The windows keep running; only the strip forgets them.',
      applies: (deps) => (tbOf(deps)?.recentTotal ? { applies: true } : { applies: false, reason: 'The strip is empty' }),
      // `ctx.anchor`: the control that asked (the page's ✕ or menu item); the
      // question is anchored there, else at the strip's own ✕, else the toolbar.
      run: call((deps, _value, ctx) => {
        const tb = tbOf(deps);
        if (typeof tb?._askClearRecents !== 'function') return false;
        const anchor = ctx?.anchor || tb.renderRoot?.querySelector?.('.label-clear') || tb;
        tb._askClearRecents(anchor);
      }),
    },
  ],
});
