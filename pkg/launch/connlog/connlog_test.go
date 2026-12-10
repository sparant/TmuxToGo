package connlog

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// clock is a settable clock for the recorder.
type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func newClock() *clock {
	return &clock{t: time.Date(2026, 11, 18, 9, 15, 0, 0, time.FixedZone("PST", -8*3600))}
}

func TestRingKeepsTheNewestEvents(t *testing.T) {
	c := newClock()
	r := New(c.now)
	for i := 0; i < MaxEvents+150; i++ {
		c.t = c.t.Add(time.Millisecond)
		r.Addf("net", "event %d", i)
	}
	ev := r.Events()
	if len(ev) != MaxEvents {
		t.Fatalf("%d events kept, want %d", len(ev), MaxEvents)
	}
	if ev[0].Msg != "event 150" || ev[len(ev)-1].Msg != "event 2149" {
		t.Fatalf("kept %q .. %q", ev[0].Msg, ev[len(ev)-1].Msg)
	}
}

func TestRingDropsEventsOlderThanThirtyMinutes(t *testing.T) {
	c := newClock()
	r := New(c.now)
	r.Add("app", "old")
	c.t = c.t.Add(MaxAge - time.Minute)
	r.Add("app", "middle")
	c.t = c.t.Add(2 * time.Minute) // "old" is now 31 minutes old
	r.Add("app", "new")
	ev := r.Events()
	if len(ev) != 2 || ev[0].Msg != "middle" {
		t.Fatalf("events = %+v", ev)
	}
}

func TestCleanKeepsSecretsOut(t *testing.T) {
	for _, c := range []struct{ in, notWant string }{
		{"login: user dev, password hunter2", "hunter2"},
		{"  login: password s3cret", "s3cret"},
		{"signing in with token=abcdef123456", "abcdef123456"},
		{"password: hunter2 was refused", "hunter2"},
		{"-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----", "b3BlbnNzaC1"},
		{"key AAAAC3NzaC1lZDI1NTE5AAAAIJ0000000000000000000000000000000000000000 pinned", "AAAAC3Nza"},
	} {
		got := Clean(c.in)
		if strings.Contains(got, c.notWant) {
			t.Errorf("Clean(%q) = %q still has %q", c.in, got, c.notWant)
		}
	}
	if got := Clean("line one\nline two\r\nthree"); strings.ContainsAny(got, "\r\n") {
		t.Errorf("not one line: %q", got)
	}
	if got := Clean(strings.Repeat("x ", 400)); len(got) > maxMsg+4 {
		t.Errorf("not bounded: %d", len(got))
	}
	if got := Clean("TCP connected in 31ms; IPv4, local 192.168.1.20 on en0 -> 192.168.1.2:22"); !strings.Contains(got, "en0") {
		t.Errorf("an ordinary message was changed: %q", got)
	}
}

func TestFormatSample(t *testing.T) {
	c := newClock()
	r := New(c.now)
	r.SetHeader("app", "1.0 (42)")
	r.SetHeader("device", "iPhone Duo (open)")
	r.Add("scene", "active")
	c.t = c.t.Add(1234 * time.Millisecond)
	r.Add("net", "satisfied wifi")
	c.t = c.t.Add(10 * time.Second)
	r.Add("state", "reconnecting: attempt 1, next in 1s")
	out := Format(r.Story(), "reconnect-auto", c.t)
	want := []string{
		"tmuxtogo connection log\n",
		"outcome: reconnect-auto\n",
		"app: 1.0 (42)\n",
		"device: iPhone Duo (open)\n",
		"events: 3\n---\n",
		"2026-11-18T09:15:00.000-08:00  +0.000s  scene     active\n",
		"2026-11-18T09:15:01.234-08:00  +1.234s  net       satisfied wifi\n",
		"2026-11-18T09:15:11.234-08:00  +11.234s  state     reconnecting: attempt 1, next in 1s\n",
	}
	for _, w := range want {
		if !strings.Contains(out, w) {
			t.Errorf("missing %q in\n%s", w, out)
		}
	}
}

