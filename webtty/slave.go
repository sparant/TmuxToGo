package webtty

import (
	"io"
)

// Slave represents a PTY slave, typically it's a local command.
type Slave interface {
	io.ReadWriter

	// WindowTitleVariables returns any values that can be used to fill out
	// the title of a terminal.
	WindowTitleVariables() map[string]interface{}

	// ResizeTerminal sets a new size of the terminal.
	ResizeTerminal(columns int, rows int) error
}

// SizeReasserter is a Slave that can tell its process its size again without
// changing it. Optional: a slave without it simply never re-announces.
//
// tmux needs this after any switch this connection makes from OUTSIDE its client
// (select-window, switch-client). Under `window-size latest` a window takes the
// size of the client that last had activity on it, and a command run by the
// controller is no activity of this client: the window it lands on keeps whatever
// size another view (or the ssh console) left it at, until a keystroke or a mouse
// move here makes this client the latest. A same-size SIGWINCH makes the tmux
// client re-send its size, which tmux counts as activity and resizes to.
type SizeReasserter interface {
	ReassertSize() error
}
