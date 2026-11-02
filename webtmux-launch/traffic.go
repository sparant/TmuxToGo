package main

// How much the browser's port carries, and how fast.
//
// Over SSH every byte between the browser and webtmux passes through
// pipeFront (front.go), so the launcher can count it there for free. The
// count is the browser's traffic only: the launcher's own health checks go
// straight to the ssh forward and never cross the front. It is payload, as the
// browser and webtmux see it — what ssh adds on the wire (encryption, framing,
// keepalives, compression) is not in it.
//
// A terminal's link is idle nearly all the time, so bytes over a minute says
// little about the link: a 2 MB redraw that took one second reads as 33 KB/s.
// Two rates are printed:
//   - active: bytes over the time something was moving. A busy period opens
//     with the first byte either way, stays open while bytes keep coming
//     (gaps under burstGap) or while the browser has sent something and is
//     still waiting for the answer (up to responseWait), and closes at its
//     last byte. So a request's wait for its response counts; the idle time
//     between requests does not.
//   - average (e.g. "minute average"): bytes over the whole interval, idle
//     time included.
//
// Each line also counts requests. The front sees bytes, not HTTP, so a
// request is an exchange: the browser sends something and webtmux answers.
// A page fetch is one; so is a keystroke whose echo comes back over the
// WebSocket. Output webtmux pushes unasked (a program printing) is not.
//
// The first line comes once the page's first load settles — its first burst
// of traffic, then firstLoadSettle of quiet — so a fresh launch says what the
// page cost straight away. A live page may never go that quiet (link-health
// pings, tmux redrawing a clock, previews refreshing), so the line comes
// firstLoadMax after the first byte regardless, as "first 5.0s". After that, a line each interval that had
// traffic; a quiet interval prints nothing, so a launcher left for days does
// not fill its console with zeros. The totals are printed once more when the
// launcher exits. Local mode has no front — webtmux binds the browser's port
// itself — so there is nothing to count there.

import (
	"context"
	"fmt"
	"io"
	"sync"
	"time"
)

const (
	// defaultTrafficEvery is how often a traffic line may be printed.
	defaultTrafficEvery = time.Minute
	// burstGap is the longest pause inside one busy period.
	burstGap = 200 * time.Millisecond
	// responseWait is how long a busy period stays open for the answer to
	// something the browser sent.
	responseWait = 2 * time.Second
	// readQuantum is the time a busy period is charged beyond its first and
	// last byte: a period that arrived in one read has no measurable length,
	// and without it would count as infinitely fast.
	readQuantum = 10 * time.Millisecond
	// firstLoadSettle is the quiet that ends the page's first load.
	firstLoadSettle = time.Second
	// firstLoadMax is the longest the first line waits for that quiet.
	firstLoadMax = 5 * time.Second
)

// traffic counts bytes through the front, in each direction, and the time
// they were moving.
type traffic struct {
	now func() time.Time // nil means time.Now; tests replace it

	mu         sync.Mutex
	down, up   int64         // webtmux to the browser; the browser to webtmux
	requests   int64         // exchanges: the browser sent, webtmux answered
	active     time.Duration // closed busy periods, each with its readQuantum
	open       bool          // a busy period is open: start..last
	first      time.Time     // the first byte ever; zero before it
	start      time.Time
	last       time.Time
	awaiting   bool // the browser sent something and has had no answer yet
	awaitSince time.Time
}

func (t *traffic) clock() time.Time {
	if t.now != nil {
		return t.now()
	}
	return time.Now()
}

// add records n bytes moving, upward (browser to webtmux) or down.
func (t *traffic) add(n int, upward bool) {
	if n <= 0 {
		return
	}
	now := t.clock()
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.open && now.Sub(t.last) > burstGap && !(t.awaiting && now.Sub(t.awaitSince) <= responseWait) {
		t.active += t.last.Sub(t.start) + readQuantum
		t.open = false
	}
	if !t.open {
		t.open, t.start = true, now
	}
	if t.first.IsZero() {
		t.first = now
	}
	t.last = now
	if upward {
		t.up += int64(n)
		if !t.awaiting {
			t.awaiting, t.awaitSince = true, now
		}
	} else {
		t.down += int64(n)
		if t.awaiting {
			t.requests++
			t.awaiting = false
		}
	}
}

// trafficSnap is the running totals at one moment.
type trafficSnap struct {
	down, up, requests int64
	active             time.Duration
}

func (s trafficSnap) sub(o trafficSnap) trafficSnap {
	return trafficSnap{s.down - o.down, s.up - o.up, s.requests - o.requests, s.active - o.active}
}

func (s trafficSnap) bytes() int64 { return s.down + s.up }

