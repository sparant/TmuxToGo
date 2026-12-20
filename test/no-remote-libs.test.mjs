// The interface's libraries are bundled in resources/vendor (scripts/vendor-libs.sh),
// so loading it never needs the public internet. This fails if a remote script,
// stylesheet, import or importmap target comes back anywhere in the served files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
// Hosts still allowed to load code. None: every library is served from vendor/.
const ALLOWED = [];

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const served = [];
for (const base of ['resources', 'bindata/static']) {
  for (const f of files(join(root, base))) {
    if (/\.(js|css|html)$/.test(f) && !f.includes('/licenses/')) served.push(f);
  }
}

test('no library is loaded from a CDN', () => {
  for (const f of served) {
    const t = readFileSync(f, 'utf8');
    assert.doesNotMatch(t, /cdn\.jsdelivr|unpkg\.com/, f);
  }
});

test('no remote script, style, import or importmap target outside the allow-list', () => {
  const bad = [];
  const patterns = [
    /<script[^>]*\ssrc=["'](https?:)?\/\/[^"']+/g,
    /<link[^>]*\shref=["'](https?:)?\/\/[^"']+/g,
    /@import\s+(url\()?["']?(https?:)?\/\/[^"')\s]+/g,
    /\bimport\s*\(\s*["'](https?:)?\/\/[^"']+/g,
    /\bfrom\s+["']https?:\/\/[^"']+/g,
    /"[^"\s]+"\s*:\s*"https?:\/\/[^"]+"/g, // importmap entry
  ];
  for (const f of served) {
    const t = readFileSync(f, 'utf8');
    for (const re of patterns) for (const m of t.match(re) ?? []) {
      if (!ALLOWED.some((a) => m.includes(a))) bad.push(`${f}: ${m}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('every importmap target exists in vendor/ and is committed in both trees', () => {
  const html = readFileSync(join(root, 'resources/index.html'), 'utf8');
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  // `{{ .assets }}` is the build's cached path the server fills in (server/assets.go): the
  // file is the same one under vendor/.
  for (const [spec, t] of Object.entries(map)) {
    assert.match(t, /^\{\{ \.assets \}\}vendor\/[\w.-]+\.js$/, spec);
    const target = t.replace('{{ .assets }}', './');
    assert.ok(existsSync(join(root, 'resources', target)), `${spec} -> resources/${target}`);
    assert.ok(existsSync(join(root, 'bindata/static', target)), `${spec} -> bindata/static/${target}`);
  }
});

test('no string literal in the modules names a remote address', () => {
  const bad = [];
  for (const f of served.filter((x) => x.includes('/resources/js/'))) {
    const t = readFileSync(f, 'utf8');
    for (const m of t.match(/["'`]https?:\/\/[^"'`\s]*/g) ?? []) bad.push(`${f}: ${m}`);
  }
  assert.deepEqual(bad, []);
});

test('the xterm stylesheet constants in the shadow-DOM components resolve to the bundled sheet', () => {
  const sheet = readFileSync(join(root, 'resources/vendor/xterm.css'), 'utf8');
  assert.match(sheet, /\.xterm-viewport/, 'the bundled sheet carries the viewport rules');
  for (const c of ['pip-overlay', 'last-used-panel', 'expose-overlay']) {
    const t = readFileSync(join(root, `resources/js/components/${c}.js`), 'utf8');
    assert.match(t, /const XTERM_CSS = new URL\('\.\.\/\.\.\/vendor\/xterm\.css', import\.meta\.url\)\.href;/, c);
    // js/components/ + ../../vendor/xterm.css is the file bundled next to js/.
    assert.ok(existsSync(join(root, 'resources/js/components', '../../vendor/xterm.css')), c);
  }
  const html = readFileSync(join(root, 'resources/index.html'), 'utf8');
  assert.match(html, /id="ttg-xterm-css"[^>]*\n?[^>]*href="\{\{ \.assets \}\}vendor\/xterm\.css"/);
});
