package localcommand

import (
	"syscall"
	"time"

	"github.com/creack/pty"
)

type Option func(*LocalCommand)

func WithCloseSignal(signal syscall.Signal) Option {
	return func(lcmd *LocalCommand) {
		lcmd.closeSignal = signal
	}
}

func WithCloseTimeout(timeout time.Duration) Option {
	return func(lcmd *LocalCommand) {
		lcmd.closeTimeout = timeout
	}
}

// WithSize starts the pty at cols x rows instead of 0x0, so the command's first
// look at its terminal already sees that size (a tmux client attaching at it
// resizes nothing).
func WithSize(cols, rows int) Option {
	return func(lcmd *LocalCommand) {
		lcmd.size = &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)}
	}
}
