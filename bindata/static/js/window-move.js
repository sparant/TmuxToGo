// WHO MAY MOVE A WINDOW (item 303). One rule:
//
//   Only the person's own action on this device changes a shared tmux session's current
//   window. Everything the page does by itself follows tmux there.
//
// A view's main terminal in the primary view sits on a SHARED session: the base session
// (and whatever session the person hops it to), whose current window every other device and
// the ssh console show. Every other terminal (a split region, a named view's main terminal)
// has its own grouped session, whose current window is nobody else's.
//
// Before this rule, a page nobody was touching selected windows on the shared session: a
// reload or reconnect put back the window it had saved, an old copy of the layout was
// mirrored, a full-screen list closed by a layout change "undid" a browse that never
// happened, and a closed window made every attached page pick its own replacement. The
// person on another device saw their window change under them, with their typing in it.
//
// TerminalUnit.selectWindowAs and switchSessionAs ask here and are the only senders of the
// two messages (test/window-move-guard.test.mjs). A reason that is not listed moves nothing.

// The person, on this device, did something:
//   pick   chose a window or session (a tap, click, key, drag, a new window's landing)
//   step   stepped to a neighbouring window (arrows, a swipe, session ←/→)
//   close  closed, killed or unlinked something here, and the view moves on from it
//   undo   Escape / Go back: returns from their own browse
//   swap   picked, in this app's other window, the window this view was showing
export const PERSON = Object.freeze(['pick', 'step', 'close', 'undo', 'swap']);
// The page did something by itself:
//   restore  a reload or reconnect putting back what this view showed
//   mirror   another page's copy of the layout
//   repick   a window gone or taken, with nothing the person did here
//   land     a new terminal's first window
export const AUTOMATIC = Object.freeze(['restore', 'mirror', 'repick', 'land']);

// May this move be sent? `move`: 'select' (a session's current window) or 'switch' (which
// session this terminal's own client shows). `shared`: the terminal is on a shared session.
// On a shared session an automatic reason may do one thing: a restore may switch back to the
// session this device was in, which moves this connection's client and nobody else.
export function mayMove({ move, why, shared = true } = {}) {
  if (move !== 'select' && move !== 'switch') return false;
  const person = PERSON.includes(why);
  if (!person && !AUTOMATIC.includes(why)) return false;
  if (!shared || person) return true;
  return move === 'switch' && why === 'restore';
}

// Windows the person closed on this device, for the moment it takes tmux to say they are
// gone: moving a view on from one of these is their own action ('close'); a window that
// went for any other reason leaves the view where tmux put it.
export const CLOSED_HERE_MS = 60000;

export class ClosedHere {
  constructor() { this._at = new Map(); }
  note(ids, now = Date.now()) {
    for (const id of ids || []) if (id) this._at.set(id, now);
  }
  has(id, now = Date.now()) {
    const at = this._at.get(id);
    return at !== undefined && now - at < CLOSED_HERE_MS;
  }
}

// A trade made in this app's other window reaches this view through the shared layout with a
// swap mark. It is the person's action only while it is new: an old mark read late (a page
// that was asleep) is an old copy like any other.
export const SWAP_FRESH_MS = 10000;

export function swapWhy(mark, windowId, now = Date.now()) {
  if (!mark || !windowId) return 'mirror';
  const give = String(mark.give || '').replace(/^tmux:/, '');
  return give === windowId && now - (Number(mark.at) || 0) < SWAP_FRESH_MS ? 'swap' : 'mirror';
}
