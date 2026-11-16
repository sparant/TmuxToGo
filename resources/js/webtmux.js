// WebTmux — bootstrap. Creates the SplitManager, which owns the primary region
// (shared base session, in sync with the ssh console) plus any split regions the
// user adds (Ctrl+Alt+Enter, or the sidebar's "Split view" button). All terminal
// logic lives in TerminalUnit; all layout/focus/controls in SplitManager.
import { SplitManager } from './split-manager.js';
import { installKeyboardFollow } from './keyboard-follow.js';
import { installHostBridge } from './host-bridge.js';
import { hostInput } from './host-input.js';

// Register the custom elements (side-effect imports).
import './components/sidebar.js';
import './components/mobile-controls.js';
import './components/expose-overlay.js';
import './components/pip-overlay.js';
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

document.addEventListener('DOMContentLoaded', () => {
  // The phone's keyboard: keep the pane's bottom and the cursor above it — unless a
  // native host supplies the keyboard (host bridge hostInput).
  installKeyboardFollow(() => window.splitManager?.focusedUnit, { active: () => !hostInput.on });
  const app = document.getElementById('app');
  // Exposed for debugging / the mobile-controls compat path.
  window.splitManager = new SplitManager(app);
  hostBridge?.attach(window.splitManager);
});
