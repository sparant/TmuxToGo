// Item 303: only the person's own action on a device changes a shared tmux session's current
// window. The rule is window-move.js; this guard keeps every sender going through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PERSON, AUTOMATIC, mayMove, ClosedHere, CLOSED_HERE_MS, swapWhy, SWAP_FRESH_MS } from '../resources/js/window-move.js';

const root = new URL('../resources/js/', import.meta.url);
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js'));
const sources = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, root), 'utf8')]));
const REASONS = [...PERSON, ...AUTOMATIC];

// The arguments of every call of `name(` outside comments and its own definition.
function calls(src, name) {
  const out = [];
  const re = new RegExp(`(?<![A-Za-z0-9_])${name}\\(`, 'g');
  for (let m; (m = re.exec(src));) {
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const before = src.slice(lineStart, m.index);
    if (/\/\/|^\s*\*/.test(before) || /^\s*$/.test(before) && /\)\s*\{/.test(src.slice(m.index, src.indexOf('\n', m.index)))) continue;
    const args = [''];
    let depth = 0;
    for (let i = m.index + m[0].length; i < src.length; i++) {
      const c = src[i];
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) { if (!depth) break; depth--; }
      if (c === ',' && !depth) args.push('');
      else args[args.length - 1] += c;
    }
    out.push({ args: args.map((a) => a.trim()), line: src.slice(0, m.index).split('\n').length });
  }
  return out;
}

const reasonOk = (arg) => /^(why|swapWhy\(.*\))$/.test(arg || '')
  || REASONS.includes((/^'([a-z]+)'$/.exec(arg || '') || [])[1]);

// What a source breaks: used on the tree, and on a bad sample to prove it fires.
function violations(file, src) {
  const bad = [];
  const lines = src.split('\n');
  lines.forEach((l, i) => {
    if (!/MSG\.Tmux(SelectWindow|SwitchSession)\b/.test(l)) return;
    const listed = /^\s*(MSG\.Tmux\w+,\s*)+$/.test(l);   // the message-type lists
    if (file === 'terminal-unit.js' && (listed || /sendMessage\(MSG\./.test(l))) {
      if (listed) return;
      const owner = lines.slice(0, i).reverse().find((x) => /^ {2}[A-Za-z_]\w*\(.*\{$/.test(x)) || '';
      if (/^ {2}(selectWindowAs|switchSessionAs)\(why,/.test(owner)) return;
    }
    if (file === 'write-guard.js') return;
    bad.push(`${file}:${i + 1} sends or names a window-move message outside selectWindowAs/switchSessionAs`);
  });
  if (/sendMessage\(\s*['"][6E]['"]/.test(src)) bad.push(`${file} sends a window-move message by its letter`);
  for (const [name, at] of [['selectWindowAs', 0], ['switchSessionAs', 0], ['_placeWindowIn', 3]]) {
    for (const c of calls(src, name)) {
      if (!reasonOk(c.args[at])) bad.push(`${file}:${c.line} ${name}(${c.args.join(', ')}) has no listed reason`);
    }
  }
  if (/\.(selectWindow|switchSession)\(\s*(id|windowId|b\.|plan\.|stop\.)/.test(src.replace(/this\.(selectWindow|switchSession)\(/g, ''))) {
    bad.push(`${file} calls a unit's selectWindow/switchSession without a reason`);
  }
  return bad;
}

// The paths that run with nobody acting never name a person's reason.
function methodBody(src, name) {
  const m = new RegExp(`^  ${name}\\(.*\\{$`, 'm').exec(src);
  assert.ok(m, `method ${name} not found`);
  return src.slice(m.index, src.indexOf('\n  }\n', m.index));
}

// The person's reasons a source moves a window with.
const personal = (body) => [
  ...[['selectWindowAs', 0], ['switchSessionAs', 0], ['_placeWindowIn', 3]]
    .flatMap(([name, at]) => calls(body, name).map((c) => (c.args[at] || '').replaceAll("'", ''))),
  ...[...body.matchAll(/why: '([a-z]+)'/g)].map((m) => m[1]),
].filter((r) => PERSON.includes(r));

test('every window move goes through the one rule, with a listed reason', () => {
  assert.deepEqual(files.flatMap((f) => violations(f, sources[f])), []);
});

test('the guard fires on a bad sample and not on a good one', () => {
  assert.equal(violations('x.js', "  f() {\n    this.unit.sendMessage(MSG.TmuxSelectWindow, id);\n  }\n").length, 1);
  assert.equal(violations('x.js', "    this._placeWindowIn(u, id, session);\n").length, 1);
  assert.equal(violations('x.js', "    unit.selectWindowAs(id);\n").length, 1);
  assert.equal(violations('x.js', "    unit.selectWindowAs('because', id);\n").length, 1);
  assert.equal(violations('x.js', "    unit.selectWindow(id);\n").length, 1);
  assert.deepEqual(violations('x.js', "    unit.selectWindowAs('pick', id);\n    this._placeWindowIn(u, a(1, 2), s, why);\n"), []);
});

test('the automatic paths name no reason of the person', () => {
  const sm = sources['split-manager.js'];
  for (const name of ['_mirrorSplitState', '_applyMainView', '_applyRestoreTarget', '_replaceClosedWindow', '_reviveClosedViews', '_runViewReturn', '_landView', '_landSplit']) {
    const body = methodBody(sm, name);
    assert.deepEqual(personal(body), [], `${name} moves a window with the person's reason`);
  }
  const body = methodBody(sources['terminal-unit.js'], '_rememberOrRestore');
  assert.deepEqual(personal(body), [], '_rememberOrRestore moves a window with the person\'s reason');
});

test('on a shared session only the person selects; a restore may only switch back', () => {
  for (const why of PERSON) {
    assert.equal(mayMove({ move: 'select', why, shared: true }), true, why);
    assert.equal(mayMove({ move: 'switch', why, shared: true }), true, why);
  }
  for (const why of AUTOMATIC) {
    assert.equal(mayMove({ move: 'select', why, shared: true }), false, why);
    assert.equal(mayMove({ move: 'switch', why, shared: true }), why === 'restore', why);
    assert.equal(mayMove({ move: 'select', why, shared: false }), true, why);
  }
  assert.equal(mayMove({ move: 'select', why: 'because', shared: false }), false);
  assert.equal(mayMove({ move: 'select', shared: false }), false);
  assert.equal(mayMove({ move: 'select', why: 'mirror' }), false, 'shared unless said otherwise');
});

test('a close is the person\'s only for what was closed here, and only for a while', () => {
  const c = new ClosedHere();
  c.note(['@3'], 1000);
  assert.equal(c.has('@3', 2000), true);
  assert.equal(c.has('@4', 2000), false);
  assert.equal(c.has('@3', 1000 + CLOSED_HERE_MS), false);
});

test('a trade is the person\'s only while new, and only for the window it gives', () => {
  const mark = { n: 'a', give: 'tmux:@5', at: 1000 };
  assert.equal(swapWhy(mark, '@5', 2000), 'swap');
  assert.equal(swapWhy(mark, '@6', 2000), 'mirror');
  assert.equal(swapWhy(mark, '@5', 1000 + SWAP_FRESH_MS), 'mirror');
  assert.equal(swapWhy(null, '@5', 2000), 'mirror');
});
