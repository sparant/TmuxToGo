package launch

// How much the browser's port carries, and how fast.
//
// Over SSH every byte between the browser and tmuxtogo passes through
// pipeFront (front.go), so the launcher can count it there for free. The
// count is the browser's traffic only: the launcher's own health checks go
// straight to the ssh forward and never cross the front. It is payload, as the
// browser and tmuxtogo see it — what ssh adds on the wire (encryption, framing,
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
// Each line also counts requests. The front passes bytes, not HTTP, so a
// request is an exchange on one connection: the browser sends something and
// tmuxtogo answers. A page fetch is one; so is a keystroke whose echo comes
// back over the WebSocket. Output tmuxtogo pushes unasked (a program printing)
// is not. With --traffic-log, each line's exchanges and pushes are also
// written out one by one, with what each was for (see traffic_log.go).
//
// The first line comes once the page's first load settles — its first burst
// of traffic, then firstLoadSettle of quiet — so a fresh launch says what the
// page cost straight away. A live page may never go that quiet (link-health
// pings, tmux redrawing a clock, previews refreshing), so the line comes
// firstLoadMax after the first byte regardless, as "first 5.0s". After that, a line each interval that had
// traffic; a quiet interval prints nothing, so a launcher left for days does
// not fill its console with zeros. The totals are printed once more when the
// launcher exits. Local mode has no front — tmuxtogo binds the browser's port
// itself — so there is nothing to count there.

import (
	"context"
	"fmt"
	"io"
	"sync"
	"sync/atomic"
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
	// keep records each exchange and push for the traffic log, to be taken
	// with cut. Set before the first byte; off, nothing is kept.
	keep bool

	mu         sync.Mutex
	down, up   int64         // tmuxtogo to the browser; the browser to tmuxtogo
	requests   int64         // exchanges: the browser sent, tmuxtogo answered
	active     time.Duration // closed busy periods, each with its readQuantum
	open       bool          // a busy period is open: start..last
	first      time.Time     // the first byte ever; zero before it
	start      time.Time
	last       time.Time
	awaiting   bool // the browser sent something and has had no answer yet
	awaitSince time.Time

	// The reporter's wake-up (reportTraffic): it sleeps with no timer while
	// nothing moves, and the next byte wakes it. wakeArmed says it is asleep.
	wake      chan struct{}
	wakeArmed bool
	wakeups   atomic.Int64 // the reporter's turns, for tests

	conns   int64           // connections seen, for their ids
	anon    *trafficConn    // the connection add counts on
	touched []*trafficEntry // entries that moved since the last cut, if keep
}

// trafficConn is one browser connection through the front.
type trafficConn struct {
	id       int64
	cur      *trafficEntry // the exchange or push its bytes now go to
	awaiting bool          // it sent something and has had no answer yet
	// The parsers say what the bytes are for; each is fed by one direction's
	// copy only, so they need no lock. ws is set once the connection has
	// asked for a WebSocket, and read under the traffic's lock.
	upParse   upParser
	downParse downParser
	ws        bool
}

// newConn is a connection for addOn.
func (t *traffic) newConn() *trafficConn {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.conns++
	return &trafficConn{id: t.conns}
}

func (t *traffic) clock() time.Time {
	if t.now != nil {
		return t.now()
	}
	return time.Now()
}

// add records n bytes moving, upward (browser to tmuxtogo) or down, on one
// connection whose bytes are not looked at.
func (t *traffic) add(n int, upward bool) {
	t.mu.Lock()
	if t.anon == nil {
		t.conns++
		t.anon = &trafficConn{id: t.conns}
	}
	c := t.anon
	t.mu.Unlock()
	t.addOn(c, n, upward, nil)
}

