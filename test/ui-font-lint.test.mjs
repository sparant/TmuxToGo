// Font lint of the page (item 280). Run with:
//
//     node --test test/
//
// The user (2026-12-03): "the recents bar and sidebar seem ugly now — like they are using
// monospace fonts instead of system fonts for some reason. Is there a good reason for that?"
// There was none: the first toolbar commit gave the recents tabs a hard-coded Menlo stack, and
// ~40 copies spread from there to every menu, label and tile. index.html now defines the page's
// two fonts once, on :root:
//
//   --ttg-ui-font    names, labels, tabs, menus, buttons, headings, tooltips, durations
//   --ttg-code-font  only code-like or aligned content: shortcut keys, paths and command lines,
//                   captured and clipboard text, terminal text, the find field
//
// The rule this test holds: a page module (resources/js/*.js, resources/js/components/*.js,
// resources/js/settings/*.js) never writes a font stack of its own. A font or font-family
// declaration names one of the two variables (or inherit), and no string anywhere in the
// module is a stack ("…, monospace" / "…, sans-serif"). The only exceptions are the terminal's
// own internals, which hand a literal stack to xterm (a canvas/xterm option cannot name a CSS
// variable), each listed below with its reason. And --ttg-code-font is the terminal's default
// stack, font-family.js DEFAULT_STACK, so the two cannot drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STACK } from '../resources/js/font-family.js';

const here = dirname(fileURLToPath(import.meta.url));
const JS = join(here, '..', 'resources', 'js');
const INDEX = join(here, '..', 'resources', 'index.html');

// Terminal internals: they build the stack xterm draws in, or measure faces on a canvas.
const ALLOW = [
  { re: /^font-family\.js$/, why: 'owns the terminal stack (DEFAULT_STACK, FALLBACK_STACK) and measures candidate faces on a canvas' },
  { re: /^terminal-unit\.js$/, why: 'the live xterm: its fontFamily option is the terminal stack' },
  { re: /^reader-view\.js$/, why: 'the reader is an xterm drawn in the terminal stack' },
  { re: /^term-theme\.js$/, why: "the terminal's theme table, xterm options" },
  { re: /^prose-.*\.js$/, why: 'the prose font prototype (item 279) owns its own reading faces' },
];

