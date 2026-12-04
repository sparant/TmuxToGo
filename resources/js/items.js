// The kind registry: what each kind of item provides. Lists and panels deal only
// with items and ask the registry for the rest (title, icon, liveness, what Close
// means). Import-free; a kind registers itself with `register`.
import { TMUX, SERVICE, INSTANCE, parse } from './item-ref.js';

const kinds = new Map();

export function register(kind, spec) {
  kinds.set(kind, Object.freeze({ ...spec }));
}
export const kindSpec = (ref) => {
  const p = parse(ref);
  return p ? kinds.get(p.kind) ?? null : null;
};
export const registered = () => [...kinds.keys()];

// A tmux window: title is the window name, Close kills the window.
register(TMUX, {
  icon: 'terminal',
  title: (item) => item?.name || item?.id || '',
  alive: (item) => item?.alive !== false,
  close: 'kill-window',
  framed: false,
});

// A service: title is its name, Close closes the tab and leaves the service running.
for (const k of [SERVICE, INSTANCE]) register(k, {
  icon: 'globe',
  title: (item) => item?.name || '',
  alive: (item) => item?.alive === true,
  close: 'close-tab',
  framed: true,
});
