// Package integrations carries the integrations/ tree into the binaries.
//
// An integration is a folder of plain sh scripts (see README.md here); this
// package exists only so pkg/integrations can embed them, since go:embed cannot
// reach a parent directory.
package integrations

import "embed"

// FS holds every integration folder, gate.sh, testlib.sh and README.md.
//
//go:embed *
var FS embed.FS
