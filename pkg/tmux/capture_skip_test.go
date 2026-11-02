package tmux

import (
	"fmt"
	"math/rand"
	"strconv"
	"testing"
	"time"
)

// The "unchanged window" skip (capture.go): a window tmux says printed nothing
// since its screen was known current is served from the cache, even forced.
// Every test here is one way a screen could change without the browser seeing
// it, and asserts that it does see it.

// skipRig is one window, a settable clock, and a pane that "prints" the way tmux
// does: the screen and window_activity change together, the activity in whole
// seconds of the clock at the moment of printing.
type skipRig struct {
	t     *testing.T
	f     *fakeTmux
	s     *CaptureStore
	clock time.Time
}

func newSkipRig(t *testing.T) *skipRig {
	r := &skipRig{t: t, clock: time.Unix(1_700_000_000, 0)}
	r.f = &fakeTmux{
		listOut:  buildList([]string{"@0", "services", "0", "%0", "80", "24", "zsh"}),
		activity: map[string]string{},
		pid:      map[string]string{"@0": "4242"},
		inMode:   map[string]string{"@0": "0"},
	}
	r.s = newCaptureStoreWithRunner(r.f.run, func() time.Time { return r.clock })
	r.print("boot")
	return r
}

// print puts text on the screen now, stamping activity as tmux would.
func (r *skipRig) print(text string) {
	r.f.captureOut = text + "\n"
	r.f.activity["@0"] = strconv.FormatInt(r.clock.Unix(), 10)
}

func (r *skipRig) at(d time.Duration) *skipRig { r.clock = r.clock.Add(d); return r }

// poll is a forced capture of @0, as a preview's poll is.
func (r *skipRig) poll() CaptureEntry {
	r.t.Helper()
	es, err := r.s.CaptureWindows([]string{"@0"}, true)
	if err != nil || len(es) != 1 {
		r.t.Fatalf("CaptureWindows: %v, %d entries", err, len(es))
	}
	return es[0]
}

// expect polls and requires the screen the pane shows now.
func (r *skipRig) expect(what string) CaptureEntry {
	r.t.Helper()
	e := r.poll()
	if got := string(e.ANSI); got != what {
		r.t.Fatalf("served %q, but the pane shows %q", got, what)
	}
	return e
}

func (r *skipRig) forks() int { return len(r.f.captureArgs) }

func TestCleanWindowIsServedWithoutCapturing(t *testing.T) {
	r := newSkipRig(t)
	r.at(3 * time.Second)
	r.expect("boot")
	forks := r.forks()
	for i := 0; i < 5; i++ {
		e := r.at(1500 * time.Millisecond).expect("boot")
		if !e.CapturedAt.Equal(r.clock) {
			t.Fatalf("an unchanged screen must be re-dated to the check: %v, want %v", e.CapturedAt, r.clock)
		}
	}
	if r.forks() != forks {
		t.Fatalf("a window that printed nothing was captured %d more times", r.forks()-forks)
	}
}

// The whole-seconds hazard: capture at 10.2s, output at 10.7s — both "10".
func TestOutputInTheSecondOfTheCaptureIsSeen(t *testing.T) {
	r := newSkipRig(t)
	r.at(5*time.Second + 200*time.Millisecond)
	r.expect("boot")
	r.at(500 * time.Millisecond).print("later in the same second")
	r.at(800 * time.Millisecond).expect("later in the same second")
}

// Output in the same second as the output before it leaves window_activity
// unchanged, so equality alone would call the window clean.
func TestOutputInTheSecondOfEarlierOutputIsSeen(t *testing.T) {
	r := newSkipRig(t)
	r.at(5*time.Second + 100*time.Millisecond).print("first")
	r.at(200 * time.Millisecond).expect("first")
	r.at(400 * time.Millisecond).print("second, same second")
	r.at(time.Second).expect("second, same second")
}

// Output racing the capture itself: after list-windows, and after capture-pane.
func TestOutputDuringACaptureIsSeenNextPoll(t *testing.T) {
	for _, when := range []string{"after list-windows", "after capture-pane"} {
		t.Run(when, func(t *testing.T) {
			r := newSkipRig(t)
			r.at(3 * time.Second)
			hook := func() { r.at(30 * time.Millisecond).print("raced") }
			if when == "after list-windows" {
				r.f.afterList = hook
			} else {
				r.f.afterCapture = hook
			}
			r.poll() // the call the output raced
			r.f.afterList, r.f.afterCapture = nil, nil
			r.at(2 * time.Second).expect("raced")
		})
	}
}

// A wall clock stepped backwards stamps new output earlier than the screen's
// knownAt; the activity no longer matching the capture's is what catches it.
func TestOutputAfterTheClockSteppedBackIsSeen(t *testing.T) {
	r := newSkipRig(t)
	r.at(30 * time.Second)
	r.expect("boot")
	r.at(-20 * time.Second).print("after the step")
	r.at(time.Second).expect("after the step")
}

