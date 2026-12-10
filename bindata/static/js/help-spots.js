// What the help overlay explains — every piece of tmuxtogo's UI, in sections.
//
// THE COVERAGE RULE: every control in the app is either a top-level callout here or
// a DETAIL of a section, and a section opens into its details as the pointer comes
// near it. Nothing is left for the user to stumble on; moving the mouse toward any
// part of the screen is enough to find out what it does and what its keys are.
//
// A spot is { id, title, text, keys, find, … }:
//   find(m)   → the element(s) it is about (null/[] when not on screen); m is the
//               SplitManager. Several elements are unioned into one outline.
//   alt(m)    → where to point when find() has no box — controls that only appear
//               on hover (a tab's ×) are explained at the thing you hover.
//   keys      → [{ chips: [...], d }] rows: keycaps then what they do.
//   details   → child spots, shown while the pointer is near the section.
//   each      → one spot PER matching element (floating preview boxes, regions).
//   brief     → the one-liner shown when the note has to shrink (no room, or
//               another section is open); default "point here".
//   inside    → the note sits INSIDE the target (the terminal is too big to
//               point at from outside); such a target is neither undimmed nor
//               treated as an obstacle.
//
// Texts are short on purpose — the tooltips and the ⌃⌥/ list carry the long form.
import { MOD_CHIPS, IS_MAC, chord } from './os.js';
import { optionComposes } from './option-alt.js';

const C = (key, d) => ({ chips: [...MOD_CHIPS, ...[].concat(key)], d });
const R = (chips, d) => ({ chips: [].concat(chips), d });
const CMD = IS_MAC ? '⌘' : '⌃';

const root = (el) => el?.renderRoot || el?.shadowRoot || null;
const q = (el, sel) => root(el)?.querySelector(sel) || null;
const qa = (el, sel) => [...(root(el)?.querySelectorAll(sel) || [])];
const tb = (sel) => (m) => q(m.toolbar, sel);
const sb = (sel) => (m) => q(m.sidebar, sel);
const ex = (sel) => (m) => q(m.expose, sel);
const shown = (el) => el && !el.classList.contains('collapsed');

const STOPLIGHT = 'green = working · green ring = working in the background · amber = it needs your answer · red = out of work · hollow = no status. Set by the window (tmux @ttg_working).';

// ---- toolbar ----------------------------------------------------------------

