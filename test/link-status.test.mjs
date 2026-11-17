// Unit tests for link-status.js — the connection's three colours (green / orange / red)
// and what a socket does when the host says its tunnel is back (`reconnect`).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  regionStatus, linkSummary, reviveAction, LIVE, SLOW, RECONNECTING, LOST,
  STUCK_CONNECTING_MS, REVIVE_PROBE_MS,
} from '../resources/js/link-status.js';

const open = (state = 'live', mute = false) => ({ connected: true, connecting: false, wasClosed: false, retrying: false, state, mute });

test('one region: open sockets are judged by link-health, closed ones by whether they are retried', () => {
  assert.equal(regionStatus(open()), LIVE);
  assert.equal(regionStatus(open('slow')), SLOW);
  assert.equal(regionStatus(open('lost', true)), LOST, 'mute: nobody retries it');
  assert.equal(regionStatus(open('lost', false)), LOST, 'offline');
  // The first connect is orange, not green and not red.
  assert.equal(regionStatus({ connected: false, connecting: true, wasClosed: false, retrying: true }), RECONNECTING);
  // A closed socket with a retry coming: orange.
  assert.equal(regionStatus({ connected: false, connecting: false, wasClosed: true, retrying: true }), RECONNECTING);
  // …without one (a server started without --reconnect): red.
  assert.equal(regionStatus({ connected: false, connecting: false, wasClosed: true, retrying: false }), LOST);
  // Not opened and not opening yet: nothing to say.
  assert.equal(regionStatus({ connected: false, connecting: false, wasClosed: false, retrying: false }), LIVE);
  assert.equal(regionStatus(null), LIVE);
});

test('the page: red over orange over green; slow ranks under reconnecting', () => {
  assert.equal(linkSummary([]).state, LIVE);
  assert.equal(linkSummary([open(), open()]).state, LIVE);
  assert.equal(linkSummary([open(), open('slow')]).state, SLOW);
  const retry = { connected: false, connecting: true, wasClosed: true, retrying: true };
  assert.equal(linkSummary([open('slow'), retry]).state, RECONNECTING);
  assert.equal(linkSummary([retry, open('lost', true)]).state, LOST, 'a mute region needs the person: red wins');
  const s = linkSummary([retry, open('lost', true), open('slow')]);
  assert.deepEqual({ closed: s.closed, retrying: s.retrying, mute: s.mute, slow: s.slow, dead: s.dead },
    { closed: 1, retrying: 1, mute: 1, slow: 1, dead: 0 });
});

test('the bridge\'s link field keeps its three old values (closed or mute → lost)', () => {
  const retry = { connected: false, connecting: false, wasClosed: true, retrying: true };
  const s = linkSummary([retry]);
  assert.equal(s.state, RECONNECTING);
  assert.equal(s.link, LOST, 'a host from before reconnecting reads a closed socket as lost, as always');
  // The first connect never said lost and still does not.
  assert.equal(linkSummary([{ connected: false, connecting: true, wasClosed: false, retrying: true }]).link, LIVE);
  assert.equal(linkSummary([open('slow')]).link, SLOW);
  assert.equal(linkSummary([open('lost', true)]).link, LOST);
});

test('reconnect: what each socket does when the tunnel is back', () => {
  assert.equal(reviveAction({ destroyed: true, readyState: 1 }), 'none');
  assert.equal(reviveAction({ readyState: null }), 'retry', 'no socket');
  assert.equal(reviveAction({ readyState: 3 }), 'retry', 'closed: open one now');
  assert.equal(reviveAction({ readyState: 2 }), 'retry', 'closing');
  assert.equal(reviveAction({ readyState: 0, connectingFor: 100 }), 'wait', 'just started opening');
  assert.equal(reviveAction({ readyState: 0, connectingFor: STUCK_CONNECTING_MS }), 'restart', 'stuck opening');
  assert.equal(reviveAction({ readyState: 1, mute: true }), 'restart', 'open but silent: never retried otherwise');
  assert.equal(reviveAction({ readyState: 1 }), 'probe', 'open: ping, re-open if silent');
  assert.ok(REVIVE_PROBE_MS >= 1000 && REVIVE_PROBE_MS <= 5000, 'a Pong comes back in well under that');
  assert.equal(reviveAction(), 'retry');
});
