// The page's part of the app's scene (plan-view-description.md, item 102, phase 2): the
// `view` the host sends, made safe to apply, and the plan that turns it into the page's own
// commands. Pure: no DOM, no page objects (test/view-apply.test.mjs). host-bridge.js applies it.
//
// The message (app → page, `window.tmuxToGoHost.view(v)`):
//   { rev,                         integer, rises with every change the app makes
//     panels: { windows|clipboard|marks|pinned|expose|workQueue|lastUsed:
//                 { shown, presentation, collapsed, section } },   ViewScene.panels, frames only
//     recents: 'pageTop'|'panelTop'|'span'|'hidden'|'fullToolbar',
//     pinnedBar: { shown, docked },
//     otherTerminal: { shown, arrange: 'replace'|'stacked'|'sideBySide'|'panel', rect: null },
//                                 the other terminal as the app's description has it (feature
//                                 viewOtherTerminal): applied like a panel; rect is null while the
//                                 page lays the two out inside the region
//     focus: 'main'|'other',       the terminal with the focus while both show (feature viewFocus)
//     swipeOrder: 'windows'|'expose'|'pinned'|'lastUsed'|'workQueue',
//                                 the order the arrows and the vertical two-finger swipe step in
//                                 (feature swipeOrder, item 191; swipe-order.js)
//     toolsTray: bool,             the page's own tray of tools out (feature viewToolsTray; the page's own
//                                 close is the `toolsTray` intent, view-gate.js). A view without it
//                                 (an older app) leaves the tray to the toggleTools command
//     keys: 'terminal'|'sidebar'|'lastUsed'|'none',
//                                 where the keys go, for the ring (feature viewKeys, item 295; the
//                                 rule and the drawing are focus-ring.js; a view without it draws none)
//     profile: { …the geometry part (insets, region, hinge, blocked, toolbar, host controls) },
//     feeds: ['pinnedTiles'|'exposeTiles'|'sidebarThumbs'|'recentsPreviews'|'hoverPreview', …] }
// Every field is optional: a view without a field leaves that part as it is. The whole view is
// applied each time, so applying one twice changes nothing (idempotent), and a view older than
// the one applied (a lower rev) is dropped. Each panel draws its own inside: the view never
// reaches into a panel.
export const VIEW_PANELS = Object.freeze(['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed']);
export const RECENTS = Object.freeze(['pageTop', 'panelTop', 'span', 'hidden', 'fullToolbar']);
export const FEED_KINDS = Object.freeze(['pinnedTiles', 'exposeTiles', 'sidebarThumbs', 'recentsPreviews', 'hoverPreview']);
export const FOCUS_TERMINALS = Object.freeze(['main', 'other']);
import { OTHER_ARRANGES } from './other-terminal.js';
import { normalizeHostKeys } from './focus-ring.js';
import { normalizeSwipeOrder } from './swipe-order.js';

const SIDEBAR = ['windows', 'clipboard', 'marks'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// A view from the host, made safe to apply; null for one that is not a view (no integer rev).
export function normalizeView(v) {
  if (!isObj(v) || !Number.isInteger(v.rev) || v.rev < 0) return null;
  const out = { rev: v.rev, panels: null, recents: null, pinnedBar: null, profile: null, feeds: null };
  if (isObj(v.panels)) {
    out.panels = {};
    for (const id of VIEW_PANELS) {
      const f = isObj(v.panels[id]) ? v.panels[id] : {};
      out.panels[id] = {
        shown: f.shown === true,
        presentation: typeof f.presentation === 'string' ? f.presentation : null,
        collapsed: f.collapsed === true,
        section: typeof f.section === 'string' ? f.section : null,
      };
    }
  }
  if (RECENTS.includes(v.recents)) out.recents = v.recents;
  if (isObj(v.pinnedBar)) {
    out.pinnedBar = {
      shown: typeof v.pinnedBar.shown === 'boolean' ? v.pinnedBar.shown : null,
      docked: typeof v.pinnedBar.docked === 'boolean' ? v.pinnedBar.docked : null,
    };
  }
  if (isObj(v.profile)) out.profile = v.profile;
  if (Array.isArray(v.feeds)) out.feeds = FEED_KINDS.filter((k) => v.feeds.includes(k));
  // Only present when the view carries them, so a view from an older app normalizes as before.
  if (isObj(v.otherTerminal) && typeof v.otherTerminal.shown === 'boolean') {
    const r = v.otherTerminal.rect;
    const rect = isObj(r) && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(r[k])) ? { x: r.x, y: r.y, w: r.w, h: r.h } : null;
    out.otherTerminal = {
      shown: v.otherTerminal.shown,
      arrange: OTHER_ARRANGES.includes(v.otherTerminal.arrange) ? v.otherTerminal.arrange : 'replace',
      rect,
    };
  }
  if (FOCUS_TERMINALS.includes(v.focus)) out.focus = v.focus;
  const so = normalizeSwipeOrder(v.swipeOrder);
  if (so) out.swipeOrder = so;
  if (typeof v.toolsTray === 'boolean') out.toolsTray = v.toolsTray;
  const keys = normalizeHostKeys(v.keys);
  if (keys) out.keys = keys;
  return out;
}

