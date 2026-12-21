// When the page may tell tmux its terminal's size (tmuxtogo-ios, 2026-12-21 18:17).
//
// Under a native host that writes the page's view (the iPhone app: its init object says
// `view: true`), the page's layout is the app's to decide, and until the app's first view has
// been applied it is a guess: the init profile, computed before the app knew the page's
// features. A size measured from it is a terminal nobody will see — on the phone a 17-column
// one, the pinned bar docked beside it — and tmux, told it, resized the window and the program
// in it redrew its whole screen at that width (Claude Code wrapping at 16 columns) before the
// next view moved the layout again. So:
//
//   HOLD.  While the host writes the view and none has been applied in this document, no size
//          goes to tmux (TerminalUnit.sendResize returns at once). tmux keeps the attach's size.
//   RELEASE. The first view applied (host-bridge.js applyView) releases it, once per document:
//          each terminal refits from the layout the view put up and its size goes the way every
//          box change does, once it holds still (resize-settle.js): a panel the view hides can
//          leave a frame later, and the size before that is still the guess. No timer of its own.
//
// A page without such a host (a desktop browser, an older app without `view` in its init) is
// never held.
//
// Pure (no DOM): test/size-hold.test.mjs.

export function createSizeHold({ expectsView = false } = {}) {
  let held = expectsView === true;
  const waiters = new Set();
  return {
    // No size may go to tmux now.
    get held() { return held; },
    // A view was applied. True the first time (the hold ended now): every waiter is called.
    viewApplied() {
      if (!held) return false;
      held = false;
      for (const f of [...waiters]) { try { f(); } catch (e) { /* one terminal's failure is not the others' */ } }
      return true;
    },
    // `f` runs when the hold ends; returns the way to stop waiting (a terminal torn down).
    onRelease(f) {
      if (typeof f !== 'function') return () => {};
      waiters.add(f);
      return () => waiters.delete(f);
    },
  };
}

// The page's one hold, from the host's init object (set before any module runs).
export const sizeHold = createSizeHold({
  expectsView: globalThis.window?.__tmuxToGoHostInit?.view === true,
});
