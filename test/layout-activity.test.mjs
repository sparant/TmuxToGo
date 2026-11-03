// The browser half of "send activity clocks without the layout"
// (webtty/layout_delta.go). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyActivity } from '../resources/js/layout-activity.js';

const layout = () => ({
  sessionName: 's',
  windows: [{ id: '@1', name: 'a', activity: '100' }, { id: '@2', name: 'b', activity: '100' }],
  allWindows: [{ id: '@1', session: 's', activity: '100' }, { id: '@9', session: 't', activity: '50' }],
  allActivity: { '@1': '100', '@2': '100', '@9': '50' },
});

test('a moved clock reaches every place a layout carries it', () => {
  const next = applyActivity(layout(), { '@1': '107', '@9': '60' });
  assert.deepEqual(next.allActivity, { '@1': '107', '@2': '100', '@9': '60' });
  assert.equal(next.windows[0].activity, '107');
  assert.equal(next.windows[1].activity, '100');
  assert.equal(next.allWindows[0].activity, '107');
  assert.equal(next.allWindows[1].activity, '60');
});

test('the held layout is replaced, never edited', () => {
  const was = layout();
  const next = applyActivity(was, { '@1': '107' });
  assert.notEqual(next, was);
  assert.equal(was.allActivity['@1'], '100');
  assert.equal(was.windows[0].activity, '100');
  assert.equal(was.allWindows[0].activity, '100');
  assert.equal(next.windows[1], was.windows[1], 'an untouched window is the same object');
  assert.equal(next.sessionName, 's');
});

test('nothing held or nothing changed leaves the layout as it is', () => {
  assert.equal(applyActivity(null, { '@1': '1' }), null);
  const was = layout();
  assert.equal(applyActivity(was, {}), was);
});

test('a layout without the optional fields takes the clocks anyway', () => {
  const next = applyActivity({ windows: [{ id: '@1' }] }, { '@1': '5' });
  assert.deepEqual(next.allActivity, { '@1': '5' });
  assert.equal(next.windows[0].activity, '5');
  assert.equal(next.allWindows, undefined);
});
