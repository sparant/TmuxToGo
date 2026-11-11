// WebTmux — bootstrap. Creates the SplitManager, which owns the primary region
// (shared base session, in sync with the ssh console) plus any split regions the
// user adds (Ctrl+Alt+Enter, or the sidebar's "Split view" button). All terminal
// logic lives in TerminalUnit; all layout/focus/controls in SplitManager.
import { SplitManager } from './split-manager.js';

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

// The phone's keyboard covers the bottom of the page without resizing it, and a
// two-finger drag can scroll the page to see under it (terminal-unit.js
// _panPage). When the keyboard goes away the page fits the screen again, so put
// it back at the top rather than leave it shifted with nothing to scroll.
function resetPanWhenKeyboardCloses() {
  const vv = window.visualViewport;
  if (!vv) return;
  vv.addEventListener('resize', () => {
    if (vv.height >= window.innerHeight - 1 && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  resetPanWhenKeyboardCloses();
  const app = document.getElementById('app');
  // Exposed for debugging / the mobile-controls compat path.
  window.splitManager = new SplitManager(app);
});
