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

// The page is always exactly the VISIBLE area, so it never has anything to scroll.
// Every terminal is fitted to its box and tmux is sized to match, so normally that
// is automatic — except on a phone, where the on-screen keyboard shrinks the
// visual viewport and not the layout one: the bottom of the page (the prompt) slid
// under the keyboard and could only be reached by dragging the page, which a swipe
// over the terminal no longer does (it scrolls tmux). Sizing <html> to the visual
// viewport makes the terminals re-fit above the keyboard via their ResizeObserver.
// Skipped while pinch-zoomed (scale > 1), where the smaller viewport is a zoom,
// not a keyboard.
function fitPageToVisibleArea() {
  const vv = window.visualViewport;
  if (!vv) return;
  const fit = () => {
    if (vv.scale > 1.01) return;
    document.documentElement.style.height = `${Math.round(vv.height)}px`;
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}

document.addEventListener('DOMContentLoaded', () => {
  fitPageToVisibleArea();
  const app = document.getElementById('app');
  // Exposed for debugging / the mobile-controls compat path.
  window.splitManager = new SplitManager(app);
});