// The `otherTerminal` command's argument that takes the page from `cur` (SplitManager
// otherTerminalState: { on, arrange, away }) to the view's `want`; null when it is already there
// (or the other terminal is shown in another window: that is the app's other window's).
export function planOther(cur, want) {
  if (!want) return null;
  if (cur?.away) return null;
  const on = !!cur?.on;
  if (!want.shown) return on ? { on: false } : null;
  if (on && cur.arrange === want.arrange) return null;
  return { on: true, arrange: want.arrange };
}

// The terminal to focus for the view's `focus`, or null: nothing to do (no focus in the view, one
// terminal showing (`now` null), or that one has it already).
export function planFocus(want, now) {
  if (!FOCUS_TERMINALS.includes(want) || !FOCUS_TERMINALS.includes(now)) return null;
  return want === now ? null : want;
}

// Whether the tray of tools must be toggled to match the view's `toolsTray`: false when the view
// has none (an older app), or the tray is already as asked or its state is unknown.
export function planTray(want, now) {
  if (typeof want !== 'boolean' || typeof now !== 'boolean') return false;
  return want !== now;
}

// The one panel the view shows, as { kind, section }: kind 'none' | 'sidebar' | 'expose' |
// 'workQueue' | 'lastUsed' | 'pinned'. null when the view says nothing about panels.
export function panelTarget(view) {
  const p = view?.panels;
  if (!p) return null;
  const open = (id) => p[id].shown && !p[id].collapsed;
  if (open('expose')) return { kind: 'expose', section: null };
  if (open('workQueue')) return { kind: 'workQueue', section: null };
  if (open('lastUsed')) return { kind: 'lastUsed', section: null };
  for (const s of SIDEBAR) if (open(s)) return { kind: 'sidebar', section: s };
  // The pinned grid as a panel (the split's region, or full screen); the docked or floating
  // bar is `pinnedBar`, not a panel choice.
  if (p.pinned.shown && (p.pinned.presentation === 'region' || p.pinned.presentation === 'full')) return { kind: 'pinned', section: null };
  return { kind: 'none', section: null };
}

// Which panel the page shows now, as the same { kind, section } shape, from the page's state.
export function currentPanel({ state, region = false, panel = null, pinnedFullOpen = false } = {}) {
  const s = state || {};
  if (region) {
    if (s.workQueueOpen) return { kind: 'workQueue', section: null };
    switch (panel) {
      case 'expose': return { kind: 'expose', section: null };
      case 'lastUsed': return { kind: 'lastUsed', section: null };
      case 'preview': return { kind: 'pinned', section: null };
      case 'sidebar': return { kind: 'sidebar', section: 'windows' };
      case 'windows': case 'marks': case 'clipboard': return { kind: 'sidebar', section: panel };
      default: return { kind: 'none', section: null };
    }
  }
  if (s.workQueueOpen) return { kind: 'workQueue', section: null };
  if (s.exposeOpen) return { kind: 'expose', section: null };
  if (s.lastUsedOpen) return { kind: 'lastUsed', section: null };
  if (pinnedFullOpen) return { kind: 'pinned', section: null };
  if (s.sidebarSection) return { kind: 'sidebar', section: s.sidebarSection };
  return { kind: 'none', section: null };
}

