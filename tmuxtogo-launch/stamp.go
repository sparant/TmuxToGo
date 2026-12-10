package main

// Every line the launcher prints starts with the local time.
//
// The launcher runs for days in a terminal nobody watches; its console is the
// record of what happened while the laptop slept, changed networks or lost
// the tunnel, and that record is no use without "when". So stdout and stderr
// are swapped for pipes whose reader stamps each line on its way to the
// terminal. That covers every fmt.Print* in the launcher and ssh's own
// messages, which reach the same descriptors.
//
// A stamp goes in front of a line's first character, not at its break, so the
// time is the time the line was written. A carriage return starts a line too:
// the "reconnecting… next in 4s" status overwrites itself with \r, and each
// rewrite is stamped afresh.

import (
	"io"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

const stampLayout = "01-02 15:04:05 "

// stamper writes to w, putting the time in front of each line.
type stamper struct {
	w         io.Writer
	now       func() time.Time
	lineStart atomic.Bool // atomic: answeredPrompt sets it from another goroutine
}

func newStamper(w io.Writer) *stamper {
	s := &stamper{w: w, now: time.Now}
	s.lineStart.Store(true)
	stampers.Lock()
	stampers.all = append(stampers.all, s)
	stampers.Unlock()
	return s
}

var stampers struct {
	sync.Mutex
	all []*stamper
}

// answeredPrompt tells the stampers a line was finished by the user's Enter,
// which echoes on the terminal but never passes through them: without it the
// line after a prompt would go unstamped.
func answeredPrompt() {
	stampers.Lock()
	defer stampers.Unlock()
	for _, s := range stampers.all {
		s.lineStart.Store(true)
	}
}

func (s *stamper) Write(p []byte) (int, error) {
	out := make([]byte, 0, len(p)+len(stampLayout))
	for _, b := range p {
		if b != '\n' && b != '\r' && s.lineStart.CompareAndSwap(true, false) {
			out = s.now().AppendFormat(out, stampLayout)
		}
		out = append(out, b)
		if b == '\n' || b == '\r' {
			s.lineStart.Store(true)
		}
	}
	if _, err := s.w.Write(out); err != nil {
		return 0, err
	}
	return len(p), nil
}

// stampOutput replaces os.Stdout and os.Stderr with stamping pipes and
// returns the function that drains them; call it before the process exits,
// or the last lines are lost. If a pipe cannot be made the stream is left as
// it was.
func stampOutput() (flush func()) {
	var done []chan struct{}
	var ends []*os.File
	swap := func(f **os.File) {
		r, w, err := os.Pipe()
		if err != nil {
			return
		}
		orig := *f
		*f = w
		ch := make(chan struct{})
		go func() {
			defer close(ch)
			_, _ = io.Copy(newStamper(orig), r)
		}()
		done = append(done, ch)
		ends = append(ends, w)
	}
	swap(&os.Stdout)
	swap(&os.Stderr)
	return func() {
		for _, w := range ends {
			w.Close()
		}
		// A child that outlives us (it should not) still holds the write end,
		// and the copy would wait on it forever: bound the wait.
		timeout := time.After(time.Second)
		for _, ch := range done {
			select {
			case <-ch:
			case <-timeout:
				return
			}
		}
	}
}
