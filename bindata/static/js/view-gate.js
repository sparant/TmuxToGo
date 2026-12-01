// Page taps while a `view` writer is present (plan-view-description.md 2.2): a tap that would
// change a panel's frame sends an `intent` message to the app instead, and the app answers with
// the next `view`. The desktop has no writer, so none of this is installed there.
//
//   page → app   { type: 'intent', intent: 'openPanel' | 'closePanel' | 'pick' | 'collapse',
//                  panel?: <page panel name>, collapsed?: boolean, rev }
//                { type: 'intent', intent: 'dockPinnedBar', docked: boolean, rev }
//                  the pinned bar's Float/Mount control (any route: its button, its menu, the
//                  tools, Settings) while the view decides it (profile pins viewDocked or
//                  viewFloating); the next view's pinnedBar.docked carries the answer
//                { type: 'intent', intent: 'focus', terminal: 'main' | 'other', rev }
//                  a tap on the terminal without the focus while both show (SplitManager
//                  focusByTap); the next view's focus moves it. A finger tap that is this
//                  intent posts nothing else: no raiseKeyboard, no cursorTap (item 217,
//                  TerminalUnit._focusTapOnly)
//                { type: 'intent', intent: 'windowPicked', panel: 'expose', rev }
//                  a tile picked in Exposé shown as the panel region (it stays): the app ends a find
//                  over it (the bar's Find Windows) like a close, and does nothing otherwise
//                { type: 'intent', intent: 'toolsTray', open: boolean, rev }
//                  the toolbar's own tray put out or back by the page (its tools button, its close,
//                  the tray folding when the sidebar opens) while the applied view carries
//                  `toolsTray` (feature viewToolsTray); the next view's toolsTray carries the
//                  answer. Under a view without the field the page toggles it itself, as before.
//                { type: 'intent', intent: 'closeView', view: 'main' | 'other', rev }
//                  one of the two views (profile `views: 'two'`) closed by hand while both are
//                  drawn: the app turns the other terminal off (closing the main one, with
//                  `promote`, so its window stays on screen in the main terminal; item 157)
//
// `rev` is the last view applied, so the app can tell an intent made on an old view.
//
// A tap on the terminal while a panel that a terminal tap closes is showing (the sidebar
// floating over the terminal, not pinned, not in the panel region) is that close and nothing
// else (worklist item 177, user 2026-11-26): `closePanel` for the panel, and no
// `raiseKeyboard`, no `cursorTap` for that tap (SplitManager._panelsAside returns true and
// the terminal unit stops there). The next tap, with no panel showing, raises the keyboard.
//
// The gate wraps the page's own entry points (Exposé's open and close, the sidebar's toggle,
// its dismissPanel and revealPanel,
// the panel region's show, the pinned bar's hide, the Last used overlay) once, at attach. The
// bridge's own changes run inside `run()` and pass straight through, and a call made inside
// another gated call (Exposé closing because the region shows another panel) is part of that
// call, not a tap of its own.
import { pinsByView } from './hosted-pins.js';

export function createViewGate({ post }) {
  let writer = false;
  let applying = 0;
  let depth = 0;
  let rev = null;
  let tray = false;
  const wrapped = new WeakMap();   // object -> Set of method names already wrapped

  const gate = {
    get writer() { return writer; },
    get rev() { return rev; },
    // The applied view carries `toolsTray`: the tray is the app's to put out or back.
    get tray() { return tray; },
    setTray(on) { tray = on === true; },
    // A view has been applied: from now on a tap is an intent.
    setWriter(on, r) { writer = on === true; if (Number.isInteger(r)) rev = r; },
    // The bridge's own changes (applying a view, a legacy command).
    run(fn) { applying++; try { return fn(); } finally { applying--; } },
    // A person's own act that arrives as a bridge command (a host key, Escape over a full-screen
    // panel): it runs as a tap, so under a view it posts an intent instead of changing the panel.
    asTap(fn) {
      const a = applying, d = depth;
      applying = 0; depth = 0;
      try { return fn(); } finally { applying = a; depth = d; }
    },
    // Wrap obj[name]. `intentFor` (called with the object as `this` and the arguments, before the
    // call) returns the intent for a tap that would change something, or null for one that would
    // not (it then runs as before). `answer` is what a suppressed call returns.
    wrap(obj, name, intentFor, answer) {
      if (!obj || typeof obj[name] !== 'function') return false;
      let done = wrapped.get(obj);
      if (!done) { done = new Set(); wrapped.set(obj, done); }
      if (done.has(name)) return false;
      done.add(name);
      const orig = obj[name];
      obj[name] = function gated(...args) {
        if (!writer || applying > 0 || depth > 0) {
          depth++;
          try { return orig.apply(this, args); } finally { depth--; }
        }
        let intent = null;
        try { intent = intentFor.apply(this, args); } catch { intent = null; }
        if (!intent) {
          depth++;
          try { return orig.apply(this, args); } finally { depth--; }
        }
        try { post({ type: 'intent', ...intent, rev }); } catch { /* a broken host must not break the page */ }
        return answer;
      };
      return true;
    },
  };
  return gate;
}