const TOOLBAR = [
  {
    id: 'status',
    title: 'Connection',
    text: 'The gear turns while output arrives; its colour is the link’s health (live / slow / lost).',
    find: (m) => [tb('.spin-wrap')(m), tb('.build')(m), tb('.ro-badge')(m), tb('.notice')(m)],
    details: [
      { id: 'status.spin', title: 'Link gear', text: 'Click: connection details and tmux settings (mouse, clipboard, rename hook).', keys: [R('click', 'menu')], find: tb('.spin') },
      { id: 'status.build', title: 'Build chip', text: 'Which TmuxToGo build this is. Click copies it.', keys: [C('B', 'show / hide')], find: tb('.build'), alt: tb('.spin') },
      { id: 'status.ro', title: 'Read-only', text: 'This server was started without -w: watching works, changing tmux does not.', find: tb('.ro-badge') },
      { id: 'status.notice', title: 'Notice', text: 'Why the last action did nothing. Fades by itself.', find: tb('.notice') },
    ],
  },
  {
    id: 'shortcuts',
    title: 'Every shortcut',
    text: 'The full keyboard list.',
    keys: [C('K', 'open / close'), R('Esc', 'close'), C('?', 'this help, no holding')],
    find: tb('.tbtn[aria-label="Keyboard shortcuts"]'),
  },
  {
    id: 'recents',
    title: 'Recent windows',
    text: 'One tab per window you visited lately, across sessions. Point here for each part of a tab.',
    keys: [C('P', 'tab left'), C('N', 'tab right'), C('L', 'walk history: keep holding, tap L again'), C('D', 'drop the current tab')],
    find: (m) => [tb('.label-wrap')(m), tb('.tabs')(m), tb('.oflow')(m)],
    details: [
      { id: 'recents.menu', title: 'Recent ▾', text: 'How many tabs to keep, label style (session, trimmed names), clear the strip.', keys: [R('click', 'options')], find: tb('.label') },
      { id: 'recents.clear', title: 'Clear strip', text: 'Forgets every remembered window (the windows stay open).', find: tb('.label-clear') },
      { id: 'recents.tab', title: 'A tab', text: 'Index and name. Hover previews it in the focused view; click switches it there (from another view, the two trade).', keys: [R('click', 'switch'), R('hover', 'preview'), R('⏎', 'take the preview'), R('Esc', 'put it back'), R('drag', 'reorder · drop on a view')], find: tb('.rtab .tab') },
      { id: 'recents.light', title: 'Stoplight', text: STOPLIGHT + ' A tab flashes when its window drops out of green while you are elsewhere.', find: tb('.rtab .work') },
      { id: 'recents.age', title: 'Time in state', text: 'How long the window has been working / waiting.', keys: [R('click', 'other reading')], find: tb('.rtab .work-age') },
      { id: 'recents.close', title: '× (on hover)', text: 'Removes the tab from the strip. The window keeps running.', keys: [C('D', 'same, current tab')], find: tb('.rtab .tab .close'), alt: (m) => qa(m.toolbar, '.rtab .tab').at(-1) || null },
      { id: 'recents.oflow', title: 'Needs attention', text: 'Windows that flashed but have no tab here. Click previews the newest in the sidebar.', keys: [R('click', 'reveal')], find: tb('.oflow') },
    ],
  },
  {
    id: 'tools',
    title: 'Tools',
    text: 'Copy mode, pinned windows, sidebar — and ⋯ for the rest: find, split, Exposé, Capture and View, save buffer, transfer files, mouse. Point here for each button.',
    find: tb('.sidebar-toggle'),
    details: [
      { id: 'tools.fold', title: '⋯ More tools', text: 'Shows or folds away the shortcuts list, Recent ▾, find, split, Exposé, Capture and View, save buffer, transfer files, mouse, pin / unpin and pinned show / hide. Folded, the recents strip has their room.', keys: [C('S', 'find'), C('V', 'split chooser')], find: tb('.tbtn.fold') },
      { id: 'tools.split', title: 'Split view', text: 'Split the focused view; ▾ picks the direction.', keys: [C('V', 'choose'), C('%', 'left | right'), C('"', 'top / bottom'), C('X', 'close focused')], find: tb('.split-wrap .tbtn') },
      { id: 'tools.reader', title: 'Capture and View', text: 'A capture of the focused pane’s whole history, read-only, in its place.', keys: [C('R', 'open')], find: tb('.tbtn[aria-label^="Capture and View"]') },
      { id: 'tools.expose', title: 'Exposé', text: 'Every window of every session as live tiles; type to filter.', keys: [C('F', 'open / close')].concat(IS_MAC ? [R('spread', 'trackpad: open')] : []), find: tb('.tbtn[aria-label^="Exposé"]') },
      { id: 'tools.saveBuffer', title: 'Save Buffer', text: 'Download the pane’s scrollback or screen, copy it, or write it to a file on the machine tmux runs on.', find: tb('.tbtn[aria-label^="Save pane"]') },
      { id: 'tools.transfer', title: 'Transfer Files', text: 'Copy files and folders between this machine and the machine tmux runs on.', find: tb('.tbtn[aria-label^="Transfer files"]') },
      { id: 'tools.mouse', title: 'Mouse capture', text: `Who gets a click+drag (the program, or a selection) and the scroll wheel; the text; ${optionComposes(globalThis.navigator?.platform) ? 'whether the left Option sends Alt; ' : ''}and the scrollback settings.`, find: tb('.mouse-wrap .tbtn') },
      { id: 'tools.find', title: 'Find on screen', text: 'One of the ⋯ tools. On a live window it searches what is on screen; in a capture (Find in capture) it searches all of it, and Capture takes the whole history into one; ↑ ↓ step through matches, ▾ lists them all. ✎ keeps a find highlighted in its own colour, several at once.', keys: [C('S', 'open / close')], find: tb('.find') },
      { id: 'tools.copy', title: 'Copy', text: 'NORMAL / COPY mode of the focused pane; click flips it. The count is how many copy buffers the clipboard holds.', keys: [C('[', 'flip mode'), C(['⇧', '='], 'clipboard'), C(']', 'paste buffer')], find: tb('.mode') },
      { id: 'tools.pip', title: 'Pinned', text: 'Pin the focused window to keep an eye on it: in the pinned bar, or floating in a corner.', keys: [C('I', 'pin / unpin'), C(['⇧', 'I'], 'float in a corner')], find: tb('.pip-toggle[aria-label^="Pin or unpin"]') },
      { id: 'tools.piphide', title: 'Show / hide pinned', text: 'Hides the pinned windows but keeps them pinned.', keys: [C('H', 'hide / show')], find: tb('.pip-toggle[aria-label="Show or hide pinned windows"]') },
      { id: 'tools.sidebar', title: 'Sidebar', text: 'Windows & sessions list.', keys: [C('W', 'toggle')], find: tb('.sidebar-toggle') },
    ],
  },
];

