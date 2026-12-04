// With Text on Monospace (Smart off) the prose layer reads nothing and draws nothing (item 278):
// on a render it asks the switch whether it is on and stops there. Not the screen, not the
// plan, not the Markdown marks switch, not the terminal's DOM. A step that reads any of these
// before the off check fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProseLayer } from '../resources/js/prose-layer.js';

function setup(get = 'mono') {
  const touched = [];
  const handlers = {};
  const sub = (name) => (fn) => { handlers[name] = fn; return { dispose() {} }; };
  const trap = (name) => new Proxy({}, { get(_, k) { touched.push(`${name}.${String(k)}`); return undefined; } });
  const term = {
    onRender: sub('render'), onResize: sub('resize'), onSelectionChange: sub('selection'),
    cols: 80, rows: 24,
    get element() { touched.push('element'); return undefined; },
    get buffer() { touched.push('buffer'); return trap('buffer'); },
    get options() { touched.push('options'); return trap('options'); },
    get _core() { touched.push('_core'); return trap('_core'); },
  };
  const mode = {
    get: () => get,
    debug: () => false,
    md: () => { touched.push('mode.md'); return true; },
    gate: () => { touched.push('mode.gate'); return false; },
    subscribe: () => () => {},
  };
  const layer = new ProseLayer(term, {
    mode,
    plan: () => { touched.push('plan'); return {}; },
    webgl: () => { touched.push('webgl'); return false; },
  });
  return { layer, handlers, touched };
}

test('Smart off: a render reads nothing and draws nothing', () => {
  const { layer, handlers, touched } = setup('mono');
  touched.length = 0;
  for (let i = 0; i < 3; i++) handlers.render();
  assert.deepEqual(touched, []);
  assert.deepEqual(layer.state, { on: false, reason: 'off' });
});

test('the probe is not blind: Smart on reads past the off check', () => {
  const { handlers, touched } = setup('smart');
  touched.length = 0;
  handlers.render();
  assert.ok(touched.length > 0, 'Smart on touched nothing: the off test above proves nothing');
});
