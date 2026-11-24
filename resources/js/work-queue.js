// The Work Queue view's vocabulary and arithmetic (components/expose-overlay.js,
// mode 'queue'): Exposé's window tiles grouped by what the window reports in
// @wt_working, in the order a person works through them. Pure, so the grouping, the
// sorting and the chip filtering are tested without a page.
//
//   Needs you        '2'  amber, prompting: blocked until you answer
//   Stopped          '0'  red, run out of work (idle)
//   Busy but green   '3'  green ring, waiting on work it started (background)
//   Busy             '1'  green, running a turn
//
// The ids are the status filter's (stoplight.js STATUS_FILTERS), so one state has one
// name everywhere. A window that reports nothing ('') is in no group: it is not in the
// queue, as it is not in any of Exposé's status filters but All.
import { matchesStatus } from './stoplight.js';

export const WORK_QUEUE_GROUPS = Object.freeze([
  Object.freeze({ id: 'attention',  label: 'Needs you',      hint: 'amber: blocked until you answer' }),
  Object.freeze({ id: 'idle',       label: 'Stopped',        hint: 'red: has run out of work to do' }),
  Object.freeze({ id: 'background', label: 'Busy but green', hint: 'green ring: waiting on work it started; free to take input' }),
  Object.freeze({ id: 'working',    label: 'Busy',           hint: 'green: running a turn right now' }),
]);

export const WORK_QUEUE_IDS = Object.freeze(WORK_QUEUE_GROUPS.map((g) => g.id));

/** The group a @wt_working value belongs to, or '' when it reports nothing. */
export function queueGroupOf(working) {
  for (const g of WORK_QUEUE_GROUPS) if (matchesStatus(working, g.id)) return g.id;
  return '';
}

/** `shown` (a map id -> boolean, anything else) as a total map: unknown or missing = shown. */
export function normalizeQueueShown(shown) {
  const out = {};
  for (const id of WORK_QUEUE_IDS) out[id] = !(shown && typeof shown === 'object' && shown[id] === false);
  return out;
}

/**
 * Group `entries` (each with a `windowId`) by `working` (a Map windowId -> value).
 * Returns { groups, counts }: `counts` is every group's size whatever is shown (the
 * chips' numbers); `groups` is the shown groups that have windows, in queue order, each
 * { id, label, entries } with the entries in their incoming (sort) order.
 */
export function groupQueue(entries, working, shown) {
  const show = normalizeQueueShown(shown);
  const by = Object.fromEntries(WORK_QUEUE_IDS.map((id) => [id, []]));
  for (const e of entries || []) {
    const id = queueGroupOf((working && working.get(e.windowId)) || '');
    if (id) by[id].push(e);
  }
  const counts = {};
  const groups = [];
  for (const g of WORK_QUEUE_GROUPS) {
    counts[g.id] = by[g.id].length;
    if (show[g.id] && by[g.id].length) groups.push({ id: g.id, label: g.label, entries: by[g.id] });
  }
  return { groups, counts };
}

/** The tiles in queue order, flattened (what the grid draws, and the cursor walks). */
export function queueEntries(entries, working, shown) {
  return groupQueue(entries, working, shown).groups.flatMap((g) => g.entries);
}

/** Flip one group's chip: the new shown map (unknown id: unchanged). */
export function toggleQueueGroup(shown, id) {
  const next = normalizeQueueShown(shown);
  if (id in next) next[id] = !next[id];
  return next;
}
