// The surface registry of the desktop layout-invariant driver (item 254,
// verify-desktop-layout.js), kept free of dependencies so the coverage lint
// (test/desktop-layout-coverage.test.mjs) can read it with plain node.
//
// The rule the lint enforces: EVERY module in resources/js/components/ (each one defines a
// custom element that draws a panel, a bar, an overlay or a grid, or renders a section of
// one) is named by a surface below or by an EXEMPT entry with its reason. A new component
// therefore cannot ship without the desktop layout check opening it — or a written reason why
// a desktop never draws it. Each surface id must have a scenario in the driver (it fails
// "surface <id> has no scenario" otherwise).
'use strict';

const SURFACES = [
  { id: 'sidebar', components: ['sidebar.js', 'sidebar-copy.js', 'services-group.js'],
    what: 'the Windows sidebar with every section: Sessions, Windows (session view and all), Captures/Marks, Clipboard, Services; mounted and floating' },
  { id: 'toolbar', components: ['toolbar.js'], what: 'the toolbar row: recents tabs, status, the find row' },
  { id: 'pinned', components: ['pip-overlay.js'], what: 'Pinned: the docked bar (desktop) and the grid in a panel region' },
  { id: 'expose', components: ['expose-overlay.js'], what: 'Exposé and the Work Queue (one element, two modes), full screen and in a region' },
  { id: 'last-used', components: ['last-used-panel.js'], what: 'the Last used panel in a panel region' },
  { id: 'split', components: ['region-head.js'], what: 'a split view: two regions and their heads' },
  { id: 'shortcuts', components: ['shortcuts-overlay.js'], what: 'the keyboard shortcuts overlay' },
  { id: 'help', components: ['help-overlay.js'], what: 'the help overlay (its callouts)' },
  { id: 'applications', components: ['applications-panel.js'], what: 'Settings > Applications: the list and an application\'s detail, over the page' },
];

const EXEMPT = [
  { component: 'mobile-controls.js', why: 'the touch key row: drawn only on a touch screen without a hardware keyboard, never on a desktop (verify-phone-width.js, verify-touch-*.js)' },
  { component: 'mru-switcher.js', why: 'shown only while the Ctrl+Alt+L chord is held, centred over the page by design (verify-mru-switcher.js)' },
  { component: 'split-chooser.js', why: 'a transient popup anchored at the pointer that asked for it; its placement is popup-place.js (test/popup-place.test.mjs)' },
];

// The components the registry does not cover, and registry entries that are broken:
// { uncovered: [file], stale: [file], noReason: [file] }.
function coverage(files, surfaces = SURFACES, exempt = EXEMPT) {
  const named = new Set();
  for (const s of surfaces) for (const c of s.components || []) named.add(c);
  const ex = new Map(exempt.map((e) => [e.component, e.why]));
  const js = files.filter((f) => f.endsWith('.js'));
  return {
    uncovered: js.filter((f) => !named.has(f) && !ex.has(f)),
    stale: [...named, ...ex.keys()].filter((f) => !js.includes(f)),
    noReason: exempt.filter((e) => !(typeof e.why === 'string' && e.why.trim().length >= 10)).map((e) => e.component),
  };
}

module.exports = { SURFACES, EXEMPT, coverage };
