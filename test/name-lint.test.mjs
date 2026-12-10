// The old-name lint, run with the page tests so every gate that runs `node --test test/`
// enforces it (`make check-docs` runs it too, beside readme-check.sh):
//
//     node --test test/
//
// scripts/name-lint.sh fails when a tracked file or path carries the project's old name or an
// old short-prefix token from scripts/rename-tmuxtogo.prefix-list, outside .name-lint-allow.
// There are no compatibility names to keep: nothing may read an old environment variable,
// folder, tmux option, cookie or header. Its own self-test is scripts/name-lint-selftest.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const inGit = spawnSync('git', ['-C', root, 'rev-parse', '--is-inside-work-tree']).status === 0;

test('no tracked file or path carries an old name (scripts/name-lint.sh)', {
  skip: !have('python3') ? 'python3 not found' : !inGit ? 'not a git checkout' : false,
}, () => {
  const r = spawnSync('bash', [path.join(root, 'scripts/name-lint.sh'), root], { encoding: 'utf8' });
  assert.equal(r.status, 0, `name-lint failed (exit ${r.status}):\n${r.stdout}${r.stderr}`);
});
