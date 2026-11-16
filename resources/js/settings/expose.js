// Exposé's settings (components/expose-overlay.js): Show, Search, Grid and Sort,
// all in the shared store's `expose` section, so every browser on this tmux server
// sees the same. Exposé draws them from the registry and changes them only through
// settings.set; it re-reads them in its store subscription.
//
// Show (`expose.statusFilter`) is `inView`: the page keeps drawing it in Exposé's
// header, as one compact control beside the filter, even while a host has taken the
// group over (the user's decision, 2026-11-16).
import { STATUS_FILTERS, normalizeStatusFilter } from '../stoplight.js';
import { GRID_SIZES, normalizeGrid } from '../expose-density.js';

const section = (deps) => deps?.stateStore?.section?.('expose') || {};

// Write one field of the shared `expose` section; nothing to write when it already
// holds the value. False when the store refuses (it is applying a remote blob).
const patch = (deps, field, value, current) => {
  if (current === value) return true;
  return deps?.stateStore?.patchSection?.('expose', { [field]: value }) === true;
};

export const SORTS = Object.freeze([
  { value: 'session', label: 'Session / window' },
  { value: 'recent', label: 'Last accessed' },
]);

export const readSort = (deps) => (section(deps).sort === 'recent' ? 'recent' : 'session');
export const readSearchBuffers = (deps) => section(deps).searchBuffers === true;
export const readStatusFilter = (deps) => normalizeStatusFilter(section(deps).statusFilter);
export const readGrid = (deps) => normalizeGrid(section(deps).grid);

export const exposeGroup = Object.freeze({
  id: 'expose',
  label: 'Exposé',
  entries: () => [
    {
      id: 'expose.statusFilter',
      label: 'Show',
      help: 'Which windows Exposé shows, by what they are doing.',
      kind: 'choice',
      scope: 'shared',
      inView: true,
      options: STATUS_FILTERS.map((f) => ({ value: f.id, label: f.label })),
      read: readStatusFilter,
      write: (deps, v) => patch(deps, 'statusFilter', v, readStatusFilter(deps)),
    },
    {
      id: 'expose.searchBuffers',
      label: 'Search',
      help: "What the filter matches: names only, or each window's output too.",
      kind: 'choice',
      scope: 'shared',
      options: [{ value: false, label: 'Names' }, { value: true, label: 'Names + output' }],
      read: readSearchBuffers,
      write: (deps, v) => patch(deps, 'searchBuffers', v, readSearchBuffers(deps)),
    },
    {
      id: 'expose.grid',
      label: 'Grid',
      help: 'How many windows fit on one screen.',
      kind: 'choice',
      scope: 'shared',
      options: GRID_SIZES.map((n) => ({ value: n, label: `${n}×${n}` })),
      read: readGrid,
      write: (deps, v) => patch(deps, 'grid', v, readGrid(deps)),
    },
    {
      id: 'expose.sort',
      label: 'Sort',
      kind: 'choice',
      scope: 'shared',
      options: SORTS.map((s) => ({ ...s })),
      read: readSort,
      write: (deps, v) => patch(deps, 'sort', v, readSort(deps)),
    },
  ],
});
