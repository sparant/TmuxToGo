package tmux

import (
	"fmt"
	"strings"
	"sync"
	"time"
)

// PhaseClock times the steps of one connection's start, for the one-line
// "connect:" breakdown the server logs per connection (server/handlers.go). Each
// Mark closes the step that ran since the previous one and records how many tmux
// commands it ran and how long they took, so a slow step says at once whether
// the time went to tmux or to the server itself.
//
// A nil *PhaseClock is a valid no-op, so the controller's hot paths call it
// unconditionally and pay nothing once the start is over.
type PhaseClock struct {
	mu     sync.Mutex
	start  time.Time
	last   time.Time
	calls  int
	inTmux time.Duration
	parts  []string
}

// NewPhaseClock starts a clock at now.
func NewPhaseClock() *PhaseClock {
	t := time.Now()
	return &PhaseClock{start: t, last: t}
}

// Mark closes the step called name.
func (p *PhaseClock) Mark(name string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	s := fmt.Sprintf("%s %s", name, ms(now.Sub(p.last)))
	if p.calls > 0 {
		s += fmt.Sprintf(" (%d tmux %s)", p.calls, ms(p.inTmux))
	}
	p.parts = append(p.parts, s)
	p.last, p.calls, p.inTmux = now, 0, 0
}

// tmuxCall adds one tmux command of duration d to the open step.
func (p *PhaseClock) tmuxCall(d time.Duration) {
	if p == nil {
		return
	}
	p.mu.Lock()
	p.calls++
	p.inTmux += d
	p.mu.Unlock()
}

// String is the breakdown so far: the total, then each step.
func (p *PhaseClock) String() string {
	if p == nil {
		return ""
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return fmt.Sprintf("%s: %s", ms(p.last.Sub(p.start)), strings.Join(p.parts, ", "))
}

func ms(d time.Duration) string {
	return fmt.Sprintf("%.1fms", float64(d.Microseconds())/1000)
}
