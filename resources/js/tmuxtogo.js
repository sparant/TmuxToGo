// TmuxToGo — bootstrap. Creates the SplitManager, which owns the primary region
// (shared base session, in sync with the ssh console) plus any split regions the
// user adds (Ctrl+Alt+Enter, or the sidebar's "Split view" button). All terminal
// logic lives in TerminalUnit; all layout/focus/controls in SplitManager.
import { SplitManager } from './split-manager.js';
import { installKeyboardFollow } from './keyboard-follow.js';
import { installHostBridge } from './host-bridge.js';
import { installLauncher } from './launcher-boot.js';
import { readLaunchFragment } from './launch-fragment.js';
import { settings } from './settings-registry.js';
import { copyBuffers } from './copy-buffer-store.js';
import { hostInput } from './host-input.js';
import { applyThemeCss, loadTheme, loadWeight, WEIGHTS } from './term-theme.js';
import { BUNDLED_FACE } from './font-family.js';
import { pickedElsewhere } from './view-profile.js';

// Register the custom elements (side-effect imports).
import './components/sidebar.js';
import './components/mobile-controls.js';
import './components/expose-overlay.js';
import './components/pip-overlay.js';
import './components/last-used-panel.js';
import './components/toolbar.js';
import './components/shortcuts-overlay.js';
import './components/mru-switcher.js';
import './components/split-chooser.js';
import './components/help-overlay.js';
import './components/region-head.js';

// A native host's bridge (the iPhone app): null, and nothing defined, in a browser.
// Installed now so window.tmuxToGoHost exists as early as possible; it starts acting
// (and says hello) once the SplitManager is up.
const hostBridge = installHostBridge(window);

// An adopted tmuxtogo's launcher token arrives in the address's fragment (launch-fragment.js).
readLaunchFragment(window);

// The page's colours follow this browser's terminal theme from the first paint.
applyThemeCss(loadTheme());

// xterm measures its cell once, when a terminal opens, in whatever face is loaded
// at that instant. The bundled face is a web font, so start fetching it now (the
// regular weight this browser uses, and bold) and hold the terminals until it is
// in — capped, so a slow or failed fetch costs at most a moment and then the
// fallback stack draws until the refit in terminal-unit.js picks the face up.
const FONT_WAIT_MS = 1500;
function bundledFontReady() {
  const fonts = document.fonts;
  if (!fonts?.load) return Promise.resolve();
  const weight = WEIGHTS[loadWeight()];
  const loads = Promise.all([weight, '700'].map((w) => fonts.load(`${w} 16px "${BUNDLED_FACE}"`)));
  return Promise.race([loads, new Promise((r) => setTimeout(r, FONT_WAIT_MS))]).catch(() => {});
}
const fontReady = bundledFontReady();

// xterm's stylesheet is loaded without holding up the first paint (index.html swaps
// its media to 'all' on load or error); xterm measures with it, so no terminal opens
// before it is in. A failed fetch goes on without it, as a blocking link would have.
function xtermCssReady() {
  const link = document.getElementById('ttg-xterm-css');
  if (!link || link.media === 'all') return Promise.resolve();
  return new Promise((resolve) => {
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', resolve, { once: true });
  });
}

// Another page of this browser picked a different view profile: follow it.
window.addEventListener('storage', (e) => { if (pickedElsewhere(e)) location.reload(); });

document.addEventListener('DOMContentLoaded', async () => {
  await Promise.all([fontReady, xtermCssReady()]);
  // The phone's keyboard: keep the pane's bottom and the cursor above it — unless a
  // native host supplies the keyboard (host bridge hostInput).
  installKeyboardFollow(() => window.splitManager?.focusedUnit, { active: () => !hostInput.on });
  const app = document.getElementById('app');
  // Exposed for debugging / the mobile-controls compat path.
  window.splitManager = new SplitManager(app);
  // The settings registry's writers and actions reach the components through the
  // manager, host or no host (the bridge attaches it again, with the panel region).
  settings.attach({ manager: window.splitManager, clipboard: copyBuffers });
  hostBridge?.attach(window.splitManager);
  // Through tmuxtogo-launch the launcher's ladder may own recovery (launcher-link.js); probes once.
  installLauncher({ manager: window.splitManager, hosted: !!hostBridge });
});
