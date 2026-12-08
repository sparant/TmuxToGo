// The terminal's settings (and its Scrollback section): who gets a click+drag and the scroll wheel (the shared
// store's `renderer` section, every browser on this tmux server), the prose switches, and on a
// Mac whether the left Option sends Alt (option-alt.js; this browser's local storage).
// The text's look (theme, size, weight, spacing, font) moved to the Appearance group
// (settings/appearance.js, item 345).
//
// The toolbar's "Mouse capture & text" menu changes them only through settings.set.
import { MOUSE_MODES, normalizeMouseMode } from '../mouse-mode.js';
import { proseMode, WEBGL_REASON } from '../prose-mode.js';
import { readWebgl } from './diagnostics.js';
import { defaultScrollMode } from '../scroll-default.js';
import { historyEntries, tmuxWatcher, REASON_RO, REASON_WAIT } from './tmux.js';
import { scrollbackHint, focusedWindow, windowTag, windowLimit, HISTORY_PRESETS, formatLines } from '../scrollback.js';
import { wording, foldMouse, mouseHelpFor, scrollHelpFor } from '../touch-wording.js';
import { leftOptionApplies, loadLeftOptionAlt, saveLeftOptionAlt } from '../option-alt.js';

// terminal-unit.js SCROLL_MODES (not importable here: it loads xterm); a test checks
// the two lists agree.
export const SCROLL_MODES = Object.freeze(['app', 'buffer', 'adaptive-mode', 'adaptive-probe']);
const normalizeScroll = (m) => (SCROLL_MODES.includes(m) ? m : defaultScrollMode());

// The wording comes from touch-wording.js, by the device's input: mouse speech on a desktop, touch
// speech (tap, swipe) on a touch screen or in the iPhone app. The values and ids are the same.
const optionList = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }));
export const MOUSE_OPTIONS = Object.freeze(optionList(wording('mouse').mouseOptions));
export const SCROLL_OPTIONS = Object.freeze(optionList(wording('mouse').scrollOptions));
const renderer = (deps) => deps?.stateStore?.section?.('renderer') || {};
const tbOf = (deps) => deps?.manager?.toolbar || null;
const mOf = (deps) => deps?.manager || null;
const info = (deps) => tbOf(deps)?.historyInfo || null;

export const readMouse = (deps) => normalizeMouseMode(renderer(deps).mouseMode);
export const readScroll = (deps) => normalizeScroll(renderer(deps).scrollMode);

