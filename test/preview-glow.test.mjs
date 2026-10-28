// glows — which controls light up for a preview (preview-glow.js). The module
// imports lit for its CSS, so the pure part is loaded by slicing it out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../resources/js/preview-glow.js', import.meta.url), 'utf8');
const pure = src.slice(src.indexOf('export const SOURCE'), src.indexOf('export const GLOW_CSS'));
const { SOURCE, glows } = await import('data:text/javascript,' + encodeURIComponent(pure));

test('a control for the previewed window glows when the preview came from elsewhere', () => {
  assert.equal(glows({ id: '@1', previewId: '@1', source: SOURCE.RECENTS, own: SOURCE.SIDEBAR }), true);
  assert.equal(glows({ id: '@1', previewId: '@1', source: SOURCE.SWITCHER, own: SOURCE.TILE }), true);
});

test('the surface the preview came from does not glow', () => {
  assert.equal(glows({ id: '@1', previewId: '@1', source: SOURCE.TILE, own: SOURCE.TILE }), false);
});

test('other windows, and no preview, do not glow', () => {
  assert.equal(glows({ id: '@2', previewId: '@1', source: SOURCE.RECENTS, own: SOURCE.SIDEBAR }), false);
  assert.equal(glows({ id: '@1', previewId: '', source: '', own: SOURCE.SIDEBAR }), false);
});

test('a linked window glows only under the session it is previewed through', () => {
  const base = { id: '@1', previewId: '@1', source: SOURCE.SIDEBAR, own: SOURCE.RECENTS };
  assert.equal(glows({ ...base, session: 'dev', previewSession: 'dev' }), true);
  assert.equal(glows({ ...base, session: 'ops', previewSession: 'dev' }), false);
  assert.equal(glows({ ...base, session: 'ops', previewSession: '' }), true);
});
