// Unit tests for image-paste.js — when a paste is an image, and what text goes
// into the pane for it. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPasteImageType, readClipboardForPaste, imagesFromDataTransfer, dragHasFiles,
  pastedPathText, pasteImageUrl, uploadPastedImage,
} from '../resources/js/image-paste.js';

const blob = (type, body = 'x') => ({ type, text: async () => body });
const item = (map) => ({ types: Object.keys(map), getType: async (t) => map[t] });

test('image types are the four Claude Code takes', () => {
  for (const t of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'IMAGE/PNG']) assert.ok(isPasteImageType(t), t);
  for (const t of ['image/svg+xml', 'image/tiff', 'text/plain', '', undefined]) assert.ok(!isPasteImageType(t), String(t));
});

test('a screenshot (image, no text) reads as an image', async () => {
  const png = blob('image/png');
  const nav = { clipboard: { read: async () => [item({ 'image/png': png })] } };
  assert.deepEqual(await readClipboardForPaste(nav), { image: png });
});

test('text wins over a picture (spreadsheet cells, a Finder file)', async () => {
  const nav = { clipboard: { read: async () => [item({ 'image/png': blob('image/png'), 'text/plain': blob('text/plain', 'A1\tB1') })] } };
  assert.deepEqual(await readClipboardForPaste(nav), { text: 'A1\tB1' });
});

test('read() refused or missing falls back to readText()', async () => {
  const refused = { clipboard: { read: async () => { throw new Error('denied'); }, readText: async () => 'hi' } };
  assert.deepEqual(await readClipboardForPaste(refused), { text: 'hi' });
  const old = { clipboard: { readText: async () => 'old' } };
  assert.deepEqual(await readClipboardForPaste(old), { text: 'old' });
  await assert.rejects(readClipboardForPaste({}));
});

test('paste/drop events: images only when there is no text', () => {
  const f = { type: 'image/png', name: 'a.png' };
  const dt = (text, files, items = []) => ({ getData: () => text, files, items });
  assert.deepEqual(imagesFromDataTransfer(dt('', [f])), [f]);
  assert.deepEqual(imagesFromDataTransfer(dt('words', [f])), []);
  assert.deepEqual(imagesFromDataTransfer(dt('', [{ type: 'application/pdf' }])), []);
  assert.deepEqual(imagesFromDataTransfer(dt('', [], [{ kind: 'file', type: 'image/jpeg', getAsFile: () => f }])), [f]);
  assert.deepEqual(imagesFromDataTransfer(null), []);
  assert.ok(dragHasFiles({ types: ['Files'] }));
  assert.ok(!dragHasFiles({ types: ['text/plain'] }));
});

test('the pasted path is shell-escaped and followed by a space', () => {
  assert.equal(pastedPathText('/workspace/.tmuxtogo-paste/paste-1.png'), '/workspace/.tmuxtogo-paste/paste-1.png ');
  assert.equal(pastedPathText('/a b/c$(x).png'), '/a\\ b/c\\$\\(x\\).png ');
});

test('upload posts the bytes and returns the path; errors carry the reason', async () => {
  const calls = [];
  const ok = async (url, opts) => { calls.push([url, opts]); return { status: 200, json: async () => ({ ok: true, path: '/w/p.png' }) }; };
  const png = blob('image/png');
  assert.equal(await uploadPastedImage(png, { base: '/wt/', win: '@3', fetchFn: ok }), '/w/p.png');
  assert.equal(calls[0][0], '/wt/paste/image?win=%403');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, png);
  assert.equal(pasteImageUrl('/', ''), '/paste/image');
  // Absolute on the origin, so a page opened with user:pass@ in its URL can fetch.
  await uploadPastedImage(png, { base: '/wt/', origin: 'http://h:8090', fetchFn: ok });
  assert.equal(calls[1][0], 'http://h:8090/wt/paste/image');
  const refused = async () => ({ status: 200, json: async () => ({ ok: false, error: 'no shared directory' }) });
  await assert.rejects(uploadPastedImage(png, { base: '/', fetchFn: refused }), /no shared directory/);
  const html = async () => ({ status: 401, json: async () => { throw new Error('not json'); } });
  await assert.rejects(uploadPastedImage(png, { base: '/', fetchFn: html }), /HTTP 401/);
});
