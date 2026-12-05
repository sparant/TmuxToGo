// The application each capture was taken from (item 306): its "Always monospace" decides how
// the capture is drawn (prose-wiring.js capturePlan). Recorded at each read from tmux's
// layout, and kept beside the capture's name in the common state (captures-panel.js
// CAPTURE_NAMES), keyed by the capture's tmux buffer, so it survives a reload and holds in
// every browser; a capture with no buffer keeps it in the page. Pure
// (test/prose-wiring.test.mjs).
import { paneAppKey } from './applications.js';

export const CAPTURE_APPS = 'captureApps';

// The application key of pane `paneId` of window `windowId` (no pane named: the window's
// active one) in the units' layouts: the recognised key for a unit's focused pane; else the
// one the page saw it recognised as while it was focused, still running the same command
// (`seen`: noteApp's memory; a program in docker or ssh is only recognised when focused);
// else tmux's command name. A window no layout shows: the memory, else null.
export function captureAppOf(layouts, { windowId, paneId = '' } = {}, seen = null) {
  const known = seen?.get(windowId);
  for (const l of layouts || []) {
    const panes = (l?.windows || []).find((w) => w.id === windowId)?.panes || [];
    const activeHere = l?.activeWindowId === windowId;
    const p = paneId ? panes.find((x) => x.id === paneId)
      : panes.find((x) => (activeHere && x.id === l.activePaneId)) || panes.find((x) => x.active);
    if (!p) continue;
    const focused = activeHere && p.id === (l.activePaneId || panes.find((x) => x.active)?.id);
    const app = focused && typeof l.activePaneApp?.key === 'string' ? l.activePaneApp.key : null;
    if (!app && known && known.paneId === p.id && known.command === p.command) return known.key;
    return paneAppKey({ app, command: p.command });
  }
  return known && !paneId ? known.key : null;
}

// Remember what the focused pane of `layout` is recognised as (`seen`: window id -> what).
export function noteApp(seen, layout) {
  const key = layout?.activePaneApp?.key;
  const w = (layout?.windows || []).find((x) => x.id === layout.activeWindowId);
  const panes = w?.panes || [];
  const p = panes.find((x) => x.id === layout.activePaneId) || panes.find((x) => x.active);
  if (!p) return;
  if (typeof key === 'string' && key) seen.set(w.id, { paneId: p.id, command: p.command, key });
  else seen.delete(w.id);
}

export function captureAppStored(section, bufferName) {
  const v = bufferName && section && typeof section === 'object' ? section[bufferName] : null;
  return typeof v === 'string' && v ? v : null;
}
