// The panel region on the real page: applies panel-region.js's layout and puts one
// panel — the windows sidebar, the preview or Exposé — in the region. Driven by the
// host bridge (host-bridge.js): apply(profile) on every profile, show(name) for the
// showPanel command, `panel` for the state's `panel` field. Created only when a
// native host is there, so a browser never runs any of this.
//
// WHILE A REGION EXISTS
//   • The terminals stay out of it: the layout's chrome distances go out as
//     --ttg-host-inset-*, which the body pads by (index.html), so #app — and every
//     terminal in it — shrinks, xterm refits and tmux is resized. Fixed chrome that
//     keeps inside those insets (floating sidebar, tools tray, status menu, preview
//     bar, corner boxes) keeps out of the region and the hinge too.
//   • #ttg-panel-host fills the region (index.html styles it), as the backdrop the one
//     panel is drawn on; it leaves the hinge empty.
//   • The sidebar and Exposé are in their `region` placement for the whole time, so
//     opening either one by ANY route (its toolbar button, a chord, a command) puts it
//     in the region in place of whatever was there; closing it empties the region.
//     The preview is drawn in the region only while it is the panel, and is parked
//     (not drawn, its windows and their places kept) otherwise: the terminal side
//     shows terminals only.
//   • Nothing is shown at first (`panel: 'none'`); the host picks with showPanel.
//   • The region's choices leave no trace outside it: nothing here writes the
//     panels' ordinary state (the preview's hidden flag, the sidebar's collapse, an
//     open Exposé) to the shared store or this tab's storage, and the region going
//     restores each to what it was when the region came.
//
// BLOCKED RECTANGLES (the profile's `blocked`; geometry in panel-region.js
// blockedLayout) are applied here too, because they cut the same box: the toolbar
// row flows beside them, the terminal area is cut back from them, and the floating
// chrome's insets become the terminal area's. With none touching the terminal side
// nothing is written.
//
// THE TOOLBAR IN THE REGION (the profile's `toolbarPlace: 'panel'`): the toolbar row
// is drawn across the top of the region and the panel fills the rest under it; the
// terminals get their whole side, with no toolbar row (html[data-ttg-toolbar-panel]
// and --ttg-bar-*, index.html; the tools tray and the status menu hang under the row,
// --ttg-tray-*). Without an active region the field does nothing.
// `toolbarPlace: 'span'`, with the region beside the terminals: the same fixed row,
// across the full width of the inset box (over the hinge), with the terminals, the
// hinge and the panel all starting under it; the tray and the menu hang under its
// right end. With the region above or below it is 'terminals'.
//
// THE TOOLBAR HIDDEN (the profile's `toolbarHidden`): html[data-ttg-toolbar-hidden]
// takes the toolbar out of the page (index.html) and --ttg-toolbar-h is 0, so the
// terminals, the panel and every piece of floating chrome have its room; with blocked
// rectangles the rule runs with no row. Wherever toolbarPlace would put the row.
//
// THE PANEL OVER THE TERMINALS (the profile's `panelOverlay`): the region's rectangle
// is drawn over the terminals instead of beside them. The terminals keep exactly the
// layout they had (the last one computed without the flag, kept with its blocked
// layout, for the same viewport), so nothing re-fits and tmux is not resized; the one
// panel is moved — the same element, never rebuilt, so a focused field keeps its focus,
// text and caret — into the new rectangle. For a host whose keyboard covers the
// region: it sends the other half's rectangle with the flag while a panel's field has
// the keyboard, and the region again without it after.
//
// WHEN THE REGION GOES (panelRegion: null, or one that misses the page), every panel
// goes back to the placement and open state it had when the region came, with no
// reload.
import {
  regionLayout, layoutVars, panelState, blockedLayout, blockedVars, BLOCKED_VARS, toolbarVars, TOOLBAR_VARS,
} from './panel-region.js';
import { REGION_SIDEBAR_NAMES, regionSection } from './sidebar-sections.js';
import { findKeep } from './find-keep.js';

// 'windows', 'marks', 'clipboard' (feature sidebarSections): the sidebar with that one
// section (sidebar-sections.js); 'sidebar' is the sidebar with everything.
export const REGION_PANELS = Object.freeze(['sidebar', 'windows', 'marks', 'clipboard', 'preview', 'expose', 'lastUsed', 'none']);
const isSidebar = (name) => REGION_SIDEBAR_NAMES.includes(name);

