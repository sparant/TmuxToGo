// Which view may take the KEYBOARD on its own — when its socket opens, on first
// connect or on a reconnect. Only the view the split calls focused (the one wearing
// the blue highlight), and not while a reader is shown over it (the reader has the
// keyboard then).
//
// Every view reconnects after a dropped connection, each 100ms after its own socket
// opens. When each one simply took focus, the LAST to open won: keys went to that
// view while the highlight stayed on another, which is the one place the two must
// never disagree. Before anything is focused (the first boot) any view may take it;
// the split focuses the right one as it restores.
//
// Dependency-free on purpose, so it is unit-tested under node
// (test/keyboard-owner.test.mjs).

export function ownsKeyboard({ self, focused, covered = false }) {
  if (covered) return false;
  return !focused || focused === self;
}
