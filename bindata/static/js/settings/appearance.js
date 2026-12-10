// The Appearance group (item 345, user 2026-12-08: "might as well just move all of these to
// appearance. Then appearance can have theme section and terminal section"): the Theme section
// (appearance dark/light/system, the dark and light themes) and the Terminal section (text
// size, weight, letter spacing, font and its Font name sub-control) and, first of them, the
// Prose text master switch (item 353; it was in the Terminal group). They were the Terminal
// group's; their ids and storage keys are unchanged (`idFrom: 'terminal'`: the registry lets an
// entry keep the id prefix it was stored and looked up under), only the group moved.
//
// The writers use the SplitManager's setters (setFontSize, setTermTheme, setAppearance,
// setFontWeight, setLetterSpacing, setFontFamily), which apply the change to every view and
// call settings.notify() for the local-storage values (the profile's `look` section through
// look-storage.js: font-size.js for why).
//
// The font list is what this browser has installed (the toolbar's probe, started on the
// first read): a choice of Default, System, each installed monospaced face, and
// Other\u2026 (always offered; a sub-control, `terminal.fontCustom`, then names any face).
import {
  FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_DEFAULT, loadFontSize,
} from '../font-size.js';
import {
  THEMES, DARK_THEMES, LIGHT_THEMES, APPEARANCES, APPEARANCE_LABELS, loadAppearance, getHostAppearance, loadDarkTheme, loadLightTheme, WEIGHTS, loadWeight, SPACING_MIN, SPACING_MAX, SPACING_STEP, loadSpacing,
} from '../term-theme.js';
import { CANDIDATE_FACES, loadFontFamily } from '../font-family.js';
import { lookStorage } from '../look-storage.js';
import { proseMode, WEBGL_REASON } from '../prose-mode.js';
import { readWebgl } from './diagnostics.js';

export const FONT_DEFAULT = '';
export const FONT_SYSTEM = 'system';
export const FONT_OTHER = 'custom';
export const FONT_NAME_MAX = 80;   // font-family.js normalizeFontChoice's limit

const tbOf = (deps) => deps?.manager?.toolbar || null;
const mOf = (deps) => deps?.manager || null;

// The installed monospaced faces the toolbar's probe found (none until it has run).
export function installedFaces(probe) {
  const P = probe || {};
  return CANDIDATE_FACES.filter((f) => P[f]?.installed && P[f]?.mono);
}

export const appearanceGroup = Object.freeze({
  id: 'appearance',
  label: 'Appearance',
  entries: (env = {}) => {
    const storage = () => env.storage ?? lookStorage;
    const W = () => env.win ?? globalThis.window;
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
        id: 'terminal.appearance',
        idFrom: 'terminal',
        section: 'Theme',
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
        idFrom: 'terminal',
        section: 'Theme',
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
        idFrom: 'terminal',
        section: 'Theme',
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
        // The one prose switch (items 278, 302, 353; prose-mode.js): on by default. The master switch,
        // shown in Appearance > Terminal (idFrom keeps its id and storage).
        id: 'terminal.text',
        idFrom: 'terminal',
        section: 'Terminal',
        label: 'Prose text',
        help: "Draws sentences, such as answers and messages, in an easier-to-read font; tables, boxes, columns and code stay monospace so they line up. This is the master switch. Off: everything is monospace, whatever an application says. On: each application can choose for itself. Under Applications, open an application and set its text to Follow the Prose text switch or Always monospace; an application's own choice wins for that application. Copying is unchanged.",
        // The desktop's: the iPhone app has its own switch (the profile's proseText).
        present: () => !globalThis.tmuxToGoHost,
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
        id: 'terminal.fontSize',
        idFrom: 'terminal',
        section: 'Terminal',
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
        idFrom: 'terminal',
        section: 'Terminal',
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
        idFrom: 'terminal',
        section: 'Terminal',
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
        idFrom: 'terminal',
        section: 'Terminal',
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
        idFrom: 'terminal',
        section: 'Terminal',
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
    ];
  },
});
