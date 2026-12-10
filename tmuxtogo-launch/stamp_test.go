package main

import (
	"strings"
	"testing"
	"time"
)

func TestStamperStampsEachLineAndEachRewrite(t *testing.T) {
	var b strings.Builder
	s := newStamper(&b)
	s.now = func() time.Time { return time.Date(2026, 10, 22, 7, 5, 9, 0, time.Local) }
	for _, w := range []string{"ready: http://x/\n", "\rreconnecting… attempt 1", ", next in 1s   ", "\r   \r", "\n", "network ", "changed\n"} {
		if _, err := s.Write([]byte(w)); err != nil {
			t.Fatal(err)
		}
	}
	const ts = "10-22 07:05:09 "
	want := ts + "ready: http://x/\n\r" + ts + "reconnecting… attempt 1, next in 1s   \r" + ts + "   \r\n" + ts + "network changed\n"
	if b.String() != want {
		t.Fatalf("got  %q\nwant %q", b.String(), want)
	}
}

// After a prompt the user's Enter ends the line on the terminal, not through
// the stamper; the next line must still be stamped.
func TestStamperStampsTheLineAfterAPrompt(t *testing.T) {
	var b strings.Builder
	s := newStamper(&b)
	s.now = func() time.Time { return time.Date(2026, 10, 22, 7, 5, 9, 0, time.Local) }
	_, _ = s.Write([]byte("choose [1]: "))
	answeredPrompt()
	_, _ = s.Write([]byte("attaching\n"))
	if got := b.String(); got != "10-22 07:05:09 choose [1]: 10-22 07:05:09 attaching\n" {
		t.Fatalf("got %q", got)
	}
}
