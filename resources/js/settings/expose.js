// Exposé's settings (components/expose-overlay.js): Show, Search, Grid and Sort,
// all in the shared store's `expose` section, so every browser on this tmux server
// sees the same. Exposé draws them from the registry and changes them only through
// settings.set; it re-reads them in its store subscription.
//
// None of them is `inView`. Show used to be (one compact menu beside the filter while
// a host had taken the group over); since 2026-11-16 the compact header shows only the
// filter and an options button (the user: "we only need the type filter visible"), so
// a host that takes the group over draws Show too (the button opens its settings).
import { STATUS_FILTERS, normalizeStatusFilter } from '../stoplight.js';
import { WORK_QUEUE_GROUPS, normalizeQueueShown } from '../work-queue.js';
import { GRID_SIZES, normalizeGrid, gridLabel } from '../expose-density.js';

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

// The Work Queue's chips (components/expose-overlay.js, mode 'queue'): one toggle per
// group, shown unless switched off. Stored as `queue<Id>: false` in the `expose` section.
const queueField = (id) => `queue${id[0].toUpperCase()}${id.slice(1)}`;
export const QUEUE_FIELDS = Object.freeze(Object.fromEntries(WORK_QUEUE_GROUPS.map((g) => [g.id, queueField(g.id)])));
export const readQueueShown = (deps) => {
  const sec = section(deps);
  return normalizeQueueShown(Object.fromEntries(WORK_QUEUE_GROUPS.map((g) => [g.id, sec[queueField(g.id)] !== false])));
};
const queueEntry = (g) => ({
  id: `expose.${queueField(g.id)}`,
  label: `Work Queue: ${g.label}`,
  help: `Show the windows that are ${g.hint} in the Work Queue.`,
  kind: 'toggle',
  scope: 'shared',
  read: (deps) => readQueueShown(deps)[g.id],
  write: (deps, v) => patch(deps, queueField(g.id), v, readQueueShown(deps)[g.id]),
});

export const exposeGroup = Object.freeze({
  id: 'expose',
  label: 'Exposé',
  entries: () => [
    {
      id: 'expose.statusFilter',
      label: 'Show based on Work Status',
      help: 'The stoplight: red = out of work (waiting for work to do), yellow = needs an answer from you, green = working, hollow green = working in the background and free to take input. Exposé can show only the windows in one of these states.',
      kind: 'choice',
      scope: 'shared',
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
      help: 'How many windows fit on one screen. 3×3 (adaptive) shows 2×2 on a phone-sized screen and 3×2 or 2×3 when Exposé has half the screen.',
      kind: 'choice',
      scope: 'shared',
      options: GRID_SIZES.map((n) => ({ value: n, label: gridLabel(n) })),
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
    ...WORK_QUEUE_GROUPS.map(queueEntry),
  ],
});
