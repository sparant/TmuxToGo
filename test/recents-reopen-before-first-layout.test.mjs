// A socket reopened before the page's FIRST layout (the host ladder's reconnect(runId) while
// the connect is slow) is no reconnect: there is no view to return to, so the window the
// attach shows is the boot window, a visit inside the app (bootIsVisit), not a parked one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planReconnectLanding, planRestoreLanding, bootIsVisit } from '../resources/js/restore-view.js';

test('a reopen before any layout marks nothing seen, so the hosted boot window gets its tab', () => {
  // TerminalUnit._rememberOrRestore on the first layout with restorePending set and no
  // desired view yet (desiredWindowId/desiredSession are only set from a layout).
  const plan = planReconnectLanding({ primary: true, base: 'main', activeWindowId: '@0',
    windows: [{ id: '@0', index: 0 }], placements: [{ id: '@0', session: 'main' }], sessions: ['main'] });
  assert.equal(plan.markSeen, null, 'the boot window is left to the boot rule');
  assert.equal(plan.hop, null); assert.equal(plan.select, null);
  // …which, hosted, records it (same as a first layout with no reopen).
  assert.equal(planRestoreLanding({ view: null, bootId: '@0', session: 'main', bootVisit: bootIsVisit({ hosted: true }) }).markSeen, null);
});

test('a real reconnect still marks the parked window seen', () => {
  const plan = planReconnectLanding({ primary: true, base: 'main', activeWindowId: '@0',
    desiredSession: 'main', desiredWindowId: '@0', windows: [{ id: '@0', index: 0 }] });
  assert.equal(plan.markSeen, '@0');
});