// ---- sidebar ----------------------------------------------------------------

const SIDEBAR = {
  id: 'sidebar',
  title: 'Windows & sessions',
  text: 'Every session and its windows. Point here for each part.',
  keys: [C('W', 'toggle'), C(['0–9'], 'window N'), C(['⇧', 'N'], 'next window'), C(['⇧', 'P'], 'prev window'), C('C', 'new window'), C(',', 'rename window'), C('&', 'kill window')],
  find: (m) => (shown(m.sidebar) ? m.sidebar : null),
  details: [
    { id: 'sb.view', title: 'View', text: 'This session only, or a tree of all windows (like tmux ⌃b w).', find: sb('.mode-toggles .mode-btn:nth-child(1)') },
    { id: 'sb.float', title: 'Float / mount', text: 'Over the terminal, or beside it (the terminal shrinks).', find: sb('.mode-toggles .mode-btn:nth-child(2)') },
    { id: 'sb.pin', title: 'Pinned / auto hide', text: `Auto hide closes on a terminal click or ⏎; pinned stays until ${chord('W')}.`, find: sb('.mode-toggles .mode-btn:nth-child(3)') },
    { id: 'sb.where', title: 'Side / bottom', text: 'This panel, or a bar along the foot of the page (for phones).', find: sb('.view-row .mode-btn') },
    { id: 'sb.sessions', title: 'Sessions', text: 'Click switches, double-click renames, drag reorders; drop a window on one to link it there.', keys: [R(['←', '→'], 'prev / next session')], find: sb('.session-tab.has-kill'), alt: sb('.twisty') },
    { id: 'sb.newsess', title: 'New session', find: (m) => q(m.sidebar, '.session-tabs > .session-tab:last-child') || q(m.sidebar, '.tree-new'), text: 'Creates a session.' },
    { id: 'sb.skill', title: '× on a session (hover)', text: 'Kills the session and its windows — asks first.', find: sb('.session-tab.has-kill .kill'), alt: sb('.session-tab.has-kill') },
    { id: 'sb.row', title: 'A window', text: 'Hover previews, click switches, double-click renames, drag reorders or links onto a session.', keys: [R(['↑', '↓'], 'preview'), R('⏎', 'switch'), R('Esc', 'back'), R('a–z', 'filter')], find: sb('.window-tab.has-kill') },
    { id: 'sb.light', title: 'Stoplight', text: STOPLIGHT, find: sb('.wrow .stoplight') },
    { id: 'sb.age', title: 'Time in state', keys: [R('click', 'other reading')], text: 'How long it has been working / waiting.', find: sb('.wrow .work-age') },
    { id: 'sb.wpin', title: 'Pin on a window (hover)', text: 'Pins the window to the pinned bar, or unpins it. A pinned window keeps its pin lit.', keys: [C('I', 'pin / unpin, current window')], find: sb('.window-tab.has-pin .pin'), alt: (m) => qa(m.sidebar, '.window-tab.has-pin').at(-1) || null },
    { id: 'sb.wkill', title: '× on a window (hover)', text: 'Kills the window (only unlinks it when it is linked elsewhere) — asks first.', keys: [C('&', 'same, current window')], find: sb('.window-tab.has-kill .kill'), alt: (m) => qa(m.sidebar, '.window-tab.has-kill').at(-1) || null },
    { id: 'sb.plus', title: '+ command', text: 'New window running this command; double-click edits it.', keys: [C('C', 'new window')], find: sb('.plus-row .window-tab:not(.plus-add)') },
    { id: 'sb.plusadd', title: '+…', text: 'Another “+” with its own command.', find: sb('.plus-add') },
    { id: 'sb.filter', title: 'Filter', text: 'Typed text filters the list; ✕ or Esc clears.', find: sb('.filter-chip') },
    { id: 'sb.info', title: 'Footer', text: 'Session name and window count.', find: sb('.session-info') },
    { id: 'sb.cap', title: 'A capture', text: 'A capture of a window: hover previews it, click shows it, × deletes it. Beneath its window in the tree.', keys: [C('G', 'marks'), R(['↑', '↓'], 'preview'), R('⏎', 'keep')], find: sb('.cap-row') },
    { id: 'sb.mark', title: 'A mark', text: 'A marked line: hover previews it in a capture, click keeps it there, × forgets it. Beneath its capture or window.', keys: [C('M', 'mark a line'), R('⌫', 'forget')], find: sb('.mark-row:not(.cap-row)'), alt: sb('.marks-h') },
    { id: 'sb.buf', title: 'A clipboard entry', text: 'Click puts it on the clipboard; hover shows its text. Recent is a ring of numbered slots, shared with everything attached to this tmux server. Always at the bottom.', keys: [C(['⇧', '='], 'clipboard'), R(['↑', '↓'], 'pick'), C(']', 'paste'), R([CMD, 'V'], 'paste')], find: sb('.clipboard .ring-list .buf[data-buf]') },
    { id: 'sb.clip', title: 'Clipboard dot', text: 'Filled = this one is on the clipboard (or the browser refused — click to retry).', find: sb('.brow .clip') },
    { id: 'sb.next', title: 'Next copy goes here', text: 'The marked slot is where the next copy lands; then the mark moves on, so the oldest entry is replaced first. Tap a slot’s square to move it.', find: sb('.clipboard .wslot.on') },
    { id: 'sb.bkill', title: '× on an entry (hover)', text: 'Clears the slot (a pinned entry is removed).', keys: [R('⌫', 'same')], find: sb('.clipboard .buf .kill'), alt: sb('.clipboard .buf[data-buf]') },
    { id: 'sb.bpin', title: 'Pin', text: 'Moves the entry out of Recent into Pinned, where copies never replace it.', find: sb('.clipboard .bpin') },
    { id: 'sb.pinned', title: 'A pinned entry', text: 'Kept apart from the ring: drag to reorder, × removes it, “Clear Pinned” removes them all.', find: sb('.clipboard .pinned-list .buf') },
    { id: 'sb.bclear', title: 'Clear all', text: 'Empties Recent. Pinned entries stay.', find: sb('.clipboard .recent-h .clear-btn') },
  ],
};

