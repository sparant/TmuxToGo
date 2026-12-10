// Package integrations runs the integrations/ folders over any launch.Transport.
//
// An integration is plain sh scripts plus a manifest (see integrations/README.md);
// this package knows nothing about bash or Claude. It embeds the folders, parses
// manifests, ships the payload as one tar, pipes each script to `sh -c` with the
// documented TTG_INT_* environment, parses detect's one-line answer, keeps the
// stderr tail of a failure and writes the machine's state file.
//
// Nothing here is meant for a connect path: every call takes a context, and every
// round trip to the machine has its own timeout (Set.Timeout).
package integrations