const sameKind = (a, b) => a.kind === b.kind && (a.kind !== 'sidebar' || a.section === b.section);

// The page commands [name, args] that take the page from `cur` to `want`; empty when it is
// already there. Explicit on/off forms only, so running it twice is the same as once.
export function planPanel(cur, want, { region = false } = {}) {
  if (!want || sameKind(cur, want)) return [];
  const ops = [];
  if (region) {
    switch (want.kind) {
      case 'none': ops.push(['showPanel', 'none']); break;
      case 'sidebar': ops.push(['showPanel', want.section]); break;
      case 'expose':
        // From the Work Queue (an Exposé mode) the explicit form switches the mode.
        ops.push(cur.kind === 'workQueue' ? ['setExpose', true] : ['showPanel', 'expose']);
        break;
      case 'lastUsed': ops.push(['showPanel', 'lastUsed']); break;
      case 'pinned': ops.push(['showPanel', 'preview']); break;
      case 'workQueue':
        // The Work Queue is Exposé in its queue mode. setWorkQueue opens it (in the region's
        // placement), but the region's panel is set by showPanel alone: under a view writer
        // the page's own Exposé event moves no panel (panel-host.js onExpose, item 227), so
        // without showPanel('expose') the sidebar, the preview or Last used stays the panel,
        // drawn over the queue (item 269). From Exposé it is the panel already: a mode switch.
        ops.push(['setWorkQueue', true]);
        if (cur.kind !== 'expose') ops.push(['showPanel', 'expose']);
        break;
      default: break;
    }
    return ops;
  }
  const overlays = ['expose', 'workQueue'];
  const switchesInPlace = (overlays.includes(cur.kind) && overlays.includes(want.kind)) || (cur.kind === 'sidebar' && want.kind === 'sidebar');
  if (!switchesInPlace) {
    switch (cur.kind) {
      case 'expose': ops.push(['setExpose', false]); break;
      case 'workQueue': ops.push(['setWorkQueue', false]); break;
      case 'lastUsed': ops.push(['setLastUsed', false]); break;
      case 'sidebar': ops.push(['setSidebar', { open: false }]); break;
      case 'pinned': ops.push(['setPreviewShown', false]); break;
      default: break;
    }
  }
  switch (want.kind) {
    case 'expose': ops.push(['setExpose', true]); break;
    case 'workQueue': ops.push(['setWorkQueue', true]); break;
    case 'lastUsed': ops.push(['setLastUsed', true]); break;
    case 'sidebar': ops.push(['setSidebar', { open: true, section: want.section }]); break;
    case 'pinned': ops.push(['setPreviewShown', true]); break;
    default: break;
  }
  return ops;
}

const RECENTS_PROFILE = {
  pageTop: { toolbar: 'recents', toolbarHidden: false, toolbarPlace: 'terminals' },
  panelTop: { toolbar: 'recents', toolbarHidden: false, toolbarPlace: 'panel' },
  span: { toolbar: 'recents', toolbarHidden: false, toolbarPlace: 'span' },
  hidden: { toolbar: 'recents', toolbarHidden: true },
  fullToolbar: { toolbar: 'full', toolbarHidden: false },
};

// The profile the view asks for: its `profile` (or the one in force), with the recents place
// and the pinned bar's docked-or-floating laid over it. null when the view says nothing about
// the profile (leave it).
export function profileFor(view, current) {
  if (!view || (!view.profile && !view.recents && view.pinnedBar?.docked == null)) return null;
  const out = { ...(view.profile || current || {}) };
  if (view.recents) Object.assign(out, RECENTS_PROFILE[view.recents]);
  // The app's view decides (hosted-pins.js pinsByView): the person's Float/Mount asks the app.
  if (view.pinnedBar && view.pinnedBar.docked !== null) out.pins = view.pinnedBar.docked ? 'viewDocked' : 'viewFloating';
  return out;
}
