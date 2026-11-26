// Find in scrollback — the browser half. Import-free so node can test it.
//
// The browser holds no scrollback (xterm runs with scrollback: 0; history lives
// in tmux and is shown through copy mode), so a find has to read tmux's. It
// does that ONCE per search — a TmuxFindRequest returns the pane's whole buffer
// as text, one line per row of tmux's grid — and matches it HERE, in
// JavaScript. That is what buys the parts tmux's own search lacks: a real case
// toggle (tmux is smart-case only), a match count, and the list of every match.
//
// Showing a match stays tmux's job. A TmuxFindReveal scrolls copy mode to the
// match's row and runs a tmux search from just before it, so tmux lands on the
// match and draws its own highlight over it and every other visible match —
// see pkg/tmux/find.go. tmuxSearchFor below decides WHAT that tmux search is.
//
// Positions are (line, col): line 0 is the oldest history row, exactly the
// numbering tmux's `goto-line` scrolls by; col counts characters (code points),
// which is how far tmux's cursor-right moves.

// More matches than this and the list stops growing: past here a query is not
// finding something, it is matching everything ("e"), and the count already
// says so. The cap keeps a 100k-line buffer from building a million objects.
export const FIND_MATCH_CAP = 10000;

// A tmux search string longer than this is cut. It only has to LAND on the
// match, which a prefix does just as well, and the server caps it anyway.
export const TMUX_SEARCH_MAX = 200;

// How long the query must sit still before a reveal goes to tmux. Each reveal
// is three tmux forks; one per keystroke of a fast typist is not useful.
export const REVEAL_DEBOUNCE_MS = 150;

// A buffer older than this is re-read when the query changes, so a search
// typed a minute later sees the output that arrived in between.
export const BUFFER_STALE_MS = 5000;

// What a find searches (worklist item 164, the user on the phone): a host-driven find on a
// live window searches what is ON SCREEN (the window's visible rows; the host's field says
// "Find on screen"); a find in a reader searches the reader's whole captured buffer
// ("Find in scrollback"). The page's own find field (a desktop browser) keeps searching the
// live pane's whole tmux history, as it always has. The Capture button is the way from one
// to the other: it captures the whole buffer into a reader and starts the find there.
export const FIND_SCOPE_SCREEN = 'screen';
export const FIND_SCOPE_SCROLLBACK = 'scrollback';

export function findScopeOf({ reader = false, host = false } = {}) {
  if (reader) return FIND_SCOPE_SCROLLBACK;
  return host ? FIND_SCOPE_SCREEN : FIND_SCOPE_SCROLLBACK;
}

// How old a buffer may be before a changed query reads it again: the screen changes with
// every line printed and costs nothing to read, so it is read again for every query.
export function staleAfterMs(scope) {
  return scope === FIND_SCOPE_SCREEN ? 0 : BUFFER_STALE_MS;
}

const RE_SPECIAL = /[.*+?^${}()|[\]\\]/g;
// POSIX extended regex specials — what tmux's search-forward compiles.
const ERE_SPECIAL = /[.*+?^${}()|[\]\\]/g;

export function escapeRegExp(s) {
  return s.replace(RE_SPECIAL, '\\$&');
}

export function escapeERE(s) {
  return s.replace(ERE_SPECIAL, '\\$&');
}

// Compile the query. null for an empty query; { error } for a regex that does
// not compile, so the bar can say why rather than show "0 of 0".
export function compileQuery(query, { caseSensitive = false, regex = false } = {}) {
  if (!query) return null;
  const flags = caseSensitive ? 'g' : 'gi';
  try {
    return { re: new RegExp(regex ? query : escapeRegExp(query), flags) };
  } catch (e) {
    return { error: String(e.message || e).replace(/^Invalid regular expression: /, '') };
  }
}

// Code points before UTF-16 index `i` of `s`.
function codePointCol(s, i) {
  let col = 0;
  for (let k = 0; k < i; k++) {
    const c = s.charCodeAt(k);
    if (c >= 0xd800 && c <= 0xdbff && k + 1 < i) k++;
    col++;
  }
  return col;
}

// Every match of `re` (from compileQuery) in `lines`, oldest first. A match
// never spans lines — each line is one row of tmux's grid, so a word broken
// across a soft wrap is two halves here. Empty matches (`x*`) are skipped:
// they would be "found" between every character.
export function findMatches(lines, re, cap = FIND_MATCH_CAP) {
  const matches = [];
  for (let line = 0; line < lines.length; line++) {
    const s = lines[line];
    if (!s) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      if (matches.length >= cap) return { matches, truncated: true };
      matches.push({ line, col: codePointCol(s, m.index), index: m.index, text: m[0] });
    }
  }
  return { matches, truncated: false };
}