export const terminalGroup = Object.freeze({
  id: 'terminal',
  label: 'Terminal',
  entries: (env = {}) => {
    const watch = tmuxWatcher(env);
    // The section's heading names the terminal it is about.
    const windowSection = (deps) => {
      const t = windowTag(focusedWindow(mOf(deps)));
      return `Scrollback \u2014 this terminal${t ? ` (${t})` : ''}`;
    };
    // Read live from tmux: polled while read, and asked again at once when the focused window
    // is not the one the last report was about (the focus moved while the settings are open).
    let askedFor = null;
    const watchWindow = (deps) => {
      watch(deps);
      const w = focusedWindow(mOf(deps));
      if (w && info(deps)?.windowId !== w.id && askedFor !== w.id) {
        askedFor = w.id;
        try { mOf(deps).requestHistoryInfo?.(); } catch { /* a request must not break a read */ }
      } else if (w && info(deps)?.windowId === w.id) askedFor = null;
    };
    const W = () => env.win ?? globalThis.window;
    // This browser's local storage (not the profile's look section): the keyboard is the device's.
    const localStore = () => {
      if (env.local !== undefined) return env.local;
      try { return globalThis.localStorage ?? null; } catch { return null; }
    };
    return [
      {
        id: 'terminal.mouseMode',
        label: () => wording().mouseLabel,
        // The selected value's own sentence, read each time the snapshot is built (item 352).
        help: (deps) => mouseHelpFor(readMouse(deps)),
        kind: 'choice',
        scope: 'shared',
        options: () => optionList(wording().mouseOptions),
        // On touch a stored auto+ reads as Auto (the same for a tap), never rewritten.
        read: (deps) => foldMouse(readMouse(deps)),
        write: (deps, v) => {
          if (readMouse(deps) === v || foldMouse(readMouse(deps)) === v) return true;
          const tb = tbOf(deps);
          if (typeof tb?.setMouseMode === 'function') { tb.setMouseMode(v); return readMouse(deps) === v; }
          return deps?.stateStore?.patchSection?.('renderer', { mouseMode: v }) === true;
        },
      },
      {
        id: 'terminal.scrollMode',
        label: () => wording().scrollLabel,
        help: (deps) => scrollHelpFor(readScroll(deps)),
        kind: 'choice',
        scope: 'shared',
        options: () => optionList(wording().scrollOptions),
        read: readScroll,
        write: (deps, v) => {
          if (readScroll(deps) === v) return true;
          const tb = tbOf(deps);
          if (typeof tb?.setScrollMode === 'function') { tb.setScrollMode(v); return readScroll(deps) === v; }
          return deps?.stateStore?.patchSection?.('renderer', { scrollMode: v }) === true;
        },
      },
      {
        // The one prose switch (items 278, 302; prose-mode.js): on by default.
        id: 'terminal.text',
        label: 'Prose text',
        help: 'On: prose (answers, messages, logs) is drawn in the system font, and monospace is kept where alignment matters: tables, boxes, columns, and applications set to Always monospace (Applications). Off: monospace everywhere. Every piece of text still starts on its column; copying is unchanged.',
        // The desktop's: the iPhone app has its own switch (the profile's proseText).
        present: () => !globalThis.webtmuxHost,
        kind: 'toggle',
        scope: 'device',
        read: () => (env.proseMode ?? proseMode).get() === 'smart',
        write: (deps, v) => {
          const pm = env.proseMode ?? proseMode;
          const want = v ? 'smart' : 'mono';
          if (pm.get() === want && !pm.overridden()) return true;
          const m = mOf(deps);
          if (typeof m?.setProseText === 'function') m.setProseText(want);
          else pm.set(want);
          return pm.get() === want;
        },
        applies: (deps) => (readWebgl(deps, W()) ? { applies: false, reason: WEBGL_REASON } : { applies: true }),
      },
      {
        // Settings > Applications (item 302, components/applications-panel.js): the desktop's
        // screen; the iPhone app draws its own from state.applications.
        id: 'terminal.applications',
        label: 'Applications…',
        help: 'The applications webtmux recognises and your own: how each is recognised, its sequence groups, suggestions, and whether it is always monospace.',
        present: () => !globalThis.webtmuxHost,
        kind: 'action',
        scope: 'shared',
        opensForm: true,
        run: (deps) => mOf(deps)?.openApplications?.() === true,
      },
      {
        // Markdown marks (item 278, prose-mode.js md(), prose-markdown.js): its own switch, so
        // it can go without turning Smart off.
        id: 'terminal.proseMarks',
        label: 'Markdown marks',
        help: 'With Prose text on: `code` in raw Markdown is drawn in the terminal font on a faint tint and **bold** in bold. The backticks and asterisks stay, dimmed; copying is unchanged.',
        present: () => !globalThis.webtmuxHost,
        kind: 'toggle',
        scope: 'device',
        read: () => (env.proseMode ?? proseMode).md(),
        write: (deps, v) => (env.proseMode ?? proseMode).setMd(!!v) === !!v,
        applies: (deps) => (readWebgl(deps, W()) ? { applies: false, reason: WEBGL_REASON }
          : (env.proseMode ?? proseMode).get() !== 'smart' ? { applies: false, reason: 'Only with Prose text on.' } : { applies: true }),
      },
      {
        // option-alt.js: on a Mac the left Option sends Alt (ESC + key), the right one keeps
        // composing. Only where Option composes and no native host supplies the keyboard; this
        // browser's choice (local storage), read by the key handler at each press.
        id: 'terminal.leftOptionAlt',
        label: 'Left Option sends Alt',
        help: 'Left Option + a key reaches the program as Alt + that key (Option+F is Esc f), for editors like micro and Emacs and the shell’s word keys. The right Option still types é, ü and the other accented characters.',
        present: () => (env.optionApplies ?? leftOptionApplies)(),
        kind: 'toggle',
        scope: 'device',
        read: () => loadLeftOptionAlt(localStore()),
        write: (deps, v) => {
          if (loadLeftOptionAlt(localStore()) === v) return true;
          return saveLeftOptionAlt(v, localStore()) && loadLeftOptionAlt(localStore()) === v;
        },
      },
      // SCROLLBACK, per terminal. tmux fixes a pane's history when the pane is made, so it is a
      // property of the tmux window the focused terminal shows: read live from tmux for that
      // window each time it is asked (never from a stored setting, a profile or the shared
      // state), and applied to that window by rebuilding its panes (confirmed first). tmux
      // itself keeps it: the panes' history-limit. Nothing here is stored by the app or the page.
      {
        id: 'terminal.scrollbackLines',
        section: windowSection,
        label: 'Lines this terminal keeps',
        help: (deps) => {
          const w = focusedWindow(mOf(deps));
          return `Only ${windowTag(w) || 'the focused window'}; other terminals keep their own. Choosing a size rebuilds its panes (the shells restart, the history is lost) after you confirm.`;
        },
        kind: 'choice',
        scope: 'tmux',
        symbol: 'clock.arrow.circlepath',
        opensForm: true,
        options: (deps) => {
          const cur = windowLimit(info(deps), focusedWindow(mOf(deps)));
          const list = HISTORY_PRESETS.map((n) => ({ value: n, label: `${formatLines(n)} lines` }));
          if (cur != null && !HISTORY_PRESETS.includes(cur)) list.push({ value: cur, label: `${formatLines(cur)} lines` });
          return list.sort((x, y) => x.value - y.value);
        },
        read: (deps) => { watchWindow(deps); return windowLimit(info(deps), focusedWindow(mOf(deps))); },
        write: (deps, v) => {
          const tb = tbOf(deps);
          if (typeof tb?.askWindowResize !== 'function') return false;
          return tb.askWindowResize(v) === true;
        },
        applies: (deps) => {
          if (mOf(deps)?.readOnly) return { applies: false, reason: REASON_RO };
          return windowLimit(info(deps), focusedWindow(mOf(deps))) != null ? { applies: true } : { applies: false, reason: REASON_WAIT };
        },
      },
      {
        id: 'terminal.scrollbackWindow',
        section: windowSection,
        label: 'How full it is, exact size, clear\u2026',
        help: (deps) => scrollbackHint(tbOf(deps)?.historyInfo),
        kind: 'action',
        scope: 'tmux',
        symbol: 'clock.arrow.circlepath',
        // The action shows a form of its own: a host closes its settings to let it show.
        opensForm: true,
        form: 'history',
        on: (deps) => !!tbOf(deps)?.historyOpen,
        run: (deps) => {
          const tb = tbOf(deps);
          if (typeof tb?._toggleHistoryMenu !== 'function') return false;
          // Alone, every other form closes first (one surface at a time).
          tb.closeToolForms?.('history');
          tb._toggleHistoryMenu();
          return true;
        },
      },
      ...historyEntries(env),
    ];
  },
});
