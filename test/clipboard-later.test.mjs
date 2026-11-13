// Unit tests for clipboard.js's copyTextLater — copying text that is still on
// its way. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyTextLater } from '../resources/js/clipboard.js';

class FakeItem { constructor(parts) { this.parts = parts; } }

function navWith({ writeOk = true, hasWrite = true } = {}) {
  const log = { written: null, writeText: null, writeCalledSync: false };
  const nav = { clipboard: {
    async writeText(s) { log.writeText = s; },
  } };
  if (hasWrite) {
    nav.clipboard.write = (items) => {
      log.writeCalledSync = true;
      return (async () => {
        const blob = await items[0].parts['text/plain'];
        log.written = await blob.text();
        if (!writeOk) throw new Error('denied');
      })();
    };
  }
  return { nav, log };
}

test('starts the clipboard write synchronously, before the text arrives', async () => {
  const { nav, log } = navWith();
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  const done = copyTextLater(p, { nav, doc: null, ClipboardItemCtor: FakeItem });
  assert.equal(log.writeCalledSync, true, 'write() must be called inside the gesture');
  resolve('line1\nline2');
  assert.equal(await done, true);
  assert.equal(log.written, 'line1\nline2');
});

test('falls back to writeText when ClipboardItem is unavailable', async () => {
  const { nav, log } = navWith({ hasWrite: false });
  assert.equal(await copyTextLater(Promise.resolve('abc'), { nav, doc: null, ClipboardItemCtor: undefined }), true);
  assert.equal(log.writeText, 'abc');
});

test('falls back to writeText when write() is refused', async () => {
  const { nav, log } = navWith({ writeOk: false });
  assert.equal(await copyTextLater(Promise.resolve('abc'), { nav, doc: null, ClipboardItemCtor: FakeItem }), true);
  assert.equal(log.writeText, 'abc');
});

test('a failed read reports false and copies nothing', async () => {
  const { nav, log } = navWith();
  assert.equal(await copyTextLater(Promise.reject(new Error('timeout')), { nav, doc: null, ClipboardItemCtor: FakeItem }), false);
  assert.equal(log.writeText, null);
});

test('empty text is not a successful copy', async () => {
  const { nav } = navWith();
  assert.equal(await copyTextLater(Promise.resolve(''), { nav, doc: null, ClipboardItemCtor: FakeItem }), false);
});