func (t *traffic) snap() trafficSnap {
	t.mu.Lock()
	defer t.mu.Unlock()
	s := trafficSnap{t.down, t.up, t.requests, t.active}
	if t.open {
		s.active += t.last.Sub(t.start)
	}
	return s
}

// quiet is how long nothing has moved or been awaited; zero before any byte.
func (t *traffic) quiet(now time.Time) time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	if !t.open || (t.awaiting && now.Sub(t.awaitSince) <= responseWait) {
		return 0
	}
	return now.Sub(t.last)
}

// sinceFirst is how long ago the first byte moved; zero before it.
func (t *traffic) sinceFirst(now time.Time) time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.first.IsZero() {
		return 0
	}
	return now.Sub(t.first)
}

// trafficWriter counts what it writes into t, in one direction.
type trafficWriter struct {
	w      io.Writer
	t      *traffic
	upward bool
}

func (c trafficWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.t.add(n, c.upward)
	return n, err
}

// trafficSetting turns --traffic-every into supervisor.trafficEvery, where
// zero means the default rather than never.
func trafficSetting(flag time.Duration) time.Duration {
	if flag <= 0 {
		return -1
	}
	return flag
}

// reportTraffic prints the first load once it settles, or loadMax after its
// first byte, then a line every `every` that had traffic, and the totals once
// ctx ends if anything moved.
func reportTraffic(ctx context.Context, out io.Writer, t *traffic, every, settle, loadMax time.Duration) {
	poll := min(every, settle, loadMax) / 4
	if poll < 5*time.Millisecond {
		poll = 5 * time.Millisecond
	}
	tick := time.NewTicker(poll)
	defer tick.Stop()
	per := every.String()
	if every == time.Minute {
		per = "minute"
	}
	began := t.clock()
	lastAt, last := began, trafficSnap{}
	firstDone := false
	for {
		select {
		case <-ctx.Done():
			if s := t.snap(); s.bytes() > 0 {
				fmt.Fprintf(out, "\rtraffic total: %s, %s down, %s up; %s, average %s over %s%s\n",
					requests(s.requests), humanBytes(s.down), humanBytes(s.up), activeRate(s),
					rate(s.bytes(), t.clock().Sub(began)), roundDuration(t.clock().Sub(began)), pad)
			}
			return
		case <-tick.C:
		}
		now := t.clock()
		if settled, capped := t.quiet(now) >= settle, t.sinceFirst(now) >= loadMax; !firstDone && (settled || capped) {
			s := t.snap()
			what := "first load"
			if !settled {
				what = "first " + roundDuration(loadMax)
			}
			fmt.Fprintf(out, "\rtraffic, %s: %s, %s down, %s up; %s%s\n",
				what, requests(s.requests), humanBytes(s.down), humanBytes(s.up), activeRate(s), pad)
			firstDone, lastAt, last = true, now, s
			continue
		}
		if now.Sub(lastAt) < every {
			continue
		}
		s := t.snap()
		if d := s.sub(last); d.bytes() > 0 {
			fmt.Fprintf(out, "\rtraffic, last %s: %s, %s down, %s up; %s, %s average %s; in all %s, %s down, %s up%s\n",
				per, requests(d.requests), humanBytes(d.down), humanBytes(d.up), activeRate(d),
				per, rate(d.bytes(), now.Sub(lastAt)), requests(s.requests), humanBytes(s.down), humanBytes(s.up), pad)
			firstDone = true // a load that never settles has had its line
		}
		lastAt, last = now, s
	}
}

// requests is "1 request" or "<n> requests".
func requests(n int64) string {
	if n == 1 {
		return "1 request"
	}
	return fmt.Sprintf("%d requests", n)
}

// activeRate is "active <rate> (<busy> busy)".
func activeRate(s trafficSnap) string {
	return fmt.Sprintf("active %s (%s busy)", rate(s.bytes(), s.active), roundDuration(s.active))
}

func rate(n int64, over time.Duration) string {
	if over <= 0 {
		return "-"
	}
	return humanBytes(int64(float64(n)/over.Seconds())) + "/s"
}

// roundDuration keeps a tenth of a second under a minute, whole seconds above.
func roundDuration(d time.Duration) string {
	if d < time.Minute {
		return fmt.Sprintf("%.1fs", d.Seconds())
	}
	return d.Round(time.Second).String()
}

// pad blanks out the rest of a "reconnecting…" line the report may overwrite.
const pad = "        "

// humanBytes renders n in B, KB, MB, GB or TB, powers of 1024.
func humanBytes(n int64) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	f := float64(n)
	for _, unit := range []string{"KB", "MB", "GB"} {
		if f /= 1024; f < 1024 {
			return fmt.Sprintf("%.1f %s", f, unit)
		}
	}
	return fmt.Sprintf("%.1f TB", f/1024)
}
