// The Diagnostics group: advanced settings few people need (item 342, user 2026-12-08: the
// WebGL renderer "is really an advanced setting that no one is going to use", so it left
// Terminal). The iPhone app draws this group on its own Settings > Diagnostics page.
//
// WebGL renderer: shared (the store's `renderer` section, every browser on this tmux server);
// read once when a terminal starts, so it takes effect on reload. Its storage key
// (tmuxtogo-webgl, state renderer.webgl) is unchanged by the move; ProseLayer and the Prose
// text entries (terminal.js) read it through readWebgl.
export const readWebgl = (deps, win) => {
  const r = deps?.stateStore?.section?.('renderer') || {};
  return r.webgl === undefined ? win?.tmuxtogo_webgl === true : r.webgl === true;
};

export const diagnosticsGroup = Object.freeze({
  id: 'diagnostics',
  label: 'Diagnostics',
  entries: (env = {}) => [
    {
      id: 'diagnostics.webgl',
      label: 'WebGL renderer',
      help: 'Draws the terminal on the graphics chip instead of as page text: smoother scrolling and less CPU work with big windows, many split views or fast output (builds, logs). Off by default because it cannot borrow symbols from other fonts, so some characters (●, ⎿, ✓, box lines) may show as empty boxes unless your terminal font has them. Takes effect when the page reloads.',
      kind: 'toggle',
      scope: 'shared',
      read: (deps) => readWebgl(deps, env.win ?? globalThis.window),
      write: (deps, v) => {
        const r = deps?.stateStore?.section?.('renderer') || {};
        if (r.webgl === v) return true;
        return deps?.stateStore?.patchSection?.('renderer', { webgl: v }) === true;
      },
    },
  ],
});
