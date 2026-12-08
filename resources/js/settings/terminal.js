// The terminal's settings (and its Scrollback section): who gets a click+drag and the scroll wheel (the shared
// store's `renderer` section, every browser on this tmux server), and how this
// view profile draws the text — theme, size, weight, letter spacing, font (the
// profile's `look` section through look-storage.js: font-size.js for why) — plus the WebGL renderer (shared; read once
// when a terminal starts, so it takes effect on reload; it had no control before), and on a
// Mac whether the left Option sends Alt (option-alt.js; this browser's local storage).
//
// The toolbar's "Mouse capture & text" menu changes them only through settings.set.
// The writers use the existing setters (the focused view's setMouseMode and
// setScrollMode through the toolbar; the SplitManager's setFontSize, setTermTheme,
// setFontWeight, setLetterSpacing, setFontFamily), which apply the change to every
// view and call settings.notify() for the local-storage values.
//
// The font list is what this browser has installed (the toolbar's probe, started on
// the first read): a choice of Default, System, each installed monospaced face, and
// Other\u2026 (always offered; a sub-control, `terminal.fontCustom`, then names any face).
import { MOUSE_MODES, normalizeMouseMode } from '../mouse-mode.js';
import {
  FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_DEFAULT, loadFontSize,
} from '../font-size.js';
import {
  THEMES, DARK_THEMES, LIGHT_THEMES, APPEARANCES, APPEARANCE_LABELS, loadAppearance, getHostAppearance, loadDarkTheme, loadLightTheme, WEIGHTS, loadWeight, SPACING_MIN, SPACING_MAX, SPACING_STEP, loadSpacing,
} from '../term-theme.js';
import { CANDIDATE_FACES, loadFontFamily } from '../font-family.js';
import { lookStorage } from '../look-storage.js';
import { proseMode, WEBGL_REASON } from '../prose-mode.js';
import { defaultScrollMode } from '../scroll-default.js';
import { historyEntries, tmuxWatcher, REASON_RO, REASON_WAIT } from './tmux.js';
import { scrollbackHint, focusedWindow, windowTag, windowLimit, HISTORY_PRESETS, formatLines } from '../scrollback.js';
import { leftOptionApplies, loadLeftOptionAlt, saveLeftOptionAlt } from '../option-alt.js';

// terminal-unit.js SCROLL_MODES (not importable here: it loads xterm); a test checks
// the two lists agree.
export const SCROLL_MODES = Object.freeze(['app', 'buffer', 'adaptive-mode', 'adaptive-probe']);
const normalizeScroll = (m) => (SCROLL_MODES.includes(m) ? m : defaultScrollMode());

export const MOUSE_OPTIONS = Object.freeze([
  { value: 'app', label: 'The program' },
  { value: 'buffer', label: 'Select text' },
  { value: 'adaptive-mode', label: 'Auto' },
  { value: 'adaptive-probe', label: 'Auto+ (a drag selects)' },
]);
export const SCROLL_OPTIONS = Object.freeze([
  { value: 'app', label: 'The program' },
  { value: 'buffer', label: 'tmux history' },
  { value: 'adaptive-mode', label: 'Auto' },
  { value: 'adaptive-probe', label: 'Auto+ (tries the program first)' },
]);
export const FONT_DEFAULT = '';
export const FONT_SYSTEM = 'system';
export const FONT_OTHER = 'custom';
export const FONT_NAME_MAX = 80;   // font-family.js normalizeFontChoice's limit

const renderer = (deps) => deps?.stateStore?.section?.('renderer') || {};
const tbOf = (deps) => deps?.manager?.toolbar || null;
const mOf = (deps) => deps?.manager || null;
const info = (deps) => tbOf(deps)?.historyInfo || null;

export const readMouse = (deps) => normalizeMouseMode(renderer(deps).mouseMode);
export const readScroll = (deps) => normalizeScroll(renderer(deps).scrollMode);
export const readWebgl = (deps, win) => (renderer(deps).webgl === undefined ? win?.webtmux_webgl === true : renderer(deps).webgl === true);

// The installed monospaced faces the toolbar's probe found (none until it has run).
export function installedFaces(probe) {
  const P = probe || {};
  return CANDIDATE_FACES.filter((f) => P[f]?.installed && P[f]?.mono);
}