// ---- preview (pip) ----------------------------------------------------------

const TILE_DETAILS = (scope, key = scope) => [
  { id: `${key}.tile`, title: 'A tile', text: 'Hover previews it in a region, click switches there, drag reorders (or onto the bar / a corner).', keys: [R('click', 'switch'), R('drag', 'move')], find: (m) => scopeQ(m, scope, '.ptile') },
  { id: `${key}.corner`, title: '⌜⌝⌞⌟ (hover)', text: 'Move it to that corner as a floating box; ▬ puts it back on the bar.', keys: [C(['⇧', 'I'], 'focused: corner / bar')], find: (m) => scopeQ(m, scope, '.ptile .tbtn.corner') || scopeQ(m, scope, '.ptile .tbtn.tobar'), alt: (m) => scopeQ(m, scope, '.ptile') },
  { id: `${key}.close`, title: '✕ (hover)', text: 'Unpins it.', keys: [C('I', 'pin / unpin focused')], find: (m) => scopeQ(m, scope, '.ptile .tbtn.close'), alt: (m) => scopeQ(m, scope, '.ptile') },
  { id: `${key}.label`, title: 'Label', text: 'Stoplight, time in state (click: other reading), index and name.', find: (m) => scopeQ(m, scope, '.ptile .plabel') },
];
function scopeQ(m, scope, sel) {
  const box = scope === 'bar' ? q(m.pip, '.bar.on') : scope;
  if (!box || typeof box === 'string') return null;
  const hit = box.querySelector(sel);
  // A hover-only control has no box until hovered; treat that as absent.
  return hit && hit.getClientRects().length && getComputedStyle(hit).opacity !== '0' ? hit : (sel.includes('.tbtn') ? null : hit);
}

