// What the split chooser (⌃⌥V, components/split-chooser.js) offers, and how its
// keys move between the choices. The same ways to split the toolbar's ⊞ menu has:
// the focused view left | right or top / bottom, and — once the screen is split —
// a view across the whole screen, full height on the right or full width along the
// bottom.
//
// Import-free on purpose, so the test runner can load it directly.

// split: is the screen split already (more than one view)?
// Each choice: { dir: 'row'|'col', span, title, key } — `key` is the chord that does
// the same without the chooser, or '' when there is none.
export function splitChoices(split = false) {
  const out = [
    { dir: 'row', span: false, title: 'Left | right', key: '%' },
    { dir: 'col', span: false, title: 'Top / bottom', key: '"' },
  ];
  if (split) {
    out.push({ dir: 'row', span: true, title: 'Full height, right', key: '' });
    out.push({ dir: 'col', span: true, title: 'Full width, bottom', key: '' });
  }
  return out;
}

// The choice a key moves to from `pos`, of `n`: Tab / → / ↓ forward, ⇧Tab / ← / ↑
// back, wrapping; Home / End the ends; 1–9 that choice. null for any other key.
export function stepChoice(pos, n, { key = '', shift = false } = {}) {
  if (!n) return null;
  const wrap = (i) => ((i % n) + n) % n;
  if (key === 'Tab') return wrap(pos + (shift ? -1 : 1));
  if (key === 'ArrowRight' || key === 'ArrowDown') return wrap(pos + 1);
  if (key === 'ArrowLeft' || key === 'ArrowUp') return wrap(pos - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  if (/^[1-9]$/.test(key) && Number(key) <= n) return Number(key) - 1;
  return null;
}