func TestOffsetUsesTheWallClockAfterASleep(t *testing.T) {
	// The monotonic offset did not advance (the phone slept 5 minutes); the wall clock did.
	s := Story{Events: []Event{
		{Wall: time.Date(2026, 11, 18, 9, 0, 0, 0, time.UTC), Mono: time.Second, Cat: "scene", Msg: "background"},
		{Wall: time.Date(2026, 11, 18, 9, 5, 0, 0, time.UTC), Mono: 2 * time.Second, Cat: "scene", Msg: "active"},
	}}
	if out := Format(s, "connect", time.Now()); !strings.Contains(out, "+300.000s") {
		t.Fatalf("offset after the sleep:\n%s", out)
	}
}

func ev(cat, msg string) Event { return Event{Cat: cat, Msg: msg} }

func TestOutcome(t *testing.T) {
	cases := []struct {
		name string
		in   []Event
		want string
	}{
		{"first connect", []Event{ev("state", "probing: dev"), ev("state", "ready: http://127.0.0.1:41000/")}, "connect"},
		{"auto", []Event{ev("state", "ended: lost"), ev("state", "reconnecting: attempt 1, next in 1s"), ev("state", "ready: x")}, "reconnect-auto"},
		{"attempt error", []Event{ev("attempt", "#2 ended with error after 10s: i/o timeout"), ev("state", "ready: x")}, "reconnect-auto"},
		{"manual", []Event{ev("state", "reconnecting: attempt 3"), ev("ui", "user: cancel on the connecting screen"), ev("ui", "user: connect to dev@host"), ev("state", "ready: x")}, "reconnect-manual"},
		{"a press before any trouble is not a reconnect", []Event{ev("ui", "user: connect to dev@host"), ev("state", "ready: x")}, "connect"},
	}
	for _, c := range cases {
		if got := Outcome(c.in); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestStoryBoundaryIsTheLastSuccessfulUpload(t *testing.T) {
	c := newClock()
	r := New(c.now)
	r.Add("app", "one")
	r.Add("app", "two")
	s1 := r.Story()
	if len(s1.Events) != 2 {
		t.Fatalf("first story has %d", len(s1.Events))
	}
	r.Add("app", "three") // arrives while the upload runs
	r.MarkUploaded(s1)
	s2 := r.Story()
	if len(s2.Events) != 1 || s2.Events[0].Msg != "three" {
		t.Fatalf("second story = %+v: an event added during the upload must not be lost", s2.Events)
	}
	// A story that was not uploaded stays open and grows.
	r.Add("app", "four")
	if s3 := r.Story(); len(s3.Events) != 2 {
		t.Fatalf("an unsent story lost events: %+v", s3.Events)
	}
}

func TestFileNameAndSlug(t *testing.T) {
	now := time.Date(2026, 11, 18, 9, 15, 2, 0, time.UTC)
	if got := FileName(now, "Nathan's iPhone Duo!", "reconnect-auto"); got != "20261118-091502-nathan-s-iphone-duo-reconnect-auto.log" {
		t.Fatal(got)
	}
	if Slug("") != "device" || Slug("   ") != "device" || Slug("日本語") != "device" {
		t.Fatal("empty slug")
	}
	if got := FileName(now, "x", "../../etc; rm"); strings.ContainsAny(got, "/; ") {
		t.Fatalf("outcome not sanitised: %q", got)
	}
}

func TestCommandRejectsUnsafeNames(t *testing.T) {
	for _, bad := range []string{"", "a b.log", "a;b.log", "../a.log", "a.txt", "A.log", "a.log; rm -rf ~"} {
		if _, err := Command(bad); err == nil {
			t.Errorf("Command(%q) accepted", bad)
		}
	}
	if _, err := Command("20261118-091502-phone-connect.log"); err != nil {
		t.Fatal(err)
	}
}

// The command, run by a real shell: writes the file, keeps the newest 50 logs, and
// leaves no half-written file under a real name.
func TestCommandWritesAndPrunes(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, Dir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 55; i++ {
		name := FileName(base.Add(time.Duration(i)*time.Hour), "phone", "connect")
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte("old"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, base.Add(time.Duration(i)*time.Hour), base.Add(time.Duration(i)*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	file := "20261118-091502-phone-reconnect-auto.log"
	cmd, err := Command(file)
	if err != nil {
		t.Fatal(err)
	}
	c := exec.Command("sh", "-c", cmd)
	c.Env = []string{"HOME=" + home, "PATH=/usr/bin:/bin"}
	c.Stdin = strings.NewReader("the story\n")
	if out, err := c.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, file)); string(b) != "the story\n" {
		t.Fatalf("file = %q", b)
	}
	entries, _ := os.ReadDir(dir)
	logs := 0
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".part") {
			t.Errorf("temporary file left: %s", e.Name())
		}
		if strings.HasSuffix(e.Name(), ".log") {
			logs++
		}
	}
	if logs != Keep {
		t.Fatalf("%d logs kept, want %d", logs, Keep)
	}
	// The oldest are the ones gone.
	if _, err := os.Stat(filepath.Join(dir, FileName(base, "phone", "connect"))); err == nil {
		t.Fatal("the oldest log was kept")
	}
}

// fakeRunner stands in for the SSH connection.
type fakeRunner struct {
	cmd, stdin string
	err        error
	wait       bool
}

func (f *fakeRunner) RunQuiet(ctx context.Context, remote string, stdin io.Reader) error {
	if f.wait {
		<-ctx.Done()
		return ctx.Err()
	}
	b, _ := io.ReadAll(stdin)
	f.cmd, f.stdin = remote, string(b)
	return f.err
}

func TestUploadSendsTheStoryAndAdvancesTheBoundary(t *testing.T) {
	c := newClock()
	r := New(c.now)
	r.SetHeader("device-name", "Phone")
	r.Add("state", "reconnecting: attempt 1")
	r.Add("state", "ready: x")
	f := &fakeRunner{}
	file, err := r.Upload(context.Background(), f, "Phone")
	if err != nil {
		t.Fatal(err)
	}
	if file != "20261118-091500-phone-reconnect-auto.log" {
		t.Fatalf("file = %s", file)
	}
	if !strings.Contains(f.cmd, file) || !strings.Contains(f.stdin, "reconnecting: attempt 1") || !strings.Contains(f.stdin, "outcome: reconnect-auto") {
		t.Fatalf("cmd %q stdin %q", f.cmd, f.stdin)
	}
	if st := r.Story(); len(st.Events) != 1 || st.Events[0].Cat != "upload" {
		t.Fatalf("the next story should hold only the upload note: %+v", st.Events)
	}
}

func TestFailedUploadKeepsTheStoryOpen(t *testing.T) {
	r := New(newClock().now)
	r.Add("state", "ready: x")
	if _, err := r.Upload(context.Background(), &fakeRunner{err: errors.New("no connection is up")}, "Phone"); err == nil {
		t.Fatal("no error")
	}
	st := r.Story()
	if len(st.Events) != 2 || st.Events[1].Cat != "upload" || !strings.Contains(st.Events[1].Msg, "failed") {
		t.Fatalf("story = %+v", st.Events)
	}
	if !strings.Contains(r.Status(), "failed") {
		t.Fatal(r.Status())
	}
}

func TestUploadTimesOutAndOffIsOff(t *testing.T) {
	r := New(nil)
	r.Add("state", "ready: x")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := r.Upload(ctx, &fakeRunner{wait: true}, "Phone"); err == nil {
		t.Fatal("a cancelled upload succeeded")
	}
	r.SetEnabled(false)
	f := &fakeRunner{}
	if _, err := r.Upload(context.Background(), f, "Phone"); err == nil || f.cmd != "" {
		t.Fatalf("an upload ran while off: %v %q", err, f.cmd)
	}
	if !strings.Contains(r.Status(), "off") {
		t.Fatal(r.Status())
	}
}
