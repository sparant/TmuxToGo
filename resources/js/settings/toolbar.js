// The toolbar's settings (components/toolbar.js): how many recent tabs the strip
// keeps, their order, and how their labels read (the "Recent ▾" menu), the build chip (until now
// only the ⌃⌥B chord) and the save directory the save form asks for when tmuxtogo has
// none of its own. All in the shared store's `toolbar` section, every browser on this
// tmux server. The toolbar changes them only through settings.set; it re-reads them
// in its store subscription (and the SplitManager, which holds the strip, re-sizes it
// in its own).
import { RECENTS_MIN, RECENTS_MAX, PER_PAGE_MIN, PER_PAGE_MAX, recentsPrefs, recentsOrder, ORDER_STABLE, ORDER_RECENT } from '../recents-strip.js';
import { labelPrefs } from '../window-label.js';

const section = (deps) => deps?.stateStore?.section?.('toolbar') || {};
const patch = (deps, partial, same) => {
  if (same) return true;
  return deps?.stateStore?.patchSection?.('toolbar', partial) === true;
};

export const SAVE_DIR_MAX = 1024;
// Whether the strip pans (a touch screen or the native app) and so has pages. Without a
// manager (a unit test, a page not up yet) it fits, like a desktop.
const pans = (deps) => deps?.manager?.stripPans === true;
// Tabs kept (the stored field is recentMax) and tabs per page, from this view profile's
// blob; per page is 0 on a fitted strip. See recents-strip.js recentsPrefs.
export const readRecentMax = (deps) => recentsPrefs(section(deps), pans(deps)).kept;
export const readRecentPerPage = (deps) => recentsPrefs(section(deps), true).perPage;
// Stable (arranged by drag) or last used first; unset, last used where the strip pans.
export const readRecentOrder = (deps) => recentsOrder(section(deps), pans(deps));
export const readShowSession = (deps) => labelPrefs(section(deps)).showSession;
export const readTrimName = (deps) => labelPrefs(section(deps)).trimName;
export const readShowBuild = (deps) => section(deps).showBuild === true;
// The save directory is a fact about the machine tmux runs on, so it lives in the common
// blob (every view profile), section `save`, field `dir`.
const saveSection = (deps) => deps?.commonStore?.section?.('save') || {};
export const readSaveDir = (deps) => String(saveSection(deps).dir || '');

export const toolbarGroup = Object.freeze({
  id: 'toolbar',
  label: 'Toolbar',
  entries: () => [
    {
      id: 'toolbar.recentPerPage',
      label: 'Tabs per page',
      help: 'How many recent tabs are on screen at once; they share the strip\'s width.',
      kind: 'range',
      scope: 'shared',
      min: PER_PAGE_MIN,
      max: PER_PAGE_MAX,
      step: 1,
      unit: 'tabs',
      present: pans,
      read: readRecentPerPage,
      write: (deps, v) => {
        if (readRecentPerPage(deps) === v) return true;
        // Tabs kept is never fewer than a page: raising per page lifts it when it must.
        const kept = recentsPrefs({ ...section(deps), recentPerPage: v }, true).kept;
        const partial = { recentPerPage: v };
        if (kept !== readRecentMax(deps)) partial.recentMax = kept;
        return patch(deps, partial, false);
      },
    },
    {
      id: 'toolbar.recentMax',
      label: 'Tabs kept',
      help: (deps) => (pans(deps)
        ? 'How many recent windows keep a tab to pan through; the rest wait in line.'
        : 'How many recent windows get a tab; the rest wait in line.'),
      kind: 'range',
      scope: 'shared',
      min: (deps) => (pans(deps) ? readRecentPerPage(deps) : RECENTS_MIN),
      max: RECENTS_MAX,
      step: 1,
      unit: 'tabs',
      read: readRecentMax,
      write: (deps, v) => patch(deps, { recentMax: v }, readRecentMax(deps) === v),
    },
    {
      id: 'toolbar.recentOrder',
      label: 'Recent tabs order',
      help: 'Keep the order you arrange by dragging, or put the window you were last in first.',
      kind: 'choice',
      scope: 'shared',
      options: [{ value: ORDER_STABLE, label: 'Stable (drag to arrange)' }, { value: ORDER_RECENT, label: 'Last used first' }],
      read: readRecentOrder,
      write: (deps, v) => patch(deps, { recentOrder: v }, readRecentOrder(deps) === v),
    },
    {
      id: 'toolbar.recentShowSession',
      label: 'Show session in labels',
      help: 'In the recent tabs and the pinned tiles.',
      kind: 'toggle',
      scope: 'shared',
      read: readShowSession,
      write: (deps, v) => patch(deps, { recentShowSession: v }, readShowSession(deps) === v),
    },
    {
      id: 'toolbar.recentTrimName',
      label: 'Trim names to after the first space',
      help: 'In the recent tabs and the pinned tiles.',
      kind: 'toggle',
      scope: 'shared',
      read: readTrimName,
      write: (deps, v) => patch(deps, { recentTrimName: v }, readTrimName(deps) === v),
    },
    {
      id: 'toolbar.showBuild',
      label: 'Show the build chip',
      help: 'Which TmuxToGo build is running, for a bug report.',
      kind: 'toggle',
      scope: 'shared',
      read: readShowBuild,
      write: (deps, v) => patch(deps, { showBuild: v }, readShowBuild(deps) === v),
    },
    {
      id: 'toolbar.saveDir',
      label: 'Save directory',
      help: 'Where a relative save path lands, when TmuxToGo shares no directory with tmux (empty: ask).',
      kind: 'text',
      scope: 'shared',
      placeholder: '/data',
      maxLength: SAVE_DIR_MAX,
      read: readSaveDir,
      // The manager's setter also re-asks the server where a save would land.
      write: (deps, v) => {
        const dir = v.trim();
        if (readSaveDir(deps) === dir) return true;
        const m = deps?.manager;
        if (typeof m?.setSaveDir === 'function') { m.setSaveDir(dir); return readSaveDir(deps) === dir; }
        return deps?.commonStore?.patchSection?.('save', { dir }) === true;
      },
    },
  ],
});
