// The toolbar's settings (components/toolbar.js): how many recent tabs the strip
// keeps and how their labels read (the "Recent ▾" menu), the build chip (until now
// only the ⌃⌥B chord) and the save directory the save form asks for when webtmux has
// none of its own. All in the shared store's `toolbar` section, every browser on this
// tmux server. The toolbar changes them only through settings.set; it re-reads them
// in its store subscription (and the SplitManager, which holds the strip, re-sizes it
// in its own).
import { RECENTS_MIN, RECENTS_MAX, clampRecentsMax } from '../recents-strip.js';
import { labelPrefs } from '../window-label.js';

const section = (deps) => deps?.stateStore?.section?.('toolbar') || {};
const patch = (deps, partial, same) => {
  if (same) return true;
  return deps?.stateStore?.patchSection?.('toolbar', partial) === true;
};

export const SAVE_DIR_MAX = 1024;
export const readRecentMax = (deps) => clampRecentsMax(section(deps).recentMax);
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
      id: 'toolbar.recentMax',
      label: 'Recent tabs kept',
      help: 'How many recent windows get a tab; the rest wait in line.',
      kind: 'range',
      scope: 'shared',
      min: RECENTS_MIN,
      max: RECENTS_MAX,
      step: 1,
      unit: 'tabs',
      read: readRecentMax,
      write: (deps, v) => patch(deps, { recentMax: v }, readRecentMax(deps) === v),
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
      help: 'Which webtmux build is running, for a bug report.',
      kind: 'toggle',
      scope: 'shared',
      read: readShowBuild,
      write: (deps, v) => patch(deps, { showBuild: v }, readShowBuild(deps) === v),
    },
    {
      id: 'toolbar.saveDir',
      label: 'Save directory',
      help: 'Where a relative save path lands, when webtmux shares no directory with tmux (empty: ask).',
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
