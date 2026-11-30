// The windows sidebar's settings (components/sidebar.js): what it lists, float or
// mount, pinned or auto-hide (the shared store's `sidebar` section, every browser on
// this tmux server), and where this browser keeps the window list (side panel or
// bottom bar, local storage: bottom-bar.js). The sidebar's switches change them only
// through settings.set; it re-reads the shared ones in its store subscription and the
// side|bottom choice from BOTTOM_BAR_EVENT, which the registry also listens to.
//
// Float|mount and pin|auto do not apply in the panel region (the sidebar fills the
// panel beside the terminals) nor under a host's `sidebar: 'floating'` (both forced):
// hosted-sidebar.js placementReason gives the reason, and the forcing is a reading,
// never a write, so the saved values come back when it ends.
//
// New session is an action (it also stays as the + at the end of the session list).
import { loadBottomBar, setBottomBar } from '../bottom-bar.js';
import { lookStorage } from '../look-storage.js';
import { placementReason } from '../hosted-sidebar.js';
import { CAP_RING_MIN, CAP_RING_MAX } from '../capture-ring.js';

const section = (deps) => deps?.stateStore?.section?.('sidebar') || {};
const bar = (deps) => deps?.manager?.sidebar || null;

// Write one field of the shared `sidebar` section; nothing to write when it already
// holds the value. False when the store refuses (it is applying a remote blob).
const patch = (deps, partial, same) => {
  if (same) return true;
  return deps?.stateStore?.patchSection?.('sidebar', partial) === true;
};

export const readTree = (deps) => (section(deps).tree === true ? 'all' : 'session');
export const readOverlay = (deps) => (section(deps).overlay !== false ? 'float' : 'mount');
export const readPinned = (deps) => (section(deps).pinned === true ? 'pin' : 'auto');

// The placement switches' applies: not in the panel region, not when forced.
const placementApplies = (which) => (deps) => {
  const sb = bar(deps);
  const reason = placementReason(which, sb?.hostProfile, !!sb?.region);
  return reason ? { applies: false, reason } : { applies: true };
};

// The clipboard ring's size (components/sidebar-copy.js; copy-buffer-store.js owns
// the ring and tells tmux, so every browser on the server shares the one number).
export const CLIP_MIN = 5;
export const CLIP_MAX = 50;
const clip = (deps) => deps?.clipboard || null;

// The captures' ring's limit (item 231, capture-ring.js): the server keeps it in tmux
// and prunes to it, so every browser on the server shares the one number.
const capMgr = (deps) => (deps?.manager?.capRing ? deps.manager : null);

export const sidebarGroup = Object.freeze({
  id: 'sidebar',
  label: 'Sidebar',
  entries: (env = {}) => {
    const storage = env.storage;   // tests inject one; the page uses localStorage
    const win = env.win;
    return [
      {
        id: 'sidebar.tree',
        label: 'List',
        help: "The current session's windows, or every session with its windows beneath it.",
        kind: 'choice',
        scope: 'shared',
        options: [{ value: 'session', label: 'This session' }, { value: 'all', label: 'All windows' }],
        read: readTree,
        write: (deps, v) => patch(deps, { tree: v === 'all' }, readTree(deps) === v),
      },
      {
        id: 'sidebar.overlay',
        label: 'Placement',
        help: 'Float over the terminal, or sit beside it (the terminal shrinks).',
        kind: 'choice',
        scope: 'shared',
        options: [{ value: 'float', label: 'Float' }, { value: 'mount', label: 'Mount' }],
        read: readOverlay,
        write: (deps, v) => patch(deps, { overlay: v === 'float' }, readOverlay(deps) === v),
        applies: placementApplies('overlay'),
      },
      {
        id: 'sidebar.pinned',
        label: 'Closing',
        help: 'Stay open, or hide after a click in the terminal or a pick.',
        kind: 'choice',
        scope: 'shared',
        options: [{ value: 'pin', label: 'Pinned' }, { value: 'auto', label: 'Auto hide' }],
        read: readPinned,
        write: (deps, v) => patch(deps, { pinned: v === 'pin' }, readPinned(deps) === v),
        applies: placementApplies('pinned'),
      },
      {
        id: 'sidebar.bottomBar',
        label: 'Window list',
        help: 'This panel, or a bar along the foot of the page (part of this view profile).',
        kind: 'choice',
        scope: 'device',
        options: [{ value: 'side', label: 'Side panel' }, { value: 'bottom', label: 'Bottom bar' }],
        read: () => (loadBottomBar(storage ?? lookStorage) ? 'bottom' : 'side'),
        write: (deps, v) => {
          const on = v === 'bottom';
          if (loadBottomBar(storage ?? lookStorage) === on) return true;
          setBottomBar(on, win ?? globalThis.window, storage ?? lookStorage);
          return true;
        },
      },
      {
        id: 'sidebar.newSession',
        label: 'New session',
        kind: 'action',
        scope: 'tmux',
        run: (deps) => {
          const sb = bar(deps);
          if (typeof sb?.newSession !== 'function') return false;
          sb.newSession();
          return true;
        },
      },
      {
        id: 'sidebar.clipboardEntries',
        label: 'Clipboard entries',
        help: 'How many copies the Recent list keeps before the oldest is replaced (5 to 50). Pinned entries are kept apart and never count.',
        kind: 'range',
        scope: 'shared',
        min: CLIP_MIN,
        max: CLIP_MAX,
        step: 1,
        unit: 'entries',
        read: (deps) => (Number.isFinite(clip(deps)?.size) ? clip(deps).size : null),
        write: (deps, v) => {
          const c = clip(deps);
          if (typeof c?.setSize !== 'function') return false;
          if (c.size === v) return true;
          c.setSize(v);
          return c.size === v;
        },
        applies: (deps) => (clip(deps) ? { applies: true } : { applies: false, reason: 'Not ready yet' }),
      },
      {
        id: 'sidebar.captureEntries',
        label: 'Captures kept',
        help: 'How many captures are kept before older ones go (1 to 50): those of the windows you used least recently go first. Pinned captures are kept apart and never count.',
        kind: 'range',
        scope: 'shared',
        min: CAP_RING_MIN,
        max: CAP_RING_MAX,
        step: 1,
        unit: 'captures',
        read: (deps) => capMgr(deps)?.capRing.size ?? null,
        write: (deps, v) => {
          const m = capMgr(deps);
          if (typeof m?.setCaptureLimit !== 'function') return false;
          if (m.capRing.size === v) return true;
          return m.setCaptureLimit(v) === true;
        },
        applies: (deps) => (capMgr(deps) ? { applies: true } : { applies: false, reason: 'Not ready yet' }),
      },
    ];
  },
});
