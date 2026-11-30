// The not-yet-migrated surfaces' divergences from the tile-grid behaviour (item 233): see the
// header of tilegrid-surfaces.js. { driver: { surface: [check] } }. Each row is an audit finding
// (plan-artifacts/tile-grid-233/audit.md) that the baseline run on local-main reproduced; phases
// 4-8 delete the rows of the surface they migrate, phase 9 requires the table empty.
module.exports = {
  layout: {
    'pinned-full': ['axis'],
    'pinned-book': ['axis'],
    'last-book': ['axis'],
    'expose-propped': ['axis'],
  },
  paging: {
    'pinned-bar': ['snaps', 'dots', 'dot-jump', 'dot-drag', 'swipe-lands-on-a-page'],
    'expose-full': ['snaps', 'dots', 'dot-jump', 'dot-drag', 'swipe-lands-on-a-page'],
    'recents': ['snaps', 'dots-while-panning', 'swipe-lands-on-a-page'],
    'last-book': ['swipe-lands-on-a-page'],
    'expose-book': ['snaps', 'dots', 'dot-jump', 'dot-drag', 'swipe-lands-on-a-page'],
    'queue-book': ['snaps', 'dots', 'dot-jump', 'dot-drag', 'swipe-lands-on-a-page'],
    'sidebar-book': ['snaps', 'dots', 'dot-jump', 'dot-drag', 'swipe-lands-on-a-page'],
    'last-propped': ['swipe-lands-on-a-page'],
    'expose-propped': ['snaps', 'dots', 'dot-jump', 'dot-drag', 'swipe-lands-on-a-page'],
    'sidebar-propped': ['snaps', 'dots', 'dot-jump', 'dot-drag', 'swipe-lands-on-a-page'],
  },
  headers: {
    'expose-full': ['header-repeated-per-page'],
    'expose-book': ['header-repeated-per-page'],
    'queue-book': ['header-repeated-per-page'],
    'sidebar-book': ['header-repeated-per-page'],
    'expose-propped': ['header-repeated-per-page'],
    'sidebar-propped': ['header-repeated-per-page'],
  },
  select: {
  },
  hover: {
    'expose-book': ['hover-previews', 'retargets'],
    'queue-book': ['hover-previews', 'retargets'],
  },
  scrub: {
    'recents': ['hold-previews', 'slide-follows'],
    'sidebar-book': ['hold-previews'],
    'sidebar-propped': ['hold-previews', 'slide-follows'],
  },
  edge: {
    'pinned-bar': ['none-past-the-end'],
    'expose-full': ['zone-entry-one-page', 'staying-steps-no-more', 'reentry-steps-again', 'leading-zone-steps-back', 'none-past-the-end'],
    'recents': ['zone-entry-one-page', 'reentry-steps-again', 'leading-zone-steps-back', 'none-past-the-end'],
    'last-book': ['zone-entry-one-page', 'reentry-steps-again', 'leading-zone-steps-back'],
    'expose-book': ['zone-entry-one-page', 'staying-steps-no-more', 'reentry-steps-again', 'leading-zone-steps-back', 'none-past-the-end'],
    'queue-book': ['zone-entry-one-page', 'staying-steps-no-more', 'reentry-steps-again', 'leading-zone-steps-back', 'none-past-the-end'],
    'sidebar-book': ['zone-entry-one-page', 'reentry-steps-again', 'leading-zone-steps-back', 'none-past-the-end'],
    'last-propped': ['zone-entry-one-page', 'reentry-steps-again', 'leading-zone-steps-back'],
    'expose-propped': ['zone-entry-one-page', 'staying-steps-no-more', 'reentry-steps-again', 'leading-zone-steps-back'],
    'sidebar-propped': ['zone-entry-one-page', 'reentry-steps-again', 'leading-zone-steps-back', 'none-past-the-end'],
  },
  keys: {
    'pinned-bar': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'pinned-full': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'expose-full': ['arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'recents': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'pinned-book': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'last-book': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'expose-book': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'queue-book': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'sidebar-book': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'pinned-propped': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'last-propped': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'expose-propped': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
    'sidebar-propped': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
  },
};