// addOn records n bytes moving on c, upward or down; what names what they
// were for, nil when not known (see traffic_log.go).
func (t *traffic) addOn(c *trafficConn, n int, upward bool, what []reqReason) {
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
	e := t.entryFor(c, now, upward, what)
	if upward {
		t.up += int64(n)
		e.up += int64(n)
		if !t.awaiting {
			t.awaiting, t.awaitSince = true, now
		}
	} else {
		t.down += int64(n)
		e.down += int64(n)
		if c.awaiting {
			t.requests++
			e.requests++
			e.answeredIn = now.Sub(e.began)
			c.awaiting = false
		}
		t.awaiting = false
	}
	e.lastByte = now
	if t.wakeArmed {
		t.wakeArmed = false
		select {
		case t.wake <- struct{}{}:
		default:
		}
	}
	if !t.keep {
		return
	}
	if !e.touched {
		e.touched, e.first = true, now
		t.touched = append(t.touched, e)
	}
	e.last = now
}

// entryFor is the exchange or push these bytes on c belong to. Bytes up open
// an exchange unless c is still waiting for the answer to one; they then join
// it. Bytes down answer the exchange, or continue its answer: always on plain
// HTTP, where a response runs to its end; on a WebSocket only while they
// follow on within burstGap, after which they are a push.
func (t *traffic) entryFor(c *trafficConn, now time.Time, upward bool, what []reqReason) *trafficEntry {
	e := c.cur
	switch {
	case upward && (e == nil || !c.awaiting):
		e = &trafficEntry{conn: c.id, began: now}
		c.awaiting = true
	case !upward && !c.awaiting && (e == nil || c.ws && now.Sub(e.lastByte) > burstGap):
		e = &trafficEntry{conn: c.id, began: now, push: true}
	}
	c.cur = e
	if !t.keep {
		return e
	}
	if upward || e.push {
		for _, r := range what {
			e.addReason(r)
		}
	} else if e.answer == "" && len(what) > 0 {
		e.answer = what[0]
	}
	return e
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
	return t.snapLocked()
}

func (t *traffic) snapLocked() trafficSnap {
	s := trafficSnap{t.down, t.up, t.requests, t.active}
	if t.open {
		s.active += t.last.Sub(t.start)
	}
	return s
}

// cut is snap, plus — if keep — what each exchange and push carried since the
// last cut, taken at the same instant: the records' bytes and requests add up
// to exactly the difference between this snap and the last.
func (t *traffic) cut() (trafficSnap, []trafficRecord) {
	t.mu.Lock()
	defer t.mu.Unlock()
	var recs []trafficRecord
	for _, e := range t.touched {
		recs = append(recs, e.record())
		e.down, e.up, e.requests, e.touched, e.answeredIn = 0, 0, 0, false, 0
		e.continued = true
	}
	t.touched = nil
	return t.snapLocked(), recs
}

// wakeChan is the channel addOn wakes the reporter on.
func (t *traffic) wakeChan() <-chan struct{} {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.wake == nil {
		t.wake = make(chan struct{}, 1)
	}
	return t.wake
}

// armWake asks the next byte to wake the reporter, unless one moved since it
// saw seen bytes in all (then false: it looks again).
func (t *traffic) armWake(seen int64) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.down+t.up != seen {
		return false
	}
	t.wakeArmed = true
	return true
}