// The page's panel name for an intent (the app's Choices.Panel(pageName:)).
const SECTION = (s) => (s === 'windows' || s === 'marks' || s === 'clipboard' ? s : 'windows');

// Wrap the page's entry points on `manager` (and the panel host). Safe to call again: each
// method is wrapped once; lazily made parts (the Last used element) are wrapped when seen.
export function installGate(gate, manager, panels) {
  const ex = manager?.expose;
  if (ex) {
    gate.wrap(ex, 'openOverlay', function open(mode) {
      const queue = mode === 'queue';
      if (this.open && (this.mode === 'queue') === queue) return null;
      return { intent: 'openPanel', panel: queue ? 'workQueue' : 'expose' };
    }, undefined);
    gate.wrap(ex, 'closeOverlay', function close() {
      if (!this.open) return null;
      return { intent: 'closePanel', panel: this.mode === 'queue' ? 'workQueue' : 'expose' };
    }, undefined);
    // A tile picked in the panel region: Exposé stays beside the window, and the app is told
    // (it ends a find over Exposé with the pick; otherwise it changes nothing).
    gate.wrap(ex, 'regionPicked', function picked() {
      return this.open && this.region ? { intent: 'windowPicked', panel: 'expose' } : null;
    }, undefined);
  }
  const sb = manager?.sidebar;
  if (sb) {
    gate.wrap(sb, 'toggleCollapsed', function toggle() {
      const panel = SECTION(this.section);
      return this.collapsed || this._peeking
        ? { intent: 'openPanel', panel }
        : { intent: 'closePanel', panel };
    }, undefined);
    // The person's close and open other than the toggle (a pick that closes the list, Enter,
    // Escape, a tap into the terminal, a chord): the app's, as the toggle (worklist item 177:
    // a close made here was undone by the app's next view, so the panel came back). A peek is
    // the page's own notice, not the view's panel: it closes here as before.
    gate.wrap(sb, 'dismissPanel', function dismiss() {
      if (this.collapsed || this._peeking) return null;
      return { intent: 'closePanel', panel: SECTION(this.section) };
    }, undefined);
    gate.wrap(sb, 'revealPanel', function reveal() {
      if (!this.collapsed && !this._peeking) return null;
      return { intent: 'openPanel', panel: SECTION(this.section) };
    }, undefined);
  }
  if (panels) {
    gate.wrap(panels, 'show', function show(name) {
      if (name === this.panel) return null;
      if (name === 'none') return { intent: 'closePanel' };
      return { intent: 'pick', panel: name };
    }, true);
  }
  const pip = manager?.pip;
  if (pip) {
    gate.wrap(pip, 'setHidden', function hide(h) {
      return (!!h) === this._hidden ? null : { intent: h ? 'closePanel' : 'openPanel', panel: 'preview' };
    }, undefined);
    gate.wrap(pip, 'setFullOpen', function full(on) {
      if (!this._fullOn || (!!on) === this._fullOpen) return null;
      return { intent: on ? 'openPanel' : 'closePanel', panel: 'preview' };
    }, true);
    // Float or mount: the app's while its view decides it (a page without that writes the saved
    // value as before).
    gate.wrap(pip, 'setBarOverlay', function dock(float) {
      if (!pinsByView(this.hostProfile) || (!!float) === !!this.barFloating) return null;
      return { intent: 'dockPinnedBar', docked: !float };
    }, undefined);
  }
  // A tap on the terminal without the focus while both terminals show: the app's (the view's
  // `focus`). With one terminal, or on the focused one, the tap focuses as before.
  if (manager && typeof manager.focusByTap === 'function') {
    gate.wrap(manager, 'focusByTap', function tap(view) {
      if (typeof this.terminalOf !== 'function' || typeof this.focusedTerminal !== 'function') return null;
      const now = this.focusedTerminal();
      const which = this.terminalOf(view);
      if (!now || !which || which === now) return null;
      return { intent: 'focus', terminal: which };
    }, undefined);
  }
  // The toolbar's tray of tools: the app's while the applied view carries `toolsTray`.
  const tb = manager?.toolbar;
  if (tb && typeof tb._toggleTools === 'function') {
    gate.wrap(tb, '_toggleTools', function tray() {
      return gate.tray ? { intent: 'toolsTray', open: !this.toolsOpen } : null;
    }, undefined);
  }
  // One of the two views closed by hand (SplitManager.closeTwoView): the other terminal is the
  // app's to turn off.
  if (manager && typeof manager.closeTwoView === 'function') {
    gate.wrap(manager, 'closeTwoView', function closeTwo(view) {
      if (typeof this.twoViewClosable !== 'function' || !this.twoViewClosable(view)) return null;
      return { intent: 'closeView', view: view === this.units?.[0] ? 'main' : 'other' };
    }, true);
  }
  wrapLastUsed(gate, manager);
}

export function wrapLastUsed(gate, manager) {
  const lu = manager?.lastUsedPanel;
  if (!lu) return;
  gate.wrap(lu, 'showOverlay', function show() {
    return this.overlayOpen ? null : { intent: 'openPanel', panel: 'lastUsed' };
  }, undefined);
  gate.wrap(lu, 'hide', function hide() {
    return this.overlayOpen ? { intent: 'closePanel', panel: 'lastUsed' } : null;
  }, undefined);
}
