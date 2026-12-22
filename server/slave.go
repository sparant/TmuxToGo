package server

import (
	"tmuxtogo/webtty"
)

// Slave is webtty.Slave with some additional methods.
type Slave interface {
	webtty.Slave

	Close() error
}

// TermSize is the size a slave's terminal starts at; the zero value keeps the
// pty's default (0x0, which a tmux client reads as 80x24). See
// pkg/tmux/attachsize.go for why a tmux connection passes its window's size.
type TermSize struct {
	Cols, Rows int
}

type Factory interface {
	Name() string
	New(params map[string][]string, headers map[string][]string, size TermSize) (Slave, error)
	// Command returns the command and arguments
	Command() (string, []string)
}
