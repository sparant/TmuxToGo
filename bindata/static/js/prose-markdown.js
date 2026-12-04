// Markdown marks (item 278; DESIGN-prose-font.md "Markdown marks"; its own switch, prose-mode.js
// md()). Inside a prose chain only: a `code` span is drawn monospace with a faint tint, and
// **bold** is drawn bold; the marker characters stay, dimmed, never removed. Pure: the layer
// (prose-layer.js _drawRow) asks for the roles of a chain's cells.
//
// - A code span: a backtick, then the next backtick on the line (within the chain), with text
//   between them that neither starts nor ends with a space.
// - Bold: `**` after a space or the chain's start, a non-space just inside it, and the next `**`
//   with a non-space just inside it (so `2**8` and `a ** b` are not bold). Not inside code.
// A false positive is drawn monospace or bold, the markers dimmed: the text itself is unchanged.

// Roles per cell of `cells` (an array of one character per cell, '' for a wide character's
// second cell): '' (none), 'code', 'tick' (a code span's backtick), 'bold', 'star' (a bold
// marker). `before`: the character before cells[0] on the line ('' at the line's start).
export function markdownRoles(cells, before = '') {
  const n = cells.length;
  const role = new Array(n).fill('');
  // Off the chain: null (a line's start, or before='' ) is blank; a wide character's '' is not.
  const ch = (i) => (i < 0 ? (before || null) : i >= n ? null : cells[i]);
  const blank = (c) => c === ' ' || c == null;
  for (let i = 0; i < n; i++) {
    if (cells[i] !== '`') continue;
    let j = i + 1;
    while (j < n && cells[j] !== '`') j++;
    if (j >= n) break;
    if (j > i + 1 && !blank(ch(i + 1)) && !blank(ch(j - 1))) {
      role[i] = 'tick'; role[j] = 'tick';
      for (let k = i + 1; k < j; k++) role[k] = 'code';
      i = j;
    } else {
      // Not a span (empty, or spaced inside): the closing tick may open the next one.
      i = j - 1;
    }
  }
  const star2 = (i) => cells[i] === '*' && cells[i + 1] === '*' && !role[i] && !role[i + 1];
  for (let i = 0; i < n - 1; i++) {
    if (!star2(i) || !blank(ch(i - 1)) || blank(ch(i + 2)) || ch(i + 2) === '*') continue;
    let j = i + 3;
    while (j < n - 1 && !(star2(j) && !blank(ch(j - 1)))) {
      if (role[j]) { j = n; break; }
      j++;
    }
    if (j >= n - 1) continue;
    role[i] = 'star'; role[i + 1] = 'star'; role[j] = 'star'; role[j + 1] = 'star';
    for (let k = i + 2; k < j; k++) role[k] = 'bold';
    i = j + 1;
  }
  return role;
}

// The marks of a text as [{ role, text }] runs of equal role (tests and fixtures).
export function markdownSpans(text, before = '') {
  const cells = Array.from(text);
  const role = markdownRoles(cells, before);
  const out = [];
  cells.forEach((c, i) => {
    const last = out[out.length - 1];
    if (last && last.role === role[i]) last.text += c; else out.push({ role: role[i], text: c });
  });
  return out.filter((s) => s.role);
}
