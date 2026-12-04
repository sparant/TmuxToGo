// Prose font (item 278): keep the layer's text readable on its cell, as xterm does.
//
// xterm draws text pushed to a minimum contrast against its cell (the theme's
// minimumContrastRatio: 4.5 on the light themes), so a light theme's dark default text on
// a black (ANSI 0) cell is drawn light. The prose layer draws text itself; without the same
// rule that text is dark on black and disappears. Pure, unit-tested (test/prose-color.test.mjs).

// [r, g, b] from #rrggbb, #rgb or rgb()/rgba(); null otherwise.
export function parseColor(c) {
  if (typeof c !== 'string') return null;
  let m = /^#([0-9a-f]{6})/i.exec(c);
  if (m) { const v = parseInt(m[1], 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
  m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) return m[1].split('').map((h) => parseInt(h + h, 16));
  m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(c);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// WCAG relative luminance and contrast ratio.
export function luminance([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a, b) {
  const x = luminance(a); const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// The text colour, moved toward white or black (whichever the background allows) until it
// reaches `min` contrast with the background, as xterm's minimumContrastRatio does. Colours
// already readable (or min ≤ 1) come back unchanged.
export function ensureContrast(fg, bg, min) {
  const f = parseColor(fg); const b = parseColor(bg);
  if (!f || !b || !(min > 1) || contrast(f, b) >= min) return fg;
  const toWhite = luminance(b) < 0.5;
  for (let t = 0.1; t <= 1.0001; t += 0.1) {
    const c = f.map((v) => Math.round(toWhite ? v + (255 - v) * t : v * (1 - t)));
    if (contrast(c, b) >= min) return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  }
  return toWhite ? '#ffffff' : '#000000';
}
