# Ladder replays

Each `*.replay` file is a connection incident turned into a script for the
ladder (plan-connection-ladder.md in `tmuxtogo-ios`, item 98). `replay_test.go`
plays every file against the pure state machine and against the Runner on a
fake clock, and checks:

- at the end the ladder is running, every rung is really alive, all rungs are
  verified and the cover is down;
- whenever the ladder enters running, every rung is really alive;
- whenever the cover goes down, rungs 1–4 are really alive;
- each `at <t> expect running` line.

Each file must also FAIL with its `break:` rule broken (the rule list is in
`../../rules.go`; each broken form is how the launchers behaved before the
ladder). `LADDER_BREAK=<rule> go test ./pkg/launch/ladder/` breaks one rule
for every replay, to see which ones guard it.

The original phone logs for items 0–97 (2026-11-18 to 11-20) were not kept in
`/workspace/tmuxtogo-client-logs/` (it starts on 2026-11-22), so those scripts
are reconstructed from the WORKLIST.md entries that quote them; the 18:38 one
is from a collected log.

The `desktop-*` replays are the desktop supervisor tests whose behaviour
changed on purpose with the ladder (phase 2, task 2.5); each says in its
comments what the old loop did and why. They use the desktop's three rungs, except the `desktop-page-*` ones (item 225),
which add the desktop's rung 4, `page-sockets`: the browser pages registered on
`tmuxtogo-launch`'s launcher socket (pkg/launch/pages.go).

Format (`#` starts a comment):

    name: <id>
    source: <where the incident is recorded>
    break: <rule this replay guards>
    why: <one line>
    rungs: listener ssh remote page sockets
    feeds: @1 @2 @3                        # optional: live feeds, one key per window (task 4.7)
    at <time> event <kind> [rung]          # start, foreground, network, dropped, socket-closed, nav-failed, retry, wake
    at <time> kill <rungs|all> [stale] [hang] [gone]   # stale: still reports live; hang: checks never answer;
                                           # gone: a frozen desktop page (page-sockets drops it just before its deadline)
    at <time> up <rungs|all>
    at <time> slow <check|rebuild> <rung> <latency> [ignores-cancel]   # the next such op
    at <time> slow feed <latency>          # feed refreshes from now on take this long
    at <time> hang <check|rebuild> <rung>  # the next such op never answers
    at <time> fail rebuild <rung> [xN]
    at <time> outage <rung> until <time>   # rebuilds of the rung fail until then
    at <time> expect running
    at <time> expect rebuilds <rung> at-most <n>   # rebuilds started so far (no tight loop)
    end <time>

World model (see `world_test.go`): a check is ok when its rung and every rung
below are alive (or the rung is dead but stale); a rebuild fails while a lower
rung is dead; a rebuild during which a rung at or below it was killed comes up
dead; a cancelled operation has no effect unless it ignores cancellation.

Live feeds (`feeds:`, plan task 4.7, item 137): the feed rung's rebuild (`view`
when the replay has it, else `sockets`) re-applies every feed; each key has at
most one refresh in flight (`Flight`), a newer run's refresh supersedes an
older one's, and a refresh counts only if its sockets lived through it. Losing
the feed rung or one below loses every subscription. At the end each feed must
have exactly one subscription (none: stopped; two: doubled), and two refreshes
of one key in flight is a violation. `no-feed-flight` breaks the single flight.
