// The host bridge's hostNotice feature (resources/js/host-bridge.js, README § Host bridge, `notice`).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostBridge, normalizeProfile, HOST_NOTICE_FEATURE } from '../resources/js/host-bridge.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
async function hosted(init = null, on = true) {
  const msgs = [];
  const b = createHostBridge({ handler: { postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }, schedule: (fn) => setTimeout(fn, 0), hostNotice: on, init });
  b.attach({ toolbar: { updateComplete: Promise.resolve(true) }, sidebar: { collapsed: true } });
  await tick();
  return { msgs, b };
}

test('hello lists hostNotice', async () => {
  const { msgs } = await hosted();
  assert.ok(msgs.find((x) => x.type === 'hello').features.includes(HOST_NOTICE_FEATURE));
  assert.equal(HOST_NOTICE_FEATURE, 'hostNotice');
});

test('with the profile field a notice is posted once as { type, text } and handled', async () => {
  const { msgs, b } = await hosted({ profile: { hostNotice: true } });
  assert.equal(b.noticeRequested('That window is gone'), true);
  assert.deepEqual(msgs.filter((x) => x.type === 'notice'), [{ type: 'notice', text: 'That window is gone' }]);
});

test('without the profile field nothing is posted and the page draws its own line', async () => {
  const { msgs, b } = await hosted({ profile: {} });
  assert.equal(b.noticeRequested('x'), false);
  assert.equal(msgs.filter((x) => x.type === 'notice').length, 0);
  assert.equal(normalizeProfile({ hostNotice: 'yes' }, null, { hostNotice: true }).hostNotice, false);
});

test('an empty or non-string text is not posted', async () => {
  const { msgs, b } = await hosted({ profile: { hostNotice: true } });
  assert.equal(b.noticeRequested(''), false);
  assert.equal(b.noticeRequested(null), false);
  assert.equal(msgs.filter((x) => x.type === 'notice').length, 0);
});

test('without the source hello does not list it and nothing is posted', async () => {
  const { msgs, b } = await hosted({ profile: { hostNotice: true } }, false);
  assert.ok(!msgs.find((x) => x.type === 'hello').features.includes('hostNotice'));
  assert.equal(b.noticeRequested('x'), false);
});