const ASCII_UPPER = /[A-Z]/;
const ASCII_LOWER = /[a-z]/;

// The tmux copy-mode search that lands on — and highlights — one match.
//
// The text searched for is the QUERY in plain mode, so tmux highlights every
// visible occurrence of what was typed. In regex mode it is the matched text
// itself: tmux's regex dialect (POSIX) is not JavaScript's, so handing it the
// pattern could land somewhere else. (Other visible matches of the same regex
// with different text go unhighlighted — the price of not translating dialects.)
//
// tmux is smart-case, and its test is ASCII byte-by-byte: any [A-Z] makes a
// search case-sensitive, none makes it insensitive. So:
//   • insensitive — lowercase the ASCII letters and tmux ignores case;
//   • sensitive with an uppercase letter, or with no letters — already right;
//   • sensitive and all-lowercase — the case tmux cannot be asked for in
//     words, so it becomes a regex that carries an uppercase letter which
//     matches nothing: `(A){0}`. Measured on tmux 3.3a: `foo(A){0}` skips
//     "Foo" and lands on "foo".
export function tmuxSearchFor(matchText, query, { caseSensitive = false, regex = false } = {}) {
  let base = regex ? matchText : query;
  if ([...base].length > TMUX_SEARCH_MAX) base = [...base].slice(0, TMUX_SEARCH_MAX).join('');
  if (!caseSensitive) return { regex: false, text: base.replace(/[A-Z]/g, (c) => c.toLowerCase()) };
  if (ASCII_UPPER.test(base) || !ASCII_LOWER.test(base)) return { regex: false, text: base };
  return { regex: true, text: `${escapeERE(base)}(A){0}` };
}

// The match to land on after the query changed: the newest one at or above
// `anchorLine` (where the last current match was; Infinity = the live screen),
// so typing more of a word refines the match in view instead of jumping to the
// bottom. Falls back to the oldest match when everything is below the anchor.
export function anchorIndex(matches, anchorLine = Infinity) {
  if (!matches.length) return -1;
  for (let i = matches.length - 1; i >= 0; i--) {
    if (matches[i].line <= anchorLine) return i;
  }
  return 0;
}

// The buffer text, split into tmux grid rows.
export function bufferLines(text) {
  if (!text) return [];
  return text.replace(/\n$/, '').split('\n');
}

// "3 of 47", "47+" when capped, and the empty / error states. One place so the
// toolbar field and the dropdown can never disagree.
export function countLabel(state) {
  if (state.error) return 'error';
  if (state.status === 'reading') return 'reading…';
  if (!state.query) return '';
  const n = state.matches.length;
  if (!n) return 'no matches';
  return `${state.index + 1} of ${n}${state.truncated ? '+' : ''}`;
}

// How far a match is from the live screen, in words, for the dropdown's list.
export function distanceLabel(line, totalLines) {
  const up = totalLines - 1 - line;
  if (up <= 0) return 'bottom';
  return `${up.toLocaleString('en-US')} ↑`;
}

// One find, over one pane. Holds the buffer, the matches and which one is
// current; asks for a buffer and for reveals through the two callbacks it is
// given, and calls onChange whenever anything the bar shows has changed.
//
//   requestBuffer(token) -> bool  ask the server for the focused window's buffer
//                                 (false = could not ask, e.g. disconnected)
//   reveal(paneId, match, search) scroll tmux to a match (see tmuxSearchFor)
//
// The buffer is re-read when it is older than BUFFER_STALE_MS at the moment
// the query changes, and whenever refresh() / invalidate() say so. Replies are
// matched by token, so a slow answer to an abandoned read is dropped.
export class FindSession {
  constructor({ requestBuffer, reveal, onChange,
                staleMs = () => BUFFER_STALE_MS,
                now = () => Date.now(),
                setTimer = (fn, ms) => setTimeout(fn, ms),
                clearTimer = (id) => clearTimeout(id) } = {}) {
    this._requestBuffer = requestBuffer;
    this._reveal = reveal;
    this._onChange = onChange;
    this._staleMs = staleMs;
    this._now = now;
    this._setTimer = setTimer;
    this._clearTimer = clearTimer;
    this._token = 0;
    this._pending = 0;          // token of the read in flight, 0 = none
    this._revealTimer = null;
    this._anchor = Infinity;    // line of the last current match
    this.query = '';
    this.caseSensitive = false;
    this.regex = false;
    this.buffer = null;         // { paneId, lines, at }
    this.matches = [];
    this.truncated = false;
    this.index = -1;
    this.error = '';
    this.status = 'idle';       // idle | reading | ready
  }

