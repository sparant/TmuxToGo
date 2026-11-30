// The not-yet-migrated surfaces' divergences from the tile-grid behaviour (item 233): see the
// header of tilegrid-surfaces.js. { driver: { surface: [check] } }. Each row is an audit finding
// (plan-artifacts/tile-grid-233/audit.md) that the baseline run on local-main reproduced; phases
// 4-8 delete the rows of the surface they migrate, phase 9 requires the table empty.
module.exports = {
  layout: {
  },
  paging: {
    'recents': ['snaps', 'dots-while-panning', 'swipe-lands-on-a-page'],
  },
  headers: {
  },
  select: {
  },
  hover: {
  },
  scrub: {
    'recents': ['hold-previews', 'slide-follows', 'lift-restores'],
  },
  edge: {
    'recents': ['zone-entry-one-page', 'reentry-steps-again', 'leading-zone-steps-back', 'none-past-the-end'],
  },
  keys: {
    'recents': ['arrows-then-enter-select', 'arrows-cross-pages', 'pagedown-turns-a-page', 'pageup-turns-back'],
  },
};
