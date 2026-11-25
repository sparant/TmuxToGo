// tmux's own options, as the toolbar's status menu ("tmux settings:") and the
// scrollback form's "New windows" rows show them: the status line, a program's
// copy to this browser's clipboard (`set-clipboard`) and the rename hook. The history
// limit new windows get (`set-option -g history-limit`) and the action that also writes
// it into the tmux config file are `historyEntries`, listed under Terminal > Scrollback.
// All scope `tmux`: one answer for the whole tmux server.
//
// They are not stored by the page: it asks tmux and draws the reply. So a writer
// answers true when the command was SENT (manager.setTmuxStatusBar …), and the
// value — and the `settings` push — changes when tmux replies (the toolbar's
// tmuxSettings / historyInfo, whose re-render the registry hears of). A change tmux
// refuses leaves the old value. While a reply is awaited the entries do not apply
// ("Waiting for tmux"), so a second change cannot race the first; on a read-only
// server they do not apply either.
//
// tmux tells nobody when an option changes, so while something reads these entries
// (a host's snapshot; never in a plain browser) the page asks tmux again every
// TMUX_POLL_MS, as the status menu asks on every open.
import { HISTORY_MIN, HISTORY_MAX } from '../scrollback.js';

export const NEW_WINDOWS = 'New windows (tmux\u2019s own setting, not this terminal\u2019s)';
export const TMUX_POLL_MS = 5000;
export const REASON_WAIT = 'Waiting for tmux';
export const REASON_RO = 'Read-only server';
export const REASON_NO_HOOK = 'No rename command is set up yet';

const tbOf = (deps) => deps?.manager?.toolbar || null;
const mOf = (deps) => deps?.manager || null;
const set = (deps) => tbOf(deps)?.tmuxSettings || null;
const info = (deps) => tbOf(deps)?.historyInfo || null;

// Ask tmux now if nothing is known yet, and keep asking while something reads (one
// watcher per group that reads tmux: this one and the terminal's Scrollback section).
let sharedWatch = null;
export function tmuxWatcher(env = {}) {
  if (env.watch) return env.watch;
  // In the page the two groups share one watcher (one poll); a test's env makes its own.
  const prod = !env.setInterval && !env.doc;
  if (prod && sharedWatch) return sharedWatch;
  const w = makeWatcher(env);
  if (prod) sharedWatch = w;
  return w;
}
function makeWatcher(env) {
  // (unref'd where there is such a thing — node — so a read never keeps a process up)
  const every = env.setInterval ?? ((fn, ms) => { const t = globalThis.setInterval?.(fn, ms); t?.unref?.(); return t; });
  const hidden = () => !!(env.doc ?? globalThis.document)?.hidden;
  const watched = new WeakSet();   // the managers being polled
  const ask = (m) => {
    try { m.requestTmuxSettings?.(); m.requestHistoryInfo?.(); } catch { /* a request must not break a read */ }
  };
  return (deps) => {
    const m = mOf(deps);
    if (!m || !tbOf(deps)) return;
    if (!watched.has(m)) {
      watched.add(m);
      every(() => { if (!hidden()) ask(m); }, TMUX_POLL_MS);
      ask(m);
    }
  };
}

// The history limit new windows get, and writing it into the tmux config: Settings >
// Terminal > Scrollback (settings/terminal.js lists them, under `terminal.`).
export function historyEntries(env = {}) {
  const watch = tmuxWatcher(env);
  const historyApplies = (deps) => {
    if (mOf(deps)?.readOnly) return { applies: false, reason: REASON_RO };
    return info(deps) ? { applies: true } : { applies: false, reason: REASON_WAIT };
  };
  // A history action is sent when the toolbar shows its pending line.
  const sentHistory = (deps) => tbOf(deps)?.historyStatus?.state === 'saving';
  return [
      {
        id: 'terminal.historyLimit',
        label: 'New windows start with',
        help: 'Lines of scrollback every new window keeps, in any terminal, from now on (tmux\u2019s own history-limit). Windows that exist keep theirs.',
        kind: 'range',
        scope: 'tmux',
        section: NEW_WINDOWS,
        min: HISTORY_MIN,
        max: HISTORY_MAX,
        step: 1,
        unit: 'lines',
        read: (deps) => { watch(deps); const i = info(deps); return i && Number.isFinite(i.global) ? i.global : null; },
        write: (deps, v) => {
          if (info(deps)?.global === v) return true;
          const m = mOf(deps);
          if (typeof m?.setDefaultHistoryLimit !== 'function') return false;
          m.setDefaultHistoryLimit(v);
          return sentHistory(deps);
        },
        applies: historyApplies,
      },
      {
        id: 'terminal.persistHistory',
        label: 'Save \u201cNew windows start with\u201d for future tmux servers',
        help: 'Writes set -g history-limit into the tmux config file.',
        kind: 'action',
        scope: 'tmux',
        section: NEW_WINDOWS,
        applies: historyApplies,
        // The page's form passes the number typed there (ctx.limit); a host saves the
        // default in force.
        run: (deps, _value, ctx) => {
          const m = mOf(deps);
          const limit = Number.isFinite(ctx?.limit) ? ctx.limit : info(deps)?.global;
          if (typeof m?.persistDefaultHistoryLimit !== 'function' || !Number.isFinite(limit)) return false;
          m.persistDefaultHistoryLimit(limit);
          return sentHistory(deps);
        },
      },
  ];
}

export const tmuxGroup = Object.freeze({
  id: 'tmux',
  label: 'tmux',
  entries: (env = {}) => {
    const watch = tmuxWatcher(env);
    const readSetting = (key) => (deps) => {
      watch(deps);
      const s = set(deps);
      return s ? !!s[key] : null;
    };
    const applies = (extra) => (deps) => {
      if (mOf(deps)?.readOnly) return { applies: false, reason: REASON_RO };
      const tb = tbOf(deps);
      if (!set(deps) || tb?.tmuxSettingsBusy) return { applies: false, reason: REASON_WAIT };
      return extra ? extra(deps) : { applies: true };
    };
    // Send, and say whether it went: the setter marks the toolbar busy until the
    // reply, and clears the mark itself when the send was refused.
    const send = (deps, method, v) => {
      const m = mOf(deps);
      if (typeof m?.[method] !== 'function') return false;
      m[method](v);
      return tbOf(deps)?.tmuxSettingsBusy === true;
    };
    const toggle = (id, key, method, label, help, extra) => ({
      id, label, help, kind: 'toggle', scope: 'tmux',
      read: readSetting(key),
      write: (deps, v) => (set(deps) && !!set(deps)[key] === v ? true : send(deps, method, v)),
      applies: applies(extra),
    });
    return [
      toggle('tmux.statusLine', 'on', 'setTmuxStatusBar', 'tmux status line',
        "tmux's own bar at the foot of each window. Changes the tmux server: every client attached to it, a terminal included."),
      toggle('tmux.clipboard', 'clipboardOn', 'setTmuxClipboard', 'Copy from a program to this browser',
        "Let a program in a pane put text on this browser's clipboard (tmux set-clipboard). Changes the tmux server: every client attached to it."),
      toggle('tmux.renameForward', 'renameOn', 'setTmuxRenameForward', 'Run a command when a window is renamed',
        "tmux's after-rename-window hook: renaming a window that opted in also runs its command. Changes the tmux server: every client attached to it. Which windows opted in is listed in the desktop status menu.",
        (deps) => (set(deps)?.renameOn || set(deps)?.renameSaved ? { applies: true } : { applies: false, reason: REASON_NO_HOOK })),
    ];
  },
});