export const terminalGroup = Object.freeze({
  id: 'terminal',
  label: 'Terminal',
  entries: (env = {}) => {
    const storage = () => env.storage ?? lookStorage;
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
    const faces = (deps) => {
      const tb = tbOf(deps);
      try { tb?._probeFonts?.(); } catch { /* a probe must not break a read */ }
      return installedFaces(tb?.fontProbe);
    };
    const fontNow = () => loadFontFamily(storage()) || '';
    // "Other…" chosen in the Font list (or a name typed in its sub-control): the name field stays
    // up while it is typed, even for an empty name or one that happens to be a listed face.
    let otherChosen = false;
    const readFamily = (deps) => {
      const c = fontNow();
      if (otherChosen) return FONT_OTHER;
      if (c === FONT_DEFAULT || c === FONT_SYSTEM || faces(deps).includes(c)) return c;
      return FONT_OTHER;
    };
    // Through the manager's setter (every view, and the toolbar's copy), else storage.
    const setFont = (deps, c) => {
      const m = mOf(deps);
      if (typeof m?.setFontFamily !== 'function') return false;
      m.setFontFamily(c);
      return fontNow() === c;
    };
    return [
      {
        id: 'terminal.mouseMode',
        label: 'Click and drag goes to',
        help: 'Who gets a click and a drag in a terminal: the program, a text selection, or either by what the program asked for.',
        kind: 'choice',
        scope: 'shared',
        options: MOUSE_OPTIONS.map((o) => ({ ...o })),
        read: readMouse,
        write: (deps, v) => {
          if (readMouse(deps) === v) return true;
          const tb = tbOf(deps);
          if (typeof tb?.setMouseMode === 'function') { tb.setMouseMode(v); return readMouse(deps) === v; }
          return deps?.stateStore?.patchSection?.('renderer', { mouseMode: v }) === true;
        },
      },
      {
        id: 'terminal.scrollMode',
        label: 'Scroll wheel goes to',
        help: "The program, tmux's history (copy mode), or either by what the program asked for.",
        kind: 'choice',
        scope: 'shared',
        options: SCROLL_OPTIONS.map((o) => ({ ...o })),
        read: readScroll,
        write: (deps, v) => {
          if (readScroll(deps) === v) return true;
          const tb = tbOf(deps);
          if (typeof tb?.setScrollMode === 'function') { tb.setScrollMode(v); return readScroll(deps) === v; }
          return deps?.stateStore?.patchSection?.('renderer', { scrollMode: v }) === true;
        },
      },
      {
        id: 'terminal.appearance',
        label: 'Appearance',
        help: 'Always dark, always light, or follow your device’s setting.',
        // Not offered where the host app itself sets it (the iPhone app sends an appearance).
        present: () => getHostAppearance() === null,
        kind: 'choice',
        scope: 'device',
        options: APPEARANCES.map((a) => ({ value: a, label: APPEARANCE_LABELS[a] })),
        read: () => loadAppearance(storage()),
        write: (deps, v) => {
          if (loadAppearance(storage()) === v) return true;
          const m = mOf(deps);
          if (typeof m?.setAppearance !== 'function') return false;
          m.setAppearance(v);
          return loadAppearance(storage()) === v;
        },
      },
      {
        id: 'terminal.darkTheme',
        label: 'Dark theme',
        help: 'Used while the appearance is dark.',
        kind: 'choice',
        scope: 'device',
        options: DARK_THEMES.map((t) => ({ value: t, label: THEMES[t].name })),
        read: () => loadDarkTheme(storage()),
        write: (deps, v) => {
          if (loadDarkTheme(storage()) === v) return true;
          const m = mOf(deps);
          if (typeof m?.setTermTheme !== 'function') return false;
          m.setTermTheme(v);
          return loadDarkTheme(storage()) === v;
        },
      },
      {
        id: 'terminal.lightTheme',
        label: 'Light theme',
        help: 'Used while the appearance is light.',
        kind: 'choice',
        scope: 'device',
        options: LIGHT_THEMES.map((t) => ({ value: t, label: THEMES[t].name })),
        read: () => loadLightTheme(storage()),
        write: (deps, v) => {
          if (loadLightTheme(storage()) === v) return true;
          const m = mOf(deps);
          if (typeof m?.setTermTheme !== 'function') return false;
          m.setTermTheme(v);
          return loadLightTheme(storage()) === v;
        },
      },
      {
        id: 'terminal.fontSize',
        label: 'Text size',
        help: 'Every view of this profile. Smaller text fits more columns.',
        kind: 'range',
        scope: 'device',
        min: FONT_SIZE_MIN,
        max: FONT_SIZE_MAX,
        step: 1,
        unit: 'px',
        read: () => loadFontSize(storage()) ?? FONT_SIZE_DEFAULT,
        write: (deps, v) => {
          const m = mOf(deps);
          if (typeof m?.setFontSize !== 'function') return false;
          if ((loadFontSize(storage()) ?? null) === v) return true;
          m.setFontSize(v);
          return loadFontSize(storage()) === v;
        },
      },
      {
        id: 'terminal.fontWeight',
        label: 'Text weight',
        kind: 'choice',
        scope: 'device',
        options: [{ value: 'regular', label: 'Regular' }, { value: 'light', label: 'Light' }].filter((o) => o.value in WEIGHTS),
        read: () => loadWeight(storage()),
        write: (deps, v) => {
          if (loadWeight(storage()) === v) return true;
          const m = mOf(deps);
          if (typeof m?.setFontWeight !== 'function') return false;
          m.setFontWeight(v);
          return loadWeight(storage()) === v;
        },
      },
      {
        id: 'terminal.letterSpacing',
        label: 'Letter spacing',
        help: 'Extra pixels between characters. Wider cells fit fewer columns.',
        kind: 'range',
        scope: 'device',
        min: SPACING_MIN,
        max: SPACING_MAX,
        step: SPACING_STEP,
        unit: 'px',
        read: () => loadSpacing(storage()),
        write: (deps, v) => {
          if (loadSpacing(storage()) === v) return true;
          const m = mOf(deps);
          if (typeof m?.setLetterSpacing !== 'function') return false;
          m.setLetterSpacing(v);
          return loadSpacing(storage()) === v;
        },
      },
      {
        id: 'terminal.fontFamily',
        label: 'Font',
        help: 'Only fonts installed in this browser are listed; a glyph a font lacks still comes from the fallback list.',
        kind: 'choice',
        scope: 'device',
        options: (deps) => {
          const list = [{ value: FONT_DEFAULT, label: 'Default' }, { value: FONT_SYSTEM, label: 'System terminal font' },
            ...faces(deps).map((f) => ({ value: f, label: f }))];
          list.push({ value: FONT_OTHER, label: 'Other\u2026' });
          return list;
        },
        read: readFamily,
        // Other… keeps the face in use and shows the name field under this row
        // (terminal.fontCustom); any other choice hides it.
        write: (deps, v) => {
          if (v === FONT_OTHER) { otherChosen = true; return true; }
          otherChosen = false;
          if (fontNow() === v) return true;
          return setFont(deps, v);
        },
      },
      {
        id: 'terminal.fontCustom',
        label: 'Font name',
        help: 'The name of any font installed on this device',
        kind: 'text',
        scope: 'device',
        // A sub-control of Font: listed (indented under it) only while Other… is the choice.
        parent: 'terminal.fontFamily',
        visibleWhen: (deps) => readFamily(deps) === FONT_OTHER,
        placeholder: 'another installed font…',
        maxLength: FONT_NAME_MAX,
        read: (deps) => (readFamily(deps) === FONT_OTHER ? fontNow() : ''),
        write: (deps, v) => {
          const name = v.trim();
          otherChosen = true;
          if (fontNow() === name) return true;
          return setFont(deps, name);
        },
      },
      {
        id: 'terminal.webgl',
        label: 'WebGL renderer',
        help: 'Draws the terminal on the graphics chip instead of as page text: smoother scrolling and less CPU work with big windows, many split views or fast output (builds, logs). Off by default because it cannot borrow symbols from other fonts, so some characters (●, ⎿, ✓, box lines) may show as empty boxes unless your terminal font has them. Takes effect when the page reloads.',
        kind: 'toggle',
        scope: 'shared',
        read: (deps) => readWebgl(deps, W()),
        write: (deps, v) => {
          if (renderer(deps).webgl === v) return true;
          return deps?.stateStore?.patchSection?.('renderer', { webgl: v }) === true;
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
