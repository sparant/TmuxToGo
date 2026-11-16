// WebTmux — bootstrap. Creates the SplitManager, which owns the primary region
// (shared base session, in sync with the ssh console) plus any split regions the
// user adds (Ctrl+Alt+Enter, or the sidebar's "Split view" button). All terminal
// logic lives in TerminalUnit; all layout/focus/controls in SplitManager.
import { SplitManager } from './split-manager.js';
import { installKeyboardFollow } from './keyboard-follow.js';
import { installHostBridge } from './host-bridge.js';
import { settings } from './settings-registry.js';
import { hostInput } from './host-input.js';
import { applyThemeCss, loadTheme, loadWeight, WEIGHTS } from './term-theme.js';
import { BUNDLED_FACE } from './font-family.js';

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
// Installed now so window.webtmuxHost exists as early as possible; it starts acting
// (and says hello) once the SplitManager is up.
const hostBridge = installHostBridge(window);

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

document.addEventListener('DOMContentLoaded', async () => {
  await fontReady;
  // The phone's keyboard: keep the pane's bottom and the cursor above it — unless a
  // native host supplies the keyboard (host bridge hostInput).
  installKeyboardFollow(() => window.splitManager?.focusedUnit, { active: () => !hostInput.on });
  const app = document.getElementById('app');
  // Exposed for debugging / the mobile-controls compat path.
  window.splitManager = new SplitManager(app);
  // The settings registry's writers and actions reach the components through the
  // manager, host or no host (the bridge attaches it again, with the panel region).
  settings.attach({ manager: window.splitManager });
  hostBridge?.attach(window.splitManager);
});
