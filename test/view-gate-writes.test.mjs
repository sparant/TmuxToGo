// The page never opens or closes the windows sidebar by writing `collapsed` itself where a
// native host's view may decide it (worklist item 177): the person's close and open go through
// the sidebar's dismissPanel / revealPanel / toggleCollapsed, which the view gate turns into the
// app's intents (view-gate.js), and the bridge's own applying runs inside gate.run
// (host-bridge.js). A close written directly was undone by the app's next view: the Windows
// sidebar came back after a pick (Find raised the keyboard, a new view) and flashed on a
// terminal tap. Every other write carries a `// view-gate:` comment saying why it may stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../resources/js/', import.meta.url));
const APPLIER = new Set(['host-bridge.js']);   // applies the view inside gate.run

function files(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== 'vendor') out.push(...files(p)); } else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

// A write of the sidebar's `collapsed`: `this.collapsed =` inside sidebar.js, or
// `<sb|sidebar|host>.collapsed =` anywhere (sidebar-copy's host is the sidebar).
export function sidebarWrites(name, src) {
  const out = [];
  src.split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    const own = name.endsWith('components/sidebar.js') && /\bthis\.collapsed\s*=(?!=)/.test(code);
    const other = /\b(?:sb|sidebar|host)\.collapsed\s*=(?!=)/.test(code);
    if ((own || other) && !/\/\/ view-gate: /.test(line)) out.push(`${name}:${i + 1}: ${line.trim()}`);
  });
  return out;
}

test('the guard fires on a direct write and stays quiet on a gated method or a marked one', () => {
  assert.equal(sidebarWrites('components/sidebar.js', '    this.collapsed = true;').length, 1);
  assert.equal(sidebarWrites('split-manager.js', '    if (x) sb.collapsed = true;').length, 1);
  assert.equal(sidebarWrites('components/sidebar-copy.js', '      this.host.collapsed = true;').length, 1);
  assert.equal(sidebarWrites('components/sidebar.js', '    this.collapsed = true;   // view-gate: dismissPanel is gated').length, 0);
  assert.equal(sidebarWrites('split-manager.js', '    sb.dismissPanel();').length, 0);
  assert.equal(sidebarWrites('split-manager.js', '    if (sb.collapsed === true) x();').length, 0);
  assert.equal(sidebarWrites('split-manager.js', '    this.toolbar.collapsed = !!this.sidebar?.collapsed;').length, 0);
});

test('no page module opens or closes the sidebar outside the gate', () => {
  const found = [];
  for (const p of files(ROOT)) {
    const name = relative(ROOT, p).split('\\').join('/');
    if (APPLIER.has(name)) continue;
    found.push(...sidebarWrites(name, readFileSync(p, 'utf8')));
  }
  assert.deepEqual(found, [], 'use sidebar.dismissPanel() / revealPanel() (gated), or say why with // view-gate:');
});

test('Exposé tells a host of a pick made in the panel region, on every pick path (item 226)', () => {
  const src = readFileSync(join(ROOT, 'components/expose-overlay.js'), 'utf8');
  const body = src.slice(src.indexOf('  _selectWindow('), src.indexOf('// ---- scrubbing the compact tiles'));
  assert.equal((body.match(/this\.regionPicked\(\)/g) || []).length, 2);
});
