// Package connlog is the connection diagnostics log: a bounded in-memory ring of
// timestamped events (what the network did, what each connection attempt did and
// where it hung, what the person saw and pressed), written as readable text to the
// host after every successful connect, so "the connection was slow" can be
// reconstructed afterwards.
//
// What is never recorded: typed text, keys, passwords, key material, terminal
// content. Callers pass categories and short messages of their own wording; Clean
// (applied to every message) strips what could still slip in from a library's error
// text: login lines, tokens, PEM blocks.
package connlog

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Ring limits: the newest MaxEvents events, none older than MaxAge.
const (
	MaxEvents = 2000
	MaxAge    = 30 * time.Minute
	// maxMsg bounds one message (an error string can be long).
	maxMsg = 300
)

// Event is one thing that happened.
type Event struct {
	Seq  uint64        // 1, 2, ... never reused
	Wall time.Time     // wall clock (no monotonic reading)
	Mono time.Duration // monotonic offset since the recorder began: it does not run while the phone sleeps, the wall clock does
	Cat  string        // "app", "scene", "net", "signal", "attempt", "dial", "ssh", "keepalive", "spare", "state", "ui", "page", "launcher", "upload"
	Msg  string
}

// Recorder is the ring. Safe for concurrent use.
type Recorder struct {
	now func() time.Time

	mu       sync.Mutex
	start    time.Time // carries the monotonic reading
	events   []Event
	seq      uint64
	uploaded uint64 // events up to this Seq were in a successful upload
	header   map[string]string
	enabled  bool
	// last is the last upload's result, one line, for a diagnostics screen.
	last string
}

// New returns a Recorder reading time from now (time.Now when nil).
func New(now func() time.Time) *Recorder {
	if now == nil {
		now = time.Now
	}
	return &Recorder{now: now, start: now(), header: map[string]string{}, enabled: true}
}

// Add records an event.
func (r *Recorder) Add(cat, msg string) {
	t := r.now()
	msg = Clean(msg)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.seq++
	r.events = append(r.events, Event{Seq: r.seq, Wall: t.Round(0), Mono: t.Sub(r.start), Cat: cat, Msg: msg})
	r.trimLocked(t)
}

// Addf is Add with a format.
func (r *Recorder) Addf(cat, format string, args ...any) { r.Add(cat, fmt.Sprintf(format, args...)) }

func (r *Recorder) trimLocked(t time.Time) {
	drop := 0
	if over := len(r.events) - MaxEvents; over > 0 {
		drop = over
	}
	for drop < len(r.events) && t.Sub(r.events[drop].Wall) > MaxAge {
		drop++
	}
	if drop > 0 {
		r.events = append([]Event(nil), r.events[drop:]...)
	}
}

// SetHeader sets one header field (app version, device, pose, ...); "" removes it.
func (r *Recorder) SetHeader(key, value string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if value == "" {
		delete(r.header, key)
		return
	}
	r.header[key] = Clean(value)
}

// SetEnabled turns uploads on or off (events are kept either way).
func (r *Recorder) SetEnabled(on bool) {
	r.mu.Lock()
	r.enabled = on
	r.mu.Unlock()
}

// Enabled reports whether uploads are on.
func (r *Recorder) Enabled() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.enabled
}

// HeaderValue returns one header field, "" when unset.
func (r *Recorder) HeaderValue(key string) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.header[key]
}

// Header returns the header fields in a stable order.
func (r *Recorder) Header() [][2]string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return headerLines(r.header)
}

func headerLines(h map[string]string) [][2]string {
	keys := make([]string, 0, len(h))
	for k := range h {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([][2]string, 0, len(keys))
	for _, k := range keys {
		out = append(out, [2]string{k, h[k]})
	}
	return out
}

// Events returns a copy of every event in the ring.
func (r *Recorder) Events() []Event {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]Event(nil), r.events...)
}

// Story is a snapshot of the events since the last successful upload.
type Story struct {
	Events []Event
	Header [][2]string
	last   uint64 // Seq of the newest event
}

// Story returns the events since the previous successful upload (MarkUploaded).
func (r *Recorder) Story() Story {
	r.mu.Lock()
	defer r.mu.Unlock()
	var ev []Event
	for _, e := range r.events {
		if e.Seq > r.uploaded {
			ev = append(ev, e)
		}
	}
	return Story{Events: ev, Header: headerLines(r.header), last: r.seq}
}

