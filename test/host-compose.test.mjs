// The host bridge's compose feature (resources/js/host-bridge.js, README § Host bridge,
// "Compose"): pasteDraft, getClips / getClip, getViewText and the profile field
// pasteToHost with the `paste` message. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createHostBridge, installHostBridge, normalizeProfile, COMPOSE_FEATURE, COMPOSE_COMMANDS,
} from '../resources/js/host-bridge.js';

const recorder = () => {
  const msgs = [];
  return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) };
};

const tick = () => new Promise((r) => setTimeout(r, 0));

// A manager with the compose entry points, recording what reaches them.
function fakeManager() {
  const calls = [];
  const toolbar = {
    copyMode: false, bufferCount: 0, collapsed: true, toolsOpen: false,
    previewCount: 0, previewHidden: false, linkState: 'live',
    updateComplete: Promise.resolve(true),
  };
  return {
    calls,
    toolbar,
    sidebar: { collapsed: true },
    pasteDraft(text) { calls.push(['pasteDraft', text]); return true; },
    pasteFromHost(text) { calls.push(['paste', text]); return true; },
    hostClips() {
      return [
        { id: '7', preview: 'make test', lines: 1, chars: 9, focused: true },
        { id: '3', preview: 'line one\nline two', lines: 2, chars: 17, focused: false },
      ];
    },
    hostClip(id) { return ({ 7: 'make test', 3: 'line one\nline two' })[id] ?? null; },
    hostViewText() { return { kind: 'reader', text: '$ ls\nREADME.md' }; },
  };
}

async function hosted({ compose = true, init = null } = {}) {
  const h = recorder();
  const m = fakeManager();
  const b = createHostBridge({ handler: h, schedule: (fn) => setTimeout(fn, 0), compose, init });
  b.attach(m);
  await tick();
  return { h, m, b };
}

test('hello lists compose and pasteDraft only with the compose source', async () => {
  const on = await hosted();
  const hello = on.h.msgs.find((x) => x.type === 'hello');
  assert.ok(hello.features.includes(COMPOSE_FEATURE));
  assert.deepEqual(hello.commands.slice(-COMPOSE_COMMANDS.length), [...COMPOSE_COMMANDS]);
  assert.equal(hello.profile.pasteToHost, false);

  const off = await hosted({ compose: false });
  const hello2 = off.h.msgs.find((x) => x.type === 'hello');
  assert.equal(hello2.features.includes(COMPOSE_FEATURE), false);
  assert.equal(hello2.commands.includes('pasteDraft'), false);
  assert.equal('pasteToHost' in hello2.profile, false, 'the profile is as before without the feature');
});

test('pasteDraft reaches the manager\'s draft paste, never the clipboard paste', async () => {
  const { m, b } = await hosted();
  assert.equal(b.command('pasteDraft', 'echo one\necho two'), true);
  assert.deepEqual(m.calls, [['pasteDraft', 'echo one\necho two']]);
  for (const bad of ['', 42, null, { text: 'x' }]) assert.equal(b.command('pasteDraft', bad), false);
  assert.equal(m.calls.length, 1);
});

test('pasteDraft answers false without the feature', async () => {
  const { m, b } = await hosted({ compose: false });
  assert.equal(b.command('pasteDraft', 'ls'), false);
  assert.equal(m.calls.length, 0);
});

test('getClips, getClip and getViewText read the manager (copies), null without the feature', async () => {
  const { b, m } = await hosted();
  const clips = b.getClips();
  assert.equal(clips.length, 2);
  assert.deepEqual(clips[0], { id: '7', preview: 'make test', lines: 1, chars: 9, focused: true });
  clips[0].preview = 'changed';
  assert.equal(b.getClips()[0].preview, 'make test', 'a copy: changing it changes nothing');
  assert.equal(b.getClip('3'), 'line one\nline two');
  assert.equal(b.getClip(7), 'make test', 'ids are compared as strings');
  assert.equal(b.getClip('99'), null);
  assert.equal(b.getClip(null), null);
  assert.deepEqual(b.getViewText(), { kind: 'reader', text: '$ ls\nREADME.md' });
  m.hostViewText = () => null;
  assert.equal(b.getViewText(), null);
  m.hostViewText = () => { throw new Error('mid-teardown'); };
  assert.equal(b.getViewText(), null);

  const off = await hosted({ compose: false });
  assert.equal(off.b.getClips(), null);
  assert.equal(off.b.getClip('7'), null);
  assert.equal(off.b.getViewText(), null);
});

test('before the page is up there is nothing to read', () => {
  const b = createHostBridge({ handler: recorder(), compose: true });
  assert.equal(b.getClips(), null);
  assert.equal(b.getViewText(), null);
  assert.equal(b.command('pasteDraft', 'x'), false);
});

test('pasteToHost: only true sends paste actions to the host, after hello', async () => {
  assert.equal(normalizeProfile({ pasteToHost: true }, null, { compose: true }).pasteToHost, true);
  assert.equal(normalizeProfile({ pasteToHost: 'yes' }, null, { compose: true }).pasteToHost, false);
  assert.equal('pasteToHost' in normalizeProfile({ pasteToHost: true }), false);

  const { h, b } = await hosted();
  assert.equal(b.pasteToHost('clip text'), false, 'not asked: the page pastes as before');
  assert.equal(b.setProfile({ pasteToHost: true }), true);
  const echo = h.msgs.filter((x) => x.type === 'profile').pop();
  assert.equal(echo.profile.pasteToHost, true);
  assert.equal(b.pasteToHost('clip text'), true);
  assert.equal(b.pasteToHost(null), true);
  assert.equal(b.pasteToHost(5), true);
  const pastes = h.msgs.filter((x) => x.type === 'paste');
  assert.deepEqual(pastes, [{ type: 'paste', text: 'clip text' }, { type: 'paste', text: null }, { type: 'paste', text: null }]);
});

test('pasteToHost from the init profile holds once hello has gone, never before', async () => {
  const h = recorder();
  const b = createHostBridge({ handler: h, compose: true, init: { v: 1, profile: { pasteToHost: true } } });
  assert.equal(b.pasteToHost('x'), false, 'no message before hello');
  b.attach(fakeManager());
  await tick();
  assert.equal(b.pasteToHost('x'), true);
});

test('installed: the page\'s paste event goes to the host when asked, and is cancelled', async () => {
  const h = recorder();
  const listeners = {};
  const win = {
    webkit: { messageHandlers: { tmuxToGoHost: h } },
    document: { documentElement: { style: { setProperty() {} }, setAttribute() {}, dataset: {} } },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    __tmuxToGoHostInit: { v: 1, profile: { pasteToHost: true } },
  };
  const bridge = installHostBridge(win);
  assert.equal(typeof win.tmuxToGoHost.getClips, 'function');
  assert.equal(typeof win.tmuxToGoHost.getClip, 'function');
  assert.equal(typeof win.tmuxToGoHost.getViewText, 'function');
  bridge.attach(fakeManager());
  await tick();
  let prevented = false;
  listeners['tmuxtogo-host-paste']({ detail: { text: 'from a clip' }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(h.msgs.filter((x) => x.type === 'paste'), [{ type: 'paste', text: 'from a clip' }]);
  assert.equal(win.tmuxToGoHost.getClip('7'), 'make test');

  bridge.setProfile({});
  prevented = false;
  listeners['tmuxtogo-host-paste']({ detail: { text: null }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false, 'not asked: the page pastes itself');
});