// firstLoadDue is when the first load's line could next be due: when what has
// moved would have been quiet for settle, or loadMax after the first byte,
// whichever is sooner; zero before the first byte.
func (t *traffic) firstLoadDue(settle, loadMax time.Duration) time.Time {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.first.IsZero() {
		return time.Time{}
	}
	at := t.last.Add(settle)
	if t.awaiting {
		// quiet counts nothing while an answer is awaited (up to responseWait).
		if w := t.awaitSince.Add(responseWait + time.Millisecond); w.After(at) {
			at = w
		}
	}
	if c := t.first.Add(loadMax); c.Before(at) {
		at = c
	}
	return at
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

// trafficWriter counts what it writes into t, in one direction of c.
type trafficWriter struct {
	w      io.Writer
	t      *traffic
	c      *trafficConn
	upward bool
}

// Write counts the browser's bytes before passing them on, so a request is on
// record before its answer can be; tmuxtogo's once the browser has them.
func (c trafficWriter) Write(p []byte) (int, error) {
	var what []reqReason
	if c.t.keep {
		if c.upward {
			var ws bool
			what, ws = c.c.upParse.feed(p)
			if ws {
				c.t.mu.Lock()
				c.c.ws = true
				c.t.mu.Unlock()
			}
		} else {
			c.t.mu.Lock()
			ws := c.c.ws
			c.t.mu.Unlock()
			what = c.c.downParse.feed(p, ws)
		}
	}
	if c.upward {
		c.t.addOn(c.c, len(p), true, what)
		return c.w.Write(p)
	}
	n, err := c.w.Write(p)
	c.t.addOn(c.c, n, false, what)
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
// ctx ends if anything moved. Each line but the total also goes to debug, if
// any, with the exchanges and pushes behind it.
//
// It keeps no ticker (the phone, 2026-12-25: a 250 ms tick for the whole session
// woke the app four times a second to count bytes that were not moving). It
// sleeps until the next moment a line could be due — the first load's settle or
// cap, the end of a busy interval — and with nothing moving it sleeps until the
// next byte wakes it (traffic.wake, from addOn). A quiet stretch is skipped
// whole: the interval a new byte lands in starts a whole number of intervals
// after the last line, as it did when the ticker watched every interval go by.
func reportTraffic(ctx context.Context, out io.Writer, t *traffic, every, settle, loadMax time.Duration, debug *trafficLog) {
	per := every.String()
	if every == time.Minute {
		per = "minute"
	}
	print := func(at time.Time, line string, recs []trafficRecord) {
		fmt.Fprintf(out, "\r%s%s\n", line, pad)
		if debug != nil {
			debug.record(at, line, recs)
		}
	}
	wake := t.wakeChan()
	timer := time.NewTimer(time.Hour)
	timer.Stop()
	defer timer.Stop()
	began := t.clock()
	lastAt, last := began, trafficSnap{}
	firstDone := false
	for {
		// When could a line next be due? None: only a byte can make one, and the
		// next byte wakes this loop.
		now := t.clock()
		s := t.snap()
		var due time.Time
		if !firstDone {
			due = t.firstLoadDue(settle, loadMax)
		}
		if s.bytes() > last.bytes() {
			if gap := now.Sub(lastAt); gap >= every {
				// Whole intervals of quiet went by unprinted: this traffic is in
				// the one that began a whole number of intervals after the last.
				lastAt = lastAt.Add(gap / every * every)
			}
			if at := lastAt.Add(every); due.IsZero() || at.Before(due) {
				due = at
			}
		}
		if due.IsZero() {
			if !t.armWake(s.bytes()) {
				continue // a byte moved meanwhile
			}
		} else {
			timer.Reset(max(due.Sub(now), time.Millisecond))
		}
		t.wakeups.Add(1)
		select {
		case <-ctx.Done():
			if s := t.snap(); s.bytes() > 0 {
				fmt.Fprintf(out, "\rtraffic total: %s, %s down, %s up; %s, average %s over %s%s\n",
					requests(s.requests), humanBytes(s.down), humanBytes(s.up), activeRate(s),
					rate(s.bytes(), t.clock().Sub(began)), roundDuration(t.clock().Sub(began)), pad)
			}
			return
		case <-wake:
			continue
		case <-timer.C:
		}
		now = t.clock()
		if settled, capped := t.quiet(now) >= settle, t.sinceFirst(now) >= loadMax; !firstDone && (settled || capped) {
			s, recs := t.cut()
			what := "first load"
			if !settled {
				what = "first " + roundDuration(loadMax)
			}
			print(now, fmt.Sprintf("traffic, %s: %s, %s down, %s up; %s",
				what, requests(s.requests), humanBytes(s.down), humanBytes(s.up), activeRate(s)), recs)
			firstDone, lastAt, last = true, now, s
			continue
		}
		if now.Sub(lastAt) < every {
			continue
		}
		s, recs := t.cut()
		if d := s.sub(last); d.bytes() > 0 {
			print(now, fmt.Sprintf("traffic, last %s: %s, %s down, %s up; %s, %s average %s; in all %s, %s down, %s up",
				per, requests(d.requests), humanBytes(d.down), humanBytes(d.up), activeRate(d),
				per, rate(d.bytes(), now.Sub(lastAt)), requests(s.requests), humanBytes(s.down), humanBytes(s.up)), recs)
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