// MarkUploaded ends the story s: the next one starts after its last event.
func (r *Recorder) MarkUploaded(s Story) {
	r.mu.Lock()
	if s.last > r.uploaded {
		r.uploaded = s.last
	}
	r.mu.Unlock()
}

// SetLast records the last upload's outcome (one line, for a diagnostics screen).
func (r *Recorder) SetLast(line string) {
	r.mu.Lock()
	r.last = Clean(line)
	r.mu.Unlock()
}

// Status is one line for a diagnostics screen: how many events are held and the
// last upload's outcome.
func (r *Recorder) Status() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	last := r.last
	if last == "" {
		last = "nothing saved to the host yet"
	}
	if !r.enabled {
		last = "saving to the host is off; " + last
	}
	return fmt.Sprintf("%d events kept; %s", len(r.events), last)
}

// ---------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------

// Outcome names a story: "connect" when nothing went wrong in it, else
// "reconnect-manual" when the person pressed Cancel or Connect after the first
// trouble, else "reconnect-auto". Trouble is a state of ended, reconnecting or
// error, or an attempt that ended in an error.
func Outcome(events []Event) string {
	trouble, manual := false, false
	for _, e := range events {
		switch {
		case e.Cat == "state" && (strings.HasPrefix(e.Msg, "ended") || strings.HasPrefix(e.Msg, "reconnecting") || strings.HasPrefix(e.Msg, "error")):
			trouble = true
		case e.Cat == "attempt" && strings.Contains(e.Msg, " ended with error"):
			trouble = true
		case e.Cat == "ui" && trouble && (strings.HasPrefix(e.Msg, "user: cancel") || strings.HasPrefix(e.Msg, "user: connect")):
			manual = true
		}
	}
	switch {
	case manual:
		return "reconnect-manual"
	case trouble:
		return "reconnect-auto"
	}
	return "connect"
}

// Format writes the story as a text file: the header, then one event per line,
//
//	2026-11-18T09:15:02.123-08:00  +12.345s  attempt  started (reason: foreground)
//
// the time as ISO 8601 with milliseconds and zone, then the offset from the
// story's first event (monotonic reading when both events have one, else the wall
// clock), a category and the details.
func Format(s Story, outcome string, now time.Time) string {
	var b strings.Builder
	b.WriteString("tmuxtogo connection log\n")
	fmt.Fprintf(&b, "outcome: %s\n", outcome)
	fmt.Fprintf(&b, "written: %s\n", now.Format("2006-01-02T15:04:05.000Z07:00"))
	for _, kv := range s.Header {
		fmt.Fprintf(&b, "%s: %s\n", kv[0], kv[1])
	}
	fmt.Fprintf(&b, "events: %d\n", len(s.Events))
	b.WriteString("---\n")
	if len(s.Events) == 0 {
		return b.String()
	}
	first := s.Events[0]
	for _, e := range s.Events {
		off := e.Mono - first.Mono
		wall := e.Wall.Sub(first.Wall)
		if wall > off {
			off = wall // the phone slept: the monotonic clock did not run
		}
		fmt.Fprintf(&b, "%s  +%s  %-9s %s\n", e.Wall.Format("2006-01-02T15:04:05.000Z07:00"), fmtOffset(off), e.Cat, e.Msg)
	}
	return b.String()
}

func fmtOffset(d time.Duration) string {
	if d < 0 {
		d = 0
	}
	return fmt.Sprintf("%.3fs", d.Seconds())
}

// ---------------------------------------------------------------------------
// what must never be written
// ---------------------------------------------------------------------------

var (
	reLogin = regexp.MustCompile(`(?i)\blogin:.*`)
	reToken = regexp.MustCompile(`(?i)(token|password|passwd|secret)(=|:\s*)\S+`)
	rePEM   = regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)`)
	reB64   = regexp.MustCompile(`[A-Za-z0-9+/_-]{40,}={0,2}`)
	reNL    = regexp.MustCompile(`[\r\n]+`)
)

// Clean makes a message safe to keep: one line, bounded, with login lines, tokens,
// passwords, private keys and long key-like strings replaced.
func Clean(s string) string {
	s = rePEM.ReplaceAllString(s, "<key removed>")
	s = reNL.ReplaceAllString(s, " | ")
	s = reLogin.ReplaceAllString(s, "login: <removed>")
	s = reToken.ReplaceAllString(s, "$1$2<removed>")
	s = reB64.ReplaceAllString(s, "<long string removed>")
	s = strings.TrimSpace(s)
	if len(s) > maxMsg {
		s = s[:maxMsg] + "…"
	}
	return s
}
