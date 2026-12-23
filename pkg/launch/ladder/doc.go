// Package ladder owns connection recovery for both tmuxtogo launchers (the
// desktop tmuxtogo-launch and the iPhone app's launcher, which vendors this
// package): one fixed ladder of rungs, each with one check that has a
// deadline and one rebuild.
//
// The rules (plan-connection-ladder.md in tmuxtogo-ios, item 98):
//
//   - Every event starts a run from rung 1.
//   - A run checks each rung in order. At the first failed check it rebuilds
//     that rung and every rung above it, without checking them, then finishes.
//   - A newer event cancels the run in flight; results of an older run are
//     dropped by run id.
//   - A missing answer is a failure: every check and rebuild has a deadline.
//   - Back-off (1, 2, 4 … 30 s) happens only after a failed rebuild, and any
//     event cancels the wait.
//   - A rung may be proved by one above it (Spec.ProvedBy: the app's page
//     sockets reach an adopted tmuxtogo through the tunnel, so they prove rung
//     3). Its rebuild then overlaps the rebuilds above it; it is verified by
//     its own answer or that rung's success, whichever comes first, its own
//     failure fails the run there, and a failure above it waits for its
//     verdict. Running needs every rung verified, this one included.
//   - The cover is up until a run reaches Running; it is raised (after a
//     short delay) by a rebuild or a back-off, never by alive checks.
//
// Ladder is the pure state machine: Step(input) returns actions, with no
// clock, goroutine or I/O. Runner is the effect layer: it runs the actions on
// goroutines with a context per run, arms the deadline and back-off timers on
// an injectable Clock, keeps one operation in flight per rung (single
// flight), and feeds results back by run id.
//
// Rungs 1–3 (listener, SSH, remote tmuxtogo) are the launcher's own; a host
// supplies further rungs (the app's page document, page sockets, view) on top.
// "Running" is the state reached when every rung is verified, not a rung.
package ladder