export function createPanelHost({ win = globalThis } = {}) {
  const doc = win.document;
  const root = doc?.documentElement || null;
  let profile = null;
  let layout = null;
  let blocked = null;    // blockedLayout() for the profile's `blocked` rectangles
  let blockedOn = false; // its variables are on the root
  let toolbarOn = false; // the toolbar-in-region variables are on the root
  let hiddenOn = false;  // the toolbar is hidden (html[data-ttg-toolbar-hidden])
  let kept = null;       // the terminals' layout without panelOverlay: { w, h, terminal, chrome, blocked, rowHidden }
  // The toolbar row left out now: the profile's `toolbarHidden`, except while Find keeps the
  // terminal's size, when the row stays as it was before the flag (it is part of the terminals'
  // layout: the closed phone hides it while typing, and the find raises the keyboard).
  let rowHidden = false;
  let manager = null;
  let shown = null;      // 'none' | 'sidebar' | 'preview' | 'expose' while active; null otherwise
  let saved = null;      // the panels' state from before the region came
  let hostEl = null;
  let notify = () => {};
  // A host view is applied (setViewWriter): the app is the single writer of which panel shows
  // and where (worklist item 102 R1, view-gate.js). The page's own events and the profile
  // changing then move no panel: the listeners below do nothing, enter() adopts what the view
  // has up instead of placing, and leave() restores nothing. Every change comes from the app's
  // view (inside gate.run) or from a gated entry point that posts an intent.
  let viewWriter = false;

  const active = () => !!layout?.active;
  // The layout viewport (the root's client size), falling back to innerWidth/innerHeight where
  // the root reports none (tests, no root). The inner size is the visual viewport, which iOS
  // WebKit could still give at the old size when `resize` fired after the web view grew (the
  // app's w4-vp-ui4: 466x642 in a 466x678 web view, 466 wide in a 678 wide one after a rotation).
  const viewport = () => {
    const cw = root?.clientWidth || 0, ch = root?.clientHeight || 0;
    return cw > 0 && ch > 0 ? { width: cw, height: ch } : { width: win.innerWidth || 0, height: win.innerHeight || 0 };
  };
  // Told after a relayout for a resize (the bridge echoes the new viewport to the host).
  let onResized = () => {};

  const ensureHostEl = () => {
    if (hostEl || !doc?.body) return hostEl;
    hostEl = doc.createElement('div');
    hostEl.id = 'ttg-panel-host';
    doc.body.appendChild(hostEl);
    return hostEl;
  };

  const writeVars = () => {
    if (!root?.style) return;
    for (const [k, v] of Object.entries(layoutVars(layout))) root.style.setProperty(k, v);
    if (active()) {
      root.setAttribute?.('data-ttg-panel-region', layout.side);
      ensureHostEl();
    } else {
      root.removeAttribute?.('data-ttg-panel-region');
    }
    // The toolbar row in the region: its variables, and --ttg-toolbar-h 0 for the
    // terminal side. Removed (back to index.html's defaults) when it is not.
    const tv = toolbarVars(viewport(), layout);
    if (tv) {
      for (const [k, v] of Object.entries(tv)) root.style.setProperty(k, v);
      root.setAttribute?.('data-ttg-toolbar-panel', '');
      toolbarOn = true;
    } else if (toolbarOn) {
      for (const k of TOOLBAR_VARS) root.style.removeProperty?.(k);
      root.removeAttribute?.('data-ttg-toolbar-panel');
      toolbarOn = false;
    }
    // Blocked rectangles: their variables override the insets above and move the
    // toolbar and #app (index.html, under html[data-ttg-blocked]). None that touch the
    // terminal side: nothing is set at all, so the page is exactly as without them.
    if (blocked?.active) {
      for (const [k, v] of Object.entries(blockedVars(viewport(), blocked))) root.style.setProperty(k, v);
      root.setAttribute?.('data-ttg-blocked', '');
      blockedOn = true;
    } else if (blockedOn) {
      for (const k of BLOCKED_VARS) {
        if (k.startsWith('--ttg-host-inset-')) continue;   // layoutVars set those just now
        if (k === '--ttg-toolbar-h' && toolbarOn) continue; // the toolbar row's 0, set just now
        root.style.removeProperty?.(k);
      }
      root.removeAttribute?.('data-ttg-blocked');
      blockedOn = false;
    }
    // The toolbar hidden: no row anywhere, so nothing hangs under one. Shown again,
    // --ttg-toolbar-h goes back to whoever set it above, or to index.html's 44px.
    if (rowHidden) {
      root.style.setProperty('--ttg-toolbar-h', '0px');
      root.setAttribute?.('data-ttg-toolbar-hidden', '');
      hiddenOn = true;
    } else if (hiddenOn) {
      if (!toolbarOn && !blocked?.active) root.style.removeProperty?.('--ttg-toolbar-h');
      root.removeAttribute?.('data-ttg-toolbar-hidden');
      hiddenOn = false;
    }
    paintHost();
  };

  const paintHost = () => {
    const p = panelState(active(), shown);
    if (root) {
      if (p) root.setAttribute?.('data-ttg-panel', p);
      else root.removeAttribute?.('data-ttg-panel');
    }
  };

  const parts = () => ({ sb: manager?.sidebar, ex: manager?.expose, pip: manager?.pip });

  // Put the panels in the placements that `shown` asks for.
  const place = () => {
    const { sb, ex, pip } = parts();
    if (sb && !isSidebar(shown) && !sb.collapsed) sb.collapsed = true;   // view-gate: place() follows show(), which is gated
    if (ex && shown !== 'expose' && ex.open) ex.closeOverlay();
    if (pip) pip.placement = shown === 'preview' ? 'region' : 'parked';
    if (isSidebar(shown) && sb) {
      sb.setSection?.(regionSection(shown));
      if (sb.collapsed) sb.collapsed = false;   // view-gate: place() follows show(), which is gated
    }
    if (shown === 'expose' && ex && !ex.open) ex.openOverlay();
    // A hidden preview is drawn in the region without being un-hidden (pip-overlay.js
    // _drawn): the hidden flag is the person's, kept in the shared store.
    placeLastUsed();
  };

  // The "Last used" panel (components/last-used-panel.js) exists only while it is the
  // panel: made on first show, taken out of the page (its tiles and order dropped)
  // when anything else is shown or the region goes.
  const placeLastUsed = () => {
    if (shown === 'lastUsed') manager?.ensureLastUsedPanel?.()?.show();
    else manager?.lastUsedPanel?.hide();
  };

  const setShown = (name) => {
    if (shown === name) return;
    shown = name;
    paintHost();
    notify();
  };

  const enter = () => {
    const { sb, ex, pip } = parts();
    saved = {
      sidebarCollapsed: sb ? !!sb.collapsed && !sb._peeking : true,
      exposeOpen: !!ex?.open,
    };
    if (sb?._peeking) sb.collapsed = true;   // a peek is a notice, not a placement // view-gate: a peek, not the view panel
    // Under a view writer the region coming moves no panel: the view's panels apply after the
    // profile in the same step, and `shown` follows what is up. Without one, as before.
    if (ex?.open && !viewWriter) ex.closeOverlay();
    if (sb) sb.region = true;
    if (ex) ex.region = true;
    if (viewWriter) {
      shown = ex?.open ? 'expose'
        : sb && !sb.collapsed && !sb._peeking ? (['windows', 'marks', 'clipboard'].includes(sb.section) ? sb.section : 'sidebar')
        : 'none';
      placeLastUsed();
    } else {
      shown = 'none';
      place();
    }
    if (pip) pip.placement = shown === 'preview' ? 'region' : 'parked';   // view-gate: geometry follows the profile; the preview is never `shown` here
    paintHost();
    notify();
  };

  const leave = () => {
    const { sb, ex, pip } = parts();
    const was = saved;
    saved = null;
    shown = null;
    if (ex?.open && !viewWriter) ex.closeOverlay();
    if (ex) ex.region = false;
    if (pip) pip.placement = 'normal';   // view-gate: geometry follows the profile
    placeLastUsed();
    if (sb) {
      sb.region = false;
      // Not under a view writer: what is open after the region is the view's to say.
      if (!viewWriter) sb.collapsed = was ? was.sidebarCollapsed : sb.collapsed;   // view-gate: the region leaving with the profile; no view writer here
    }
    if (was?.exposeOpen && !viewWriter) ex?.openOverlay();
    paintHost();
    notify();
  };

  // Follow the layout into the panels' placements (once the page is up).
  const sync = () => {
    if (!manager) return;
    if (active() && !saved) enter();
    else if (!active() && saved) leave();
    else if (active()) { parts().pip?.regionResized?.(); manager.lastUsedPanel?.regionResized?.(); }
  };

  const relayout = () => {
    const vp = viewport();
    const over = profile?.panelOverlay === true;
    // Find keeps the terminal's size (feature findKeepsSize, find-keep.js): the terminals keep
    // the layout they had before the flag, whatever the insets now say is covered.
    const findKeeps = profile?.findKeepsSize === true;
    const keep = (over || findKeeps) && kept && kept.w === vp.width && kept.h === vp.height ? kept : null;
    layout = regionLayout(vp, profile, { keep: over ? keep : null });
    if (findKeeps && keep) layout = { ...layout, terminal: { ...keep.terminal }, chrome: { ...keep.chrome } };
    // The toolbar row too, while Find keeps the size: hiding or showing it would re-fit the terminals.
    rowHidden = findKeeps && keep ? keep.rowHidden : profile?.toolbarHidden === true;
    // With the toolbar in the region the terminal side has no toolbar row to flow.
    // Nor with the toolbar hidden. Over the terminals: theirs, as it was.
    if (keep) blocked = keep.blocked;
    else blocked = blockedLayout(vp, layout, profile?.blocked, layout.toolbar || rowHidden ? { toolbarH: 0 } : undefined);
    if (!over && !findKeeps) kept = { w: vp.width, h: vp.height, terminal: layout.terminal, chrome: layout.chrome, blocked, rowHidden };
    // The kept box and the covered edges; the flag off resets the pan in this same step.
    findKeep.apply({ keep: findKeeps && !!keep, terminal: blocked?.terminal || layout.terminal, viewport: vp, insets: profile?.insets });
    writeVars();
    sync();
  };

  // ---- the page changed what is open, by its own controls -----------------------

  const onSidebar = (e) => {
    if (viewWriter || !active() || !manager) return;   // view-gate: the view decides the panel; the page's own events follow it
    const collapsed = !!e?.detail?.collapsed;
    if (e?.detail?.peek) return;
    if (!collapsed && !isSidebar(shown)) { setShown('sidebar'); place(); }
    else if (collapsed && isSidebar(shown)) setShown('none');
  };

  const onExpose = (e) => {
    if (viewWriter || !active() || !manager) return;   // view-gate: as onSidebar
    const open = !!e?.detail?.open;
    if (open && shown !== 'expose') { setShown('expose'); place(); }
    else if (!open && shown === 'expose') setShown('none');
  };

  // A window added to the preview, or the preview shown, while it is parked: that
  // is asking to see it.
  // Not while the app writes the view (item 227): it chose the panel, and a window pinned
  // meanwhile must not bring Pinned back over it.
  const onPreviewWanted = () => {
    if (viewWriter || !active() || !manager || shown === 'preview') return;
    setShown('preview');
    place();
  };

  if (win.addEventListener) {
    const resized = () => { if (profile) { relayout(); onResized(); } };
    win.addEventListener('resize', resized);
    // The visual viewport can follow the window's resize later (FIXES-B in the app, fixb-ui3).
    win.visualViewport?.addEventListener?.('resize', resized);
    win.addEventListener('tmuxtogo-sidebar-collapsed', onSidebar);
    win.addEventListener('tmuxtogo-expose-open', onExpose);
    win.addEventListener('tmuxtogo-preview-wanted', onPreviewWanted);
  }

  return {
    // A host view is applied: the app is the single writer of the panel (view-gate.js).
    setViewWriter(on) { viewWriter = !!on; },

    // The profile changed (host-bridge.js normalizeProfile's shape).
    apply(p) {
      profile = p;
      relayout();
    },

    // The page is up. `onChange` is told whenever `panel` changes.
    attach(m, onChange) {
      manager = m;
      if (typeof onChange === 'function') notify = onChange;
      relayout();
    },

    // showPanel. True when the region now shows that panel (or nothing, for 'none');
    // false for an unknown name, with no region, or before the page is up.
    show(name) {
      if (!REGION_PANELS.includes(name) || !manager || !active()) return false;
      if (name === 'lastUsed' && typeof manager.ensureLastUsedPanel !== 'function') return false;
      shown = name;
      place();
      paintHost();
      notify();
      return true;
    },

    get panel() { return panelState(active(), shown); },
    // Called after each relayout for a resize of the window or the visual viewport.
    set onResized(fn) { onResized = typeof fn === 'function' ? fn : () => {}; },
    get layout() { return layout; },

    // The geometry the page computed for the host (the bridge's `layout` object):
    // plain data, a fresh copy each time.
    get echo() {
      if (!layout || !blocked) return null;
      const r = (v) => (v ? { x: v.x, y: v.y, width: v.width, height: v.height } : null);
      const vp = viewport();
      return {
        viewport: { width: vp.width, height: vp.height },
        toolbar: rowHidden ? null : r(layout.toolbar || blocked.toolbar),
        terminal: r(blocked.terminal),
        panel: r(layout.panel),
        hinge: r(layout.hinge),
        blocked: blocked.blocked.map((b) => ({ ...r(b), toolbar: b.toolbar, terminal: b.terminal })),
      };
    },
  };
}