const PREVIEW_BAR = {
  id: 'bar',
  title: 'Pinned bar',
  text: 'Live views of windows you are keeping an eye on. Its space is reserved, so it never covers the terminal. Point here for its parts.',
  keys: [C('I', 'pin / unpin focused'), C('H', 'hide / show')],
  find: (m) => q(m.pip, '.bar.on'),
  details: [
    { id: 'bar.edge', title: '↑↓←→', text: 'Dock the bar to that edge.', find: (m) => q(m.pip, '.bar.on .barctl .bbtn:not(.hide)') },
    { id: 'bar.hide', title: '⊘', text: 'Hide the pinned windows (they stay pinned).', keys: [C('H', 'same')], find: (m) => q(m.pip, '.bar.on .bbtn.hide') },
    { id: 'bar.grip', title: 'Grip', text: 'Drag to resize the bar; double-click resets.', find: (m) => q(m.pip, '.bar.on .grip') },
    ...TILE_DETAILS('bar'),
  ],
};

// One section per floating corner box.
function cornerSpots(m) {
  return qa(m.pip, '.pipbox.on').map((box) => {
    const c = box.getAttribute('corner') || 'box';
    return {
      id: `pipbox.${c}`,
      title: 'Floating window',
      text: 'One window floating in this corner (four at most). Drag it onto the bar to dock it.',
      keys: [C(['⇧', 'I'], 'focused: corner / bar')],
      find: () => box,
      details: TILE_DETAILS(box, `pipbox.${c}`),
    };
  });
}

// ---- Exposé -----------------------------------------------------------------