// A family name a declaration must not spell out: generic families, the faces the page used,
// any quoted name.
const FAMILY = /(^|[\s,(])(monospace|sans-serif|serif|system-ui|ui-monospace|ui-sans-serif|-apple-system|BlinkMacSystemFont|Menlo|Monaco|Consolas|Arial|Helvetica|Roboto|SFMono-Regular)\b|["'][A-Z][\w ]*["']\s*(,|;|$)|Courier|Segoe|DejaVu/;
// A stack in any string: a font name (quoted, or a known family), then a comma, then a generic
// family. A sentence that merely says "…, monospace where alignment matters" is not a stack.
const STACK = /(["'][A-Z][\w ]*["']|\b(?:Menlo|Monaco|Consolas|Courier(?: New)?|Arial|Helvetica|Roboto|SFMono-Regular|system-ui|ui-monospace|BlinkMacSystemFont)|-apple-system)\s*,\s*(monospace|sans-serif|serif)\b/;

const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .split('\n').map((l) => l.replace(/(^|[^:\\'"`])\/\/.*$/, '$1')).join('\n');

// Literal font stacks in one module's source: [{ line, text }].
export function fontFindings(src) {
  const out = [];
  stripComments(src).split('\n').forEach((line, i) => {
    const decls = [
      ...line.matchAll(/\bfont(?:-family)?\s*:\s*([^;}]*)/g),                 // CSS, in a template or cssText
      ...line.matchAll(/\b(?:fontFamily|font)\s*[:=]\s*(['"`])(.*?)\1/g),        // a style object or .style.x =
    ].map((m) => m[m.length - 1]);
    const bad = decls.some((v) => FAMILY.test(v)) || STACK.test(line);
    if (bad) out.push({ line: i + 1, text: line.trim().slice(0, 160) });
  });
  return out;
}

const modules = () => {
  const list = [];
  for (const dir of ['', 'components', 'settings']) {
    for (const f of readdirSync(join(JS, dir)).filter((x) => x.endsWith('.js')).sort()) list.push({ name: dir ? `${dir}/${f}` : f, base: f, path: join(JS, dir, f) });
  }
  return list;
};

test('no page module writes a literal font stack: they name --ttg-ui-font or --ttg-code-font', () => {
  const found = [];
  for (const m of modules()) {
    if (!m.name.includes('/') && ALLOW.some((a) => a.re.test(m.base))) continue;
    for (const f of fontFindings(readFileSync(m.path, 'utf8'))) found.push(`${m.name}:${f.line}: ${f.text}`);
  }
  assert.deepEqual(found, [], `literal font stacks (name var(--ttg-ui-font) for names, labels, menus and buttons, var(--ttg-code-font) for code-like text; an xterm option imports the stack from font-family.js):\n  ${found.join('\n  ')}`);
});

test('every allow-list entry has a reason and names a module that exists (or a prototype pattern)', () => {
  const names = modules().map((m) => m.base);
  for (const a of ALLOW) {
    assert.ok(typeof a.why === 'string' && a.why.length >= 10, `allow entry ${a.re} has no reason`);
    assert.ok(/\.\*/.test(a.re.source) || names.some((n) => a.re.test(n)), `allow entry ${a.re} names no module`);
  }
});

test('index.html defines both fonts once on :root, --ttg-code-font is the terminal default stack, and writes no other stack', () => {
  const html = readFileSync(INDEX, 'utf8');
  const ui = [...html.matchAll(/--ttg-ui-font:\s*([^;]+);/g)];
  const code = [...html.matchAll(/--ttg-code-font:\s*([^;]+);/g)];
  assert.equal(ui.length, 1, '--ttg-ui-font is defined exactly once');
  assert.equal(code.length, 1, '--ttg-code-font is defined exactly once');
  assert.match(ui[0][1], /^-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif$/);
  assert.equal(code[0][1].trim(), DEFAULT_STACK, '--ttg-code-font must equal font-family.js DEFAULT_STACK');
  // The rest of the page: no stacks outside the two definitions and the bundled face's @font-face.
  const rest = html.replace(/@font-face\s*\{[^}]*\}/g, '').replace(/--ttg-(ui|code)-font:[^;]+;/g, '');
  const found = fontFindings(rest);
  assert.deepEqual(found, [], `literal font stacks in index.html: ${JSON.stringify(found)}`);
  assert.match(html, /body\s*\{[^}]*font-family:\s*var\(--ttg-ui-font\)/, 'the body draws in the UI font');
});

// ---- the lint fires (fixtures) ----------------------------------------------------------
test('fixture: a hard-coded monospace stack in a lit stylesheet is reported', () => {
  const bad = 'static styles = css`\n  .tab {\n    font-family: Menlo, Monaco, "Courier New", monospace;\n  }`;';
  assert.deepEqual(fontFindings(bad).map((f) => f.line), [3]);
});

test('fixture: the font shorthand, a style object, an assigned style and a stack constant are each reported', () => {
  assert.equal(fontFindings("el.style.cssText = 'font:10px monospace;color:#ccc';").length, 1);
  assert.equal(fontFindings("Object.assign(b.style, { font: '600 14px/1.2 system-ui, -apple-system, sans-serif' });").length, 1);
  assert.equal(fontFindings("pre.style.fontFamily = 'Menlo';").length, 1);
  assert.equal(fontFindings("export const TILE_FONT = 'Menlo, Monaco, \"Courier New\", monospace';").length, 1);
  assert.equal(fontFindings('  font: 15px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;').length, 1);
});

test('fixture: a sentence that mentions a generic family is not a stack (item 278 help text)', () => {
  assert.equal(fontFindings("help: 'Prose in the system font, monospace where alignment matters; or every line monospace.',").length, 0);
  assert.equal(fontFindings("desc: 'Text — switch between Monospace and Smart (prose in the system font, monospace where alignment matters)'").length, 0);
});

test('fixture: the two variables, inherit, an interpolated constant and comments are not reported', () => {
  const good = [
    '    font-family: var(--ttg-ui-font);',
    '    font: 13px/1.45 var(--ttg-code-font);',
    '    font: inherit; font-size: 12px;',
    '    :host([compact-tiles]) .plabel { font-family: ${unsafeCSS(TILE_FONT)}; }',
    "      fontFamily: FALLBACK_STACK,",
    "    Object.assign(s, { font: '11px/1.3 var(--ttg-ui-font)' });",
    '    /* was font-family: Menlo, Monaco, monospace; */',
    '    // font: 12px Menlo, monospace',
    "  const name = f === 'ui-monospace' ? 'SF Mono' : f;",
  ].join('\n');
  assert.deepEqual(fontFindings(good), []);
});
