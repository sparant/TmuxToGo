package ladder

// Rule names one ladder rule that tests can deliberately break, to prove a
// replay guards it: each replay in testdata/replays must pass with no rule
// broken and fail with its own rule broken (LADDER_BREAK=<rule> applies one
// to every replay). Each broken form is how a launcher behaved before the
// ladder, so a replay failing under it is "fails on today's rules".
type Rule string

const (
	// BreakStaleResults accepts an answer from an older run as the pending
	// operation's answer (matched by rung only, as before run ids): items 0, 88.
	BreakStaleResults Rule = "stale-results"
	// BreakNoRebuildAbove rebuilds only the failed rung, then trusts and
	// re-checks the rungs above (the old relink-only recovery): items 88, 21:56.
	BreakNoRebuildAbove Rule = "no-rebuild-above"
	// BreakNoDeadline gives operations no deadline: a missing answer waits for
	// ever (stuck "connecting"): item 39.
	BreakNoDeadline Rule = "no-deadline"
	// BreakNoCancel ignores an event while a run is in flight (the run in
	// flight is spared): item 15.
	BreakNoCancel Rule = "no-cancel"
	// BreakEventRung starts a run at the rung its event names instead of rung
	// 1 (Dropped(ssh) re-dials without checking the listener): items 14, 97,
	// the 2026-11-23 18:38 log.
	BreakEventRung Rule = "event-rung"
	// BreakRestartGuard rebuilds each rung at most once until a new loss
	// (Dropped), the per-symptom "restart once" guard: item 62.
	BreakRestartGuard Rule = "restart-guard"
	// BreakCoverEarly hides the cover once rung 3 (the launcher's ready) is
	// verified, before the page rungs: item 97.
	BreakCoverEarly Rule = "cover-early"
	// BreakBackoffIgnoresEvents lets an event wait out a back-off instead of
	// cancelling it: the 05:53 log.
	BreakBackoffIgnoresEvents Rule = "backoff-ignores-events"
	// BreakNoFeedFlight re-applies the live feeds (pinned tiles, thumbnails,
	// previews) with no single flight per feed key: every re-apply adds a
	// subscription and an older run's refresh still counts (item 137's
	// doubled feeds). Only the replay world reads it; the ladder has no feeds.
	BreakNoFeedFlight Rule = "no-feed-flight"
	// BreakSocketClosedIgnored ignores a page's socket-closed event: the
	// desktop before item 225, whose page retried on its own timers and whose
	// ladder never heard a page socket close while the tunnel was healthy.
	BreakSocketClosedIgnored Rule = "socket-closed-ignored"
	// BreakPageRebuildNoBackoff starts the next run at once after a failed
	// rebuild of a page rung (above 3): the page's reopen loop with no
	// back-off of the ladder's (a server that accepts and drops, an auth
	// refusal), item 225.
	BreakPageRebuildNoBackoff Rule = "page-rebuild-no-backoff"
	// BreakSilentPageFailsRung lets a desktop page that never answers (a frozen
	// or discarded tab) fail the page-sockets rung instead of being dropped
	// from the registry, holding the ladder in back-off for ever (item 225).
	// Only the replay world reads it; the ladder has no registry.
	BreakSilentPageFailsRung Rule = "silent-page-fails-rung"
)

// Rules lists every breakable rule.
var Rules = []Rule{BreakStaleResults, BreakNoRebuildAbove, BreakNoDeadline, BreakNoCancel,
	BreakEventRung, BreakRestartGuard, BreakCoverEarly, BreakBackoffIgnoresEvents, BreakNoFeedFlight,
	BreakSocketClosedIgnored, BreakPageRebuildNoBackoff, BreakSilentPageFailsRung}