const EXPOSE = [
  {
    id: 'ex.head',
    title: 'Exposé controls',
    text: 'Filter, status, search scope, grid size and sort.',
    keys: [C('F', 'close'), R('a–z', 'filter'), R('Esc', 'clear, then close')],
    find: ex('.head'),
    details: [
      { id: 'ex.filter', title: 'Filter', text: 'Type anywhere to filter tiles by name; ⌫ deletes.', find: (m) => q(m.expose, '.head .filter') || q(m.expose, '.head .typehint') || q(m.expose, '.head .filter-field') },
      { id: 'ex.options', title: 'Options', text: 'Show, Search, Grid and Sort (a dot: one is not at its default).', find: ex('.head .opts') },
      { id: 'ex.show', title: 'Show', text: 'Only windows in one state (working, background, needs you, idle).', find: ex('.head .sort:nth-child(6)') },
      { id: 'ex.search', title: 'Search', text: 'Names only, or names + each window’s captured output.', find: ex('.head .sort:nth-child(7)') },
      { id: 'ex.gridsize', title: 'Grid', text: '2×2 or 3×3 windows per screen.', keys: [C('F', IS_MAC ? 'or pinch: close' : 'close')], find: ex('.head .sort:nth-child(8)') },
      { id: 'ex.sort', title: 'Sort', text: 'By session / window, or last accessed.', find: ex('.head .sort:nth-child(9)') },
    ],
  },
  {
    id: 'ex.grid',
    title: 'Every window',
    text: 'Live tiles of every window in every session. Point at the first tile for its parts.',
    keys: [R(['←', '→', '↑', '↓'], 'move'), R('⏎', 'switch'), R('click', 'switch')],
    find: ex('.grid'),
    // The grid IS the screen while Exposé is up: its note sits on the (dimmed)
    // tiles rather than hunting for room that does not exist outside it.
    inside: true,
    details: [
      { id: 'ex.tile', title: 'A tile', text: 'Click (or ⏎ on the highlighted one) shows it in the focused region.', find: ex('.tile') },
      { id: 'ex.light', title: 'Stoplight', text: STOPLIGHT, find: ex('.tile-work') },
      { id: 'ex.label', title: 'Label', text: 'Index:name and its session.', find: ex('.tile-label') },
    ],
  },
];

// ---- terminal regions ---------------------------------------------------------

function regionSpots(m) {
  // Scrollback readers are regions too, but not views: they explain themselves.
  const regions = [...document.querySelectorAll('#app .region:not(.reader-region)')];
  const multi = regions.length > 1;
  const focused = regions.find((r) => r.classList.contains('focused')) || regions[0];
  const spots = regions.map((r) => (r === focused ? {
    id: 'term',
    title: 'Terminal',
    text: multi ? 'The focused view (cyan frame) — every switcher changes what it shows. Click another view to focus it.'
      : 'Your tmux window. Drag selects even over a program that holds the mouse; dragging to an edge scrolls.',
    keys: [R('drag', 'select'), R(['⇧', 'click'], 'extend selection'), R([IS_MAC ? '⌥' : '⇧', 'drag'], 'force select'), R([CMD, 'C'], 'copy (again = new buffer)'), R([CMD, 'V'], 'paste'), C('[', 'copy mode')]
      .concat(multi ? [C('O', 'next view'), C(';', 'last view'), C('X', 'close view')] : []),
    find: () => r,
    inside: true,
    brief: `drag selects · ${CMD}C / ${CMD}V copy & paste`,
  } : {
    id: `term.${regions.indexOf(r)}`,
    title: 'View',
    text: 'Click to focus it.',
    keys: [C('O', 'next')],
    find: () => r,
    inside: true,
  }));
  if (multi) {
    regions.forEach((r, i) => spots.push({
      id: `head.${i}`,
      title: 'View header',
      text: 'The window this view shows. Point near it for the controls: ← ↑ ↓ → move the view, keeping every size; ✕ closes it.',
      keys: [R('click', 'move / close')],
      find: () => r.querySelector('tmuxtogo-region-head'),
    }));
  }
  document.querySelectorAll('#app .divider').forEach((d, i) => spots.push({
    id: `divider.${i}`, title: 'Divider', text: 'Drag to resize the views; double-click to share the space evenly.', find: () => d,
  }));
  return spots;
}

// ---- shortcuts list -----------------------------------------------------------

const SHORTCUTS_LIST = {
  id: 'kbd.list',
  title: 'Shortcut list',
  text: 'Every key, grouped by where it works.',
  keys: [R('Esc', 'close'), C('K', 'close')],
  find: (m) => (m.shortcuts?.open ? q(m.shortcuts, '.card') : null),
};

// Every section that could be on screen now, most important first (earlier ones
// get the best spots). The overlay drops those whose element is not visible.
export function helpSections(m) {
  if (m.shortcuts?.open) return [SHORTCUTS_LIST];
  if (m.expose?.open) return EXPOSE;
  return [
    ...TOOLBAR,
    SIDEBAR,
    PREVIEW_BAR,
    ...cornerSpots(m),
    ...regionSpots(m),
  ];
}
