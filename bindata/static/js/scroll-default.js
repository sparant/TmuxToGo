// The scroll-wheel mode an UNSET setting means. On the desktop that is 'adaptive-probe';
// when the page is hosted by the iPhone app (a host profile arrived) it is 'app', the
// program. An explicit stored choice always wins; the default is never written to state.
// One source for terminal-unit.js, components/toolbar.js and settings/terminal.js.
let hosted = false;
const listeners = new Set();
export function setScrollHosted(v) {
  const next = v === true;
  if (next === hosted) return;
  hosted = next;
  for (const fn of [...listeners]) { try { fn(); } catch (e) { /* a listener must not break the bridge */ } }
}
export const isScrollHosted = () => hosted;
export const defaultScrollMode = () => (hosted ? 'app' : 'adaptive-probe');
export function onScrollDefaultChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
