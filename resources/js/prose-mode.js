// Smart text, the one prose switch (items 278, 302): on ('smart', prose rows in the system UI
// font, prose-layer.js) or off ('mono', every row in the terminal's monospace font). ON by
// default; off means monospace everywhere, whatever any application says. When on, an
// application set to "Always monospace" keeps its panes monospace (applications.js).
//
// The desktop keeps the choice in this browser's local storage: only "off" is stored ('mono').
// A stored 'smart' (an older choice) reads as on, and nothing stored is on, the default. (Before
// item 302 the default was off and choosing Monospace stored nothing, so such a choice cannot
// be told from never choosing: it now reads as on.)
//
// `?prose=1` / `?prose=0` (and `?prose=debug`: on plus the debug readout) in the page URL
// overrides the stored choice for the life of the page; flipping the switch (settings, the
// Tools tray or the chord) ends the override and stores the choice.
//
// Pure apart from the default storage/location, so test/prose-mode.test.mjs injects both.

export const PROSE_KEY = 'tmuxtogo-prose-text';
export const PROSE_MODES = Object.freeze(['mono', 'smart']);
export const PROSE_DEFAULT = 'smart';
export const WEBGL_REASON = 'Needs the standard renderer: the WebGL renderer is on (Terminal > WebGL renderer), so text stays monospace.';

const local = () => { try { return globalThis.localStorage ?? null; } catch (e) { return null; } };

// The URL flag: 'smart' for ?prose=1, 'mono' for ?prose=0, else null.
export function urlProse(search) {
  try {
    const v = new URLSearchParams(search ?? globalThis.location?.search ?? '').get('prose');
    if (v === '1' || v === 'smart' || v === 'debug') return 'smart';
    if (v === '0' || v === 'mono') return 'mono';
  } catch (e) { /* no URL: no flag */ }
  return null;
}

// ?prose=debug: Smart for the page, with the debug readout on (why each row is drawn as
// it is: the gate, the block reason, the cursor, the selection; the pane's program).
export function urlDebug(search) {
  try { return new URLSearchParams(search ?? globalThis.location?.search ?? '').get('prose') === 'debug'; } catch (e) { return false; }
}

// The screen-wide gate (alternate screen / mouse → the pane in monospace unless its program is
// a prose program) is a switch while the user evaluates without it (2026-12-03): OFF by
// default; `?prose-gate=1` turns it on for the page, `?prose-gate=0` off; setGate() stores it.
export const PROSE_GATE_KEY = 'tmuxtogo-prose-gate';
export function urlGate(search) {
  try {
    const v = new URLSearchParams(search ?? globalThis.location?.search ?? '').get('prose-gate');
    return v === '1' ? true : v === '0' ? false : null;
  } catch (e) { return null; }
}

// Markdown marks (Terminal > Markdown marks; prose-markdown.js): code spans monospace with a
// tint, **bold** bold, inside prose runs. Its own switch, ON by default; no effect in Monospace.
// `?prose-md=1` / `?prose-md=0` for the page; setMd() stores it. Never touches the Text choice.
export const PROSE_MD_KEY = 'tmuxtogo-prose-md';
export function urlMd(search) {
  try {
    const v = new URLSearchParams(search ?? globalThis.location?.search ?? '').get('prose-md');
    return v === '1' ? true : v === '0' ? false : null;
  } catch (e) { return null; }
}

// Phone preview (item 278, user 2026-12-03: "a small test setting as the rough preview"): under a
// native host the app is the single writer. Its profile field `proseText` (host-bridge.js, feature
// proseText; the app's Settings > Diagnostics > "Prose text (preview)") turns Smart on, with
// Markdown marks, while it is true; false (or absent) keeps Monospace. The app's own switch is the
// one prose switch there (item 302); an application's Always monospace applies under it too. Under a host nothing else
// decides: not the stored choice, not ?prose=, not the chord; set() refuses. Before the bridge is
// installed the page reads the host's init profile, so a hosted page never draws a frame from this
// browser's stored choice.
const hostInit = () => {
  try {
    if (!globalThis.webkit?.messageHandlers?.tmuxToGoHost) return null;
    return globalThis.__tmuxToGoHostInit?.profile?.proseText === true;
  } catch (e) { return null; }
};

export function createProseMode({ storage = local, search, host = hostInit } = {}) {
  // null: no native host (the desktop); true/false: the host's proseText.
  let hostProse = typeof host === 'function' ? host() : (host ?? null);
  let override = urlProse(search);
  let debug = urlDebug(search);
  let gateOverride = urlGate(search);
  let mdOverride = urlMd(search);
  const subs = new Set();
  const store = () => (typeof storage === 'function' ? storage() : storage);
  const stored = () => {
    try { const v = store()?.getItem(PROSE_KEY); return PROSE_MODES.includes(v) ? v : PROSE_DEFAULT; } catch (e) { return PROSE_DEFAULT; }
  };
  const api = {
    get() {
      if (hostProse !== null) return hostProse ? 'smart' : 'mono';
      return override ?? stored();
    },
    overridden() { return override !== null; },
    // Under a native host: the host's flag decides (setHost); the page's own switches do nothing.
    hosted() { return hostProse !== null; },
    setHost(on) {
      const next = !!on;
      if (hostProse === next) return false;
      hostProse = next;
      for (const f of subs) { try { f(api.get()); } catch (e) { /* one listener must not stop the rest */ } }
      return true;
    },
    set(mode) {
      if (!PROSE_MODES.includes(mode)) return false;
      if (hostProse !== null) return false;
      override = null;
      try {
        if (mode === PROSE_DEFAULT) store()?.removeItem(PROSE_KEY);
        else store()?.setItem(PROSE_KEY, mode);
      } catch (e) { /* storage blocked: the choice lasts this page */ override = mode; }
      for (const f of subs) { try { f(mode); } catch (e) { /* one listener must not stop the rest */ } }
      return true;
    },
    toggle() { return api.set(api.get() === 'smart' ? 'mono' : 'smart'); },
    gate() {
      if (gateOverride !== null) return gateOverride;
      try { return store()?.getItem(PROSE_GATE_KEY) === '1'; } catch (e) { return false; }
    },
    setGate(on) {
      gateOverride = null;
      try { if (on) store()?.setItem(PROSE_GATE_KEY, '1'); else store()?.removeItem(PROSE_GATE_KEY); } catch (e) { gateOverride = !!on; }
      for (const f of subs) { try { f(api.get()); } catch (e) { /* one listener must not stop the rest */ } }
      return api.gate();
    },
    md() {
      if (hostProse !== null) return hostProse;
      if (mdOverride !== null) return mdOverride;
      try { return store()?.getItem(PROSE_MD_KEY) !== '0'; } catch (e) { return true; }
    },
    setMd(on) {
      mdOverride = null;
      try { if (on) store()?.removeItem(PROSE_MD_KEY); else store()?.setItem(PROSE_MD_KEY, '0'); } catch (e) { mdOverride = !!on; }
      for (const f of subs) { try { f(api.get()); } catch (e) { /* one listener must not stop the rest */ } }
      return api.md();
    },
    debug() { return debug; },
    setDebug(on) {
      debug = !!on;
      for (const f of subs) { try { f(api.get()); } catch (e) { /* one listener must not stop the rest */ } }
      return debug;
    },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
  };
  return api;
}

export const proseMode = createProseMode();

// Is a layer in this state drawing prose? Not when it is off, nor when a gate keeps the whole
// screen monospace ({ on: true, mono: true }: Always monospace, a full-screen program, splits).
export const proseDrawing = (state) => !!(state?.on && !state.mono);