  get current() { return this.index >= 0 ? this.matches[this.index] : null; }
  get totalLines() { return this.buffer ? this.buffer.lines.length : 0; }

  setQuery(query) {
    if (query === this.query) return;
    this.query = query;
    this._requery();
  }

  setOptions({ caseSensitive = this.caseSensitive, regex = this.regex } = {}) {
    if (caseSensitive === this.caseSensitive && regex === this.regex) return;
    this.caseSensitive = !!caseSensitive;
    this.regex = !!regex;
    this._requery();
  }

  // Replace query AND options in one go (a pinned find put back in the field):
  // one re-match, one reveal, rather than one per field.
  load({ query = '', caseSensitive = false, regex = false } = {}) {
    if (query === this.query && !!caseSensitive === this.caseSensitive && !!regex === this.regex) return;
    this.query = query;
    this.caseSensitive = !!caseSensitive;
    this.regex = !!regex;
    this._requery();
  }

  // Re-read the buffer now (the dropdown's refresh, or the bar reopening).
  // The counts and the list are brought up to date, but the pane is NOT moved:
  // a reveal is the answer to a query or a step, never to a re-read — opening
  // the bar to manage highlights must not scroll anybody's pane.
  refresh() {
    this._read(false);
  }

  // The pane under the find changed (another window, another region): what we
  // hold is someone else's buffer. Forget it; the next query or refresh reads
  // the new one. The anchor goes too — line numbers mean nothing across panes.
  invalidate() {
    this.buffer = null;
    this._pending = 0;
    this._anchor = Infinity;
    this.matches = [];
    this.truncated = false;
    this.index = -1;
    if (this.status === 'reading') this.status = 'idle';
    this._changed();
  }

  // dir +1 = newer (down, toward the live screen), -1 = older (up).
  step(dir) {
    const n = this.matches.length;
    if (!n) return;
    this.index = ((this.index + dir) % n + n) % n;
    this._revealNow();
  }

  goTo(i) {
    if (i < 0 || i >= this.matches.length) return;
    this.index = i;
    this._revealNow();
  }

  // A TmuxFindData frame, already decoded: { token, paneId, text, error }.
  ingest({ token, paneId, text, error }) {
    if (!token || token !== this._pending) return false;
    this._pending = 0;
    this.status = 'ready';
    const reveal = this._revealOnRead;
    this._revealOnRead = false;
    if (error) {
      this.error = error;
      this._changed();
      return true;
    }
    this.error = '';
    this.buffer = { paneId: paneId || '', lines: bufferLines(text), at: this._now() };
    this._match(reveal);
    return true;
  }

  _requery() {
    const stale = !this.buffer || this._now() - this.buffer.at > this._staleMs();
    if (this.query && stale) {
      if (this._pending) this._revealOnRead = true;
      else this._read(true);
      return;
    }
    if (this.buffer) this._match(true);
    else this._changed();
  }

  _read(reveal) {
    this._revealOnRead = reveal;
    const token = ++this._token;
    if (!this._requestBuffer?.(token)) {
      this.error = 'Not connected to webtmux — nothing to search.';
      this.status = 'ready';
      this._changed();
      return;
    }
    this._pending = token;
    this.status = 'reading';
    this.error = '';
    this._changed();
  }

  _match(reveal) {
    const compiled = compileQuery(this.query, this);
    this.matches = [];
    this.truncated = false;
    this.index = -1;
    if (compiled?.error) {
      this.error = compiled.error;
    } else {
      this.error = '';
      if (compiled && this.buffer) {
        const found = findMatches(this.buffer.lines, compiled.re);
        this.matches = found.matches;
        this.truncated = found.truncated;
        this.index = anchorIndex(this.matches, this._anchor);
      }
    }
    if (reveal && this.current) this._revealSoon();
    else this._changed();
  }

  _revealSoon() {
    if (this._revealTimer) this._clearTimer(this._revealTimer);
    this._revealTimer = this._setTimer(() => {
      this._revealTimer = null;
      this._doReveal();
    }, REVEAL_DEBOUNCE_MS);
    this._changed();
  }

  _revealNow() {
    if (this._revealTimer) { this._clearTimer(this._revealTimer); this._revealTimer = null; }
    this._doReveal();
    this._changed();
  }

  _doReveal() {
    const m = this.current;
    if (!m || !this.buffer) return;
    this._anchor = m.line;
    this._reveal?.(this.buffer.paneId, m, tmuxSearchFor(m.text, this.query, this));
  }

  _changed() {
    this._onChange?.(this);
  }
}