func TestANewPaneIdentityIsCapturedAfresh(t *testing.T) {
	for name, change := range map[string]func(r *skipRig){
		"active pane": func(r *skipRig) { r.f.listOut[0][3] = "%7" },
		"respawned":   func(r *skipRig) { r.f.pid["@0"] = "9999" },
		"resized":     func(r *skipRig) { r.f.listOut[0][4] = "100" },
		"mode":        func(r *skipRig) { r.f.inMode["@0"] = "1" },
	} {
		t.Run(name, func(t *testing.T) {
			r := newSkipRig(t)
			r.at(3 * time.Second)
			r.expect("boot")
			change(r)
			r.f.captureOut = "other screen\n" // with no output: activity unchanged
			r.at(2 * time.Second).expect("other screen")
		})
	}
}

// The net under every way a screen changes without output.
func TestACleanWindowIsStillCapturedEveryMaxCleanReuse(t *testing.T) {
	r := newSkipRig(t)
	r.at(3 * time.Second)
	r.expect("boot")
	r.f.captureOut = "changed with no output\n"
	deadline := r.clock.Add(MaxCleanReuse)
	for r.clock.Before(deadline) {
		r.at(time.Second).poll()
	}
	r.at(time.Second).expect("changed with no output")
}

func TestNoActivityFromTmuxMeansAlwaysCapture(t *testing.T) {
	r := newSkipRig(t)
	delete(r.f.activity, "@0")
	r.at(3 * time.Second)
	r.expect("boot")
	f := r.forks()
	r.at(2 * time.Second).expect("boot")
	if r.forks() != f+1 {
		t.Fatal("a tmux without window_activity must be captured every time")
	}
}

// The store never moves back to an earlier call's screen, and gens follow the
// order calls began in, not the wall clock.
func TestStoreKeepsTheLaterCallsScreen(t *testing.T) {
	s := newCaptureStoreWithRunner((&fakeTmux{}).run, time.Now)
	s.store("@0", CaptureEntry{ANSI: []byte("new"), Gen: 5})
	if got := s.store("@0", CaptureEntry{ANSI: []byte("old"), Gen: 4}); string(got.ANSI) != "new" {
		t.Fatalf("an earlier call's screen replaced a later one's: %q", got.ANSI)
	}
	if got := s.store("@0", CaptureEntry{ANSI: []byte("newest"), Gen: 6}); string(got.ANSI) != "newest" {
		t.Fatalf("a later call's screen was refused: %q", got.ANSI)
	}
}

func TestGensFollowCallsNotTheWallClock(t *testing.T) {
	r := newSkipRig(t)
	g1 := r.at(30 * time.Second).poll().Gen
	r.at(-20 * time.Second).print("x")
	if g2 := r.at(time.Second).poll().Gen; g2 <= g1 {
		t.Fatalf("gen went %d -> %d across a clock step back", g1, g2)
	}
}

func TestWireUnlessSendsOnlyChangedScreens(t *testing.T) {
	e := CaptureEntry{WindowID: "@0", Cols: 80, Rows: 24, ANSI: []byte("hi"), Gen: 3}
	h := e.Wire().Hash
	if w := e.WireUnless(h); !w.Same || w.Data != "" || w.Hash != h || w.Gen != 3 {
		t.Errorf("a held screen should go back as same: %+v", w)
	}
	if w := e.WireUnless("something else"); w.Same || w.Data == "" {
		t.Errorf("a changed screen should go in full: %+v", w)
	}
	if w := e.WireUnless(""); w.Same {
		t.Error("nothing held means in full")
	}
	wider := e
	wider.Cols = 81
	if wider.ScreenHash() == h {
		t.Error("the same bytes at another size draw differently, so must hash differently")
	}
}

// A model check: random prints at random sub-second moments, random forced
// polls between them. With nothing printing during a poll, every poll must
// serve exactly what the pane shows — a single stale serve fails.
func TestRandomPrintsAndPollsNeverServeAStaleScreen(t *testing.T) {
	for seed := int64(1); seed <= 200; seed++ {
		rng := rand.New(rand.NewSource(seed))
		r := newSkipRig(t)
		r.at(time.Duration(rng.Intn(1000)) * time.Millisecond)
		shown := "boot"
		for step := 0; step < 300; step++ {
			r.at(time.Duration(rng.Intn(700)) * time.Millisecond)
			if rng.Intn(3) == 0 {
				shown = fmt.Sprintf("print %d", step)
				r.print(shown)
				continue
			}
			if got := string(r.poll().ANSI); got != shown {
				t.Fatalf("seed %d step %d: served %q, the pane shows %q", seed, step, got, shown)
			}
		}
	}
}
