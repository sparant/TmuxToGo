// The page's chrome font, for a lit component's `static styles` (item 280).
//
// index.html defines the page's two fonts once on :root: --ttg-ui-font (names, labels, tabs,
// menus, buttons, headings, tooltips, durations) and --ttg-code-font (only code-like or aligned
// text: shortcut keys, paths and command lines, captured and clipboard text, terminal text).
// test/ui-font-lint.test.mjs fails a literal stack in any page module.
//
// A shadow root inherits the body's font, but its form controls do not: the browser gives a
// <button>, <input>, <select> or <textarea> its own control font (Arial in Chromium on Linux),
// which is what the Windows sidebar's window and session rows, all <button>s, drew in before
// this. So each component takes the UI font on its host and lets its controls inherit it; a
// control that shows code-like text (the find field, a command editor) names --ttg-code-font in
// its own, more specific rule. A <kbd> (a shortcut key) is code-like: the browser's own
// `monospace` becomes the code font. screenshots/harness/verify-ui-font.js checks what renders.
import { css } from 'lit';

export const UI_FONT_CSS = css`
  :host { font-family: var(--ttg-ui-font); }
  button, input, select, textarea { font-family: inherit; }
  kbd { font-family: var(--ttg-code-font); }
`;
