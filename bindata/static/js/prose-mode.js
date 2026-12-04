// Prose font switch (item 278): Terminal > Text — 'mono' (every row in the terminal's
// monospace font, exactly as before) or 'smart' (prose rows in the system UI font,
// prose-layer.js). Default 'mono'.
//
// Phase 1 (desktop prototype) keeps the choice in this browser's localStorage; the
// view profile's look section is phase 4's (the phone), with the app's profile.
//
// `?prose=1` / `?prose=0` (and `?prose=debug`: Smart plus the debug readout) in the page URL overrides the stored choice for the life of
// the page (a quick trial); choosing in the settings, the Tools tray or the chord ends
// the override and stores the choice.
//
// Pure apart from the default storage/location, so test/prose-mode.test.mjs injects both.

export const PROSE_KEY = 'webtmux-prose-text';
export const PROSE_MODES = Object.freeze(['mono', 'smart']);
export const PROSE_DEFAULT = 'mono';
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

export function createProseMode({ storage = local, search } = {}) {
  let override = urlProse(search);
  let debug = urlDebug(search);
  const subs = new Set();
  const store = () => (typeof storage === 'function' ? storage() : storage);
  const stored = () => {
    try { const v = store()?.getItem(PROSE_KEY); return PROSE_MODES.includes(v) ? v : PROSE_DEFAULT; } catch (e) { return PROSE_DEFAULT; }
  };
  const api = {
    get() { return override ?? stored(); },
    overridden() { return override !== null; },
    set(mode) {
      if (!PROSE_MODES.includes(mode)) return false;
      override = null;
      try {
        if (mode === PROSE_DEFAULT) store()?.removeItem(PROSE_KEY);
        else store()?.setItem(PROSE_KEY, mode);
      } catch (e) { /* storage blocked: the choice lasts this page */ override = mode; }
      for (const f of subs) { try { f(mode); } catch (e) { /* one listener must not stop the rest */ } }
      return true;
    },
    toggle() { return api.set(api.get() === 'smart' ? 'mono' : 'smart'); },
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
