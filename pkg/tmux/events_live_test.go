package tmux

import (
	"context"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// The event-driven layout watcher (events.go) against a REAL tmux server: a real
// control-mode client, real notifications, real subscriptions. Fakes cannot prove
// what this rests on — that tmux announces each change to a control client
// attached with -f no-output,ignore-size, that the subscriptions fire on a pane's
// program changing, and that the control client never touches a pane (item 242:
// a command whose output tmux shows in a pane put the user's pane in view mode).
//
// Skipped, not failed, where tmux is absent.

type liveRig struct {
	socket string
	ext    tmuxRunner // the "user": commands not counted against the watcher
	calls  atomic.Int64
	ctrl   *Controller
	w      *LayoutWatcher
	mu     sync.Mutex
	sends  []time.Time
	stop   func()
}

func startLiveRig(t *testing.T, events bool, safety time.Duration) *liveRig {
	t.Helper()
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed — skipping the live layout-watcher test")
	}
	r := &liveRig{socket: filepath.Join(t.TempDir(), "ttg-events.sock")}
	r.ext = func(args ...string) (string, error) { return runTmuxOn(r.socket, args...) }
	if _, err := r.ext("new-session", "-d", "-s", "live", "-x", "120", "-y", "40"); err != nil {
		t.Skipf("could not start a tmux server: %v", err)
	}
	t.Cleanup(func() { _, _ = r.ext("kill-server") })
	if _, err := r.ext("new-window", "-d", "-t", "live"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, r.ext, func() bool {
		out, err := r.ext("list-panes", "-a", "-F", "#{pane_current_command}")
		if err != nil {
			return false
		}
		for _, c := range strings.Fields(out) {
			if !paneIsIdle(c) {
				return false
			}
		}
		return true
	})
	r.ctrl = newControllerWithRunner("live", false, "", func(args ...string) (string, error) {
		r.calls.Add(1)
		return runTmuxOn(r.socket, args...)
	})
	r.ctrl.socket = r.socket
	if err := r.ctrl.Start(); err != nil {
		t.Fatal(err)
	}
	r.w = NewLayoutWatcher(r.ctrl, func() {
		r.mu.Lock()
		r.sends = append(r.sends, time.Now())
		r.mu.Unlock()
	})
	r.w.Safety = safety
	if !events {
		r.w.DisableEvents()
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { r.w.Run(ctx); close(done) }()
	r.stop = func() { cancel(); <-done }
	t.Cleanup(r.stop)
	if events {
		r.waitControl(t, 1)
	}
	return r
}

// controlClients counts the control-mode clients attached to the server.
func (r *liveRig) controlClients(t *testing.T) int {
	out, err := r.ext("list-clients", "-F", "#{client_control_mode}")
	if err != nil {
		return 0
	}
	return strings.Count(out, "1")
}

func (r *liveRig) waitControl(t *testing.T, n int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if r.controlClients(t) == n {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("control clients = %d, want %d", r.controlClients(t), n)
}

// await returns how long after `since` the layout first satisfied ok.
func (r *liveRig) await(t *testing.T, what string, since time.Time, ok func(*Layout) bool) time.Duration {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if l := r.ctrl.GetLayout(); l != nil && ok(l) {
			return time.Since(since)
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("%s never reached the layout", what)
	return 0
}

func windowNamed(l *Layout, id string) *Window {
	for i := range l.Windows {
		if l.Windows[i].ID == id {
			return &l.Windows[i]
		}
	}
	return nil
}

func TestLiveWatcherCarriesEachChangeToTheClient(t *testing.T) {
	r := startLiveRig(t, true, time.Hour)
	l := r.ctrl.GetLayout()
	if len(l.Windows) != 2 {
		t.Fatalf("windows = %d", len(l.Windows))
	}
	other := l.Windows[0].ID
	if other == l.ActiveWinID {
		other = l.Windows[1].ID
	}
	// The watcher's control client does not count as a client of the session
	// (selfHeal would otherwise see every split as coupled).
	if n := r.ctrl.clientCount("live"); n != 0 {
		t.Fatalf("clientCount counted the control client: %d", n)
	}

	// switch
	t0 := time.Now()
	r.ext("select-window", "-t", other)
	d := r.await(t, "switch", t0, func(l *Layout) bool { return l.ActiveWinID == other })
	t.Logf("switch reached the layout in %v", d)

	// split
	t0 = time.Now()
	r.ext("split-window", "-h", "-t", other)
	r.await(t, "split", t0, func(l *Layout) bool { w := windowNamed(l, other); return w != nil && len(w.Panes) == 2 })

	// pane switch
	panes := windowNamed(r.ctrl.GetLayout(), other).Panes
	target := panes[0].ID
	if panes[0].Active {
		target = panes[1].ID
	}
	t0 = time.Now()
	r.ext("select-pane", "-t", target)
	r.await(t, "pane switch", t0, func(l *Layout) bool { return l.ActivePaneID == target })

	// resize
	t0 = time.Now()
	r.ext("resize-pane", "-t", target, "-x", "30")
	r.await(t, "resize", t0, func(l *Layout) bool {
		for _, p := range windowNamed(l, other).Panes {
			if p.ID == target {
				return p.Width == 30
			}
		}
		return false
	})

	// rename
	t0 = time.Now()
	r.ext("rename-window", "-t", other, "renamed-246")
	r.await(t, "rename", t0, func(l *Layout) bool { w := windowNamed(l, other); return w != nil && w.Name == "renamed-246" })

	// copy mode entered from outside reaches ActivePaneInMode; leave it again.
	t0 = time.Now()
	r.ext("copy-mode", "-t", target)
	r.await(t, "copy mode", t0, func(l *Layout) bool { return l.ActivePaneInMode })
	r.ext("send-keys", "-t", target, "-X", "cancel")
	r.await(t, "copy mode exit", time.Now(), func(l *Layout) bool { return !l.ActivePaneInMode })

	// A background program change updates the app key, with nobody touching the
	// client: the ttg-panes subscription sees the command change.
	before := r.ctrl.GetLayout().ActivePaneApp
	if before == nil {
		t.Fatal("no app key before")
	}
	t0 = time.Now()
	r.ext("send-keys", "-t", target, "sleep 300", "Enter")
	d = r.await(t, "program change", t0, func(l *Layout) bool {
		return l.ActivePaneApp != nil && l.ActivePaneApp.Key != before.Key
	})
	t.Logf("program change (%s -> %s) reached the layout in %v", before.Key, r.ctrl.GetLayout().ActivePaneApp.Key, d)

	// A shared option written by another process (no nudge here) reaches the
	// layout through the ttg-state subscription.
	t0 = time.Now()
	r.ext("set-option", "-g", StateOptionDefault, `{"rev":7,"x":"from-elsewhere"}`)
	d = r.await(t, "state option", t0, func(l *Layout) bool { return strings.Contains(string(l.State), "from-elsewhere") })
	t.Logf("an outside @ttg_state write reached the layout in %v", d)
	// …and @ttg_working, which the stoplight hooks set.
	t0 = time.Now()
	r.ext("set-option", "-w", "-t", other, "@ttg_working", "2")
	d = r.await(t, "@ttg_working", t0, func(l *Layout) bool { return l.AllWorking[other] == "2" })
	t.Logf("an outside @ttg_working write reached the layout in %v", d)

	// new window, close
	t0 = time.Now()
	out, err := r.ext("new-window", "-d", "-t", "live", "-P", "-F", "#{window_id}")
	if err != nil {
		t.Fatal(err)
	}
	nw := strings.TrimSpace(out)
	r.await(t, "new window", t0, func(l *Layout) bool { return windowNamed(l, nw) != nil })
	t0 = time.Now()
	r.ext("kill-window", "-t", nw)
	r.await(t, "close", t0, func(l *Layout) bool { return windowNamed(l, nw) == nil })

	// Never a pane in a mode, never a program changed by the watcher.
	out, _ = r.ext("list-panes", "-a", "-F", "#{pane_in_mode}")
	if strings.Contains(out, "1") {
		t.Fatalf("a pane is in a mode after the watcher ran: %q", out)
	}
	if n := r.w.PollRefreshes.Load(); n != 0 {
		t.Fatalf("polled %d times with a control client attached", n)
	}
	r.stop()
	r.waitControl(t, 0) // the control client leaves with the connection
}

func TestLiveWatcherIsSilentWhenIdle(t *testing.T) {
	const safety = 700 * time.Millisecond
	r := startLiveRig(t, true, safety)
	time.Sleep(1500 * time.Millisecond) // the attach catch-up and the subscriptions' first values
	ev0, sf0, calls0 := r.w.EventRefreshes.Load(), r.w.SafetyRefreshes.Load(), r.calls.Load()
	bc0 := r.w.BufferChecks.Load()
	time.Sleep(2500 * time.Millisecond)
	ev, sf, calls := r.w.EventRefreshes.Load()-ev0, r.w.SafetyRefreshes.Load()-sf0, r.calls.Load()-calls0
	// Commands one refresh costs, measured.
	c0 := r.calls.Load()
	r.ctrl.RefreshLayout()
	per := r.calls.Load() - c0
	t.Logf("idle 2.5s: %d event refreshes, %d safety refreshes, %d tmux commands (%d per refresh)", ev, sf, calls, per)
	if ev != 0 {
		t.Fatalf("%d event refreshes while idle", ev)
	}
	if sf < 2 || sf > 5 {
		t.Fatalf("%d safety refreshes in 2.5s at %v", sf, safety)
	}
	// Beside the refreshes: one list-buffers a second at most (checkBuffers), and
	// none on a tmux that announces buffers itself (3.4+).
	bc := r.w.BufferChecks.Load() - bc0
	if bc > 3 {
		t.Fatalf("%d paste buffer listings in 2.5s", bc)
	}
	if v, _ := r.ext("display-message", "-p", "#{version}"); announcesBuffers(v) && bc != 0 {
		t.Fatalf("%d paste buffer listings in 2.5s on tmux %s, which announces buffers", bc, strings.TrimSpace(v))
	}
	if calls > sf*(per+1)+bc {
		t.Fatalf("%d tmux commands while idle, more than %d safety refreshes account for", calls, sf)
	}
	out, _ := r.ext("list-panes", "-a", "-F", "#{pane_in_mode}")
	if strings.Contains(out, "1") {
		t.Fatalf("a pane is in a mode: %q", out)
	}
}

// TestLiveSwitchLatency measures how long a window switch made outside tmuxtogo
// (the phone's own Ctrl+B n, another client) takes to reach the layout: the
// fixed 500 ms poll this replaces, then the event watcher. Logged with -v; the
// numbers are in HANDOFF-246.md (retired; in git at 80e52aec). The only assertion is that events are not worse.
func TestLiveSwitchLatency(t *testing.T) {
	measure := func(events bool) (mean, p50, max time.Duration, perRefresh time.Duration) {
		r := startLiveRig(t, events, time.Hour)
		defer r.stop()
		l := r.ctrl.GetLayout()
		ids := []string{l.Windows[0].ID, l.Windows[1].ID}
		var ds []time.Duration
		for i := 0; i < 12; i++ {
			target := ids[i%2]
			if r.ctrl.GetLayout().ActiveWinID == target {
				target = ids[(i+1)%2]
			}
			time.Sleep(time.Duration(37*i%300) * time.Millisecond) // vary the phase against the poll
			t0 := time.Now()
			r.ext("select-window", "-t", target)
			ds = append(ds, r.await(t, "switch", t0, func(l *Layout) bool { return l.ActiveWinID == target }))
		}
		sort.Slice(ds, func(i, j int) bool { return ds[i] < ds[j] })
		var sum time.Duration
		for _, d := range ds {
			sum += d
		}
		t0 := time.Now()
		for i := 0; i < 5; i++ {
			r.ctrl.RefreshLayout()
		}
		return sum / time.Duration(len(ds)), ds[len(ds)/2], ds[len(ds)-1], time.Since(t0) / 5
	}
	pm, p50p, pmax, pr := measure(false)
	em, p50e, emax, er := measure(true)
	t.Logf("LATENCY poll(500ms): mean %v p50 %v max %v | refresh %v", pm.Round(time.Millisecond), p50p.Round(time.Millisecond), pmax.Round(time.Millisecond), pr.Round(time.Millisecond))
	t.Logf("LATENCY events:      mean %v p50 %v max %v | refresh %v", em.Round(time.Millisecond), p50e.Round(time.Millisecond), emax.Round(time.Millisecond), er.Round(time.Millisecond))
	if em > pm {
		t.Fatalf("event-driven switches are slower than the poll: %v > %v", em, pm)
	}
}

// A split region's connection views its window through a web-* grouped session
// armed with destroy-unattached. The control client must sit on the group's base
// session instead: tmux destroys the shadow when the region's client leaves, and
// tmux 3.3a crashes if a control client is still on it.
func TestLiveControlClientNeverSitsOnAShadowSession(t *testing.T) {
	r := startLiveRig(t, true, time.Hour)
	if _, err := r.ext("new-session", "-d", "-t", "live", "-s", "web-h246"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.ext("set-option", "-t", "web-h246", "destroy-unattached", "off"); err != nil {
		t.Fatal(err)
	}
	region := newControllerWithRunner("web-h246", true, "live", func(args ...string) (string, error) {
		return runTmuxOn(r.socket, args...)
	})
	region.socket = r.socket
	if err := region.Start(); err != nil {
		t.Fatal(err)
	}
	w := NewLayoutWatcher(region, func() {})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { w.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	r.waitControl(t, 2)
	out, _ := r.ext("list-clients", "-F", "#{client_control_mode} #{client_session}")
	if strings.Contains(out, "1 web-h246") {
		t.Fatalf("a control client sits on the shadow session:\n%s", out)
	}
	// The shadow is destroyed (its real client left): the server survives.
	if _, err := r.ext("kill-session", "-t", "=web-h246"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	if _, err := r.ext("list-sessions"); err != nil {
		t.Fatalf("tmux server died: %v", err)
	}
}

// Item 281: in a POSIX locale (a remote login that forwards no LANG) tmux flags a client
// attached without -u utf8=0. The control client is a client too.
func TestLiveControlClientIsUTF8InAPosixLocale(t *testing.T) {
	t.Setenv("LANG", "C")
	t.Setenv("LC_ALL", "C")
	t.Setenv("LC_CTYPE", "C")
	r := startLiveRig(t, true, time.Hour)
	r.waitControl(t, 1)
	out, err := r.ext("list-clients", "-F", "#{client_control_mode} #{client_utf8}")
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.TrimSpace(out); got != "1 1" {
		t.Fatalf("clients (control mode, utf8) = %q, want the control client flagged utf8: \"1 1\"", got)
	}
}

// Item 278: tmux's rectangle selection reaches the layout through the ttg-panes
// subscription alone (#{rectangle_toggle}; copy-mode enter/exit has its own
// notification, a rectangle toggle has none), with no safety poll and nothing run
// over the control client that a pane could show (item 242).
func TestLiveRectangleToggleReachesTheLayout(t *testing.T) {
	r := startLiveRig(t, true, time.Hour)
	target := r.ctrl.GetLayout().ActivePaneID
	if target == "" {
		t.Fatal("no active pane")
	}
	// Copy mode renames the window to "[tmux]" (automatic-rename), and that
	// notification can land after the toggle and refresh the layout by chance: a
	// fixed name turns automatic-rename off, so only the subscription can carry it.
	l0 := r.ctrl.GetLayout()
	r.ext("rename-window", "-t", l0.ActiveWinID, "rect-278")
	r.await(t, "rename", time.Now(), func(l *Layout) bool { w := windowNamed(l, l0.ActiveWinID); return w != nil && w.Name == "rect-278" })
	r.ext("copy-mode", "-t", target)
	r.await(t, "copy mode", time.Now(), func(l *Layout) bool { return l.ActivePaneInMode })
	time.Sleep(300 * time.Millisecond) // anything else copy mode announces has arrived
	if r.ctrl.GetLayout().ActivePaneRectSelect {
		t.Fatal("rectangle selection on before the toggle")
	}
	t0 := time.Now()
	r.ext("send-keys", "-t", target, "-X", "rectangle-toggle")
	d := r.await(t, "rectangle on", t0, func(l *Layout) bool { return l.ActivePaneRectSelect })
	t.Logf("rectangle-toggle reached the layout in %v", d)
	var pane *Pane
	for _, w := range r.ctrl.GetLayout().Windows {
		for i := range w.Panes {
			if w.Panes[i].ID == target {
				pane = &w.Panes[i]
			}
		}
	}
	if pane == nil || !pane.RectSelect {
		t.Fatalf("pane row lacks rectSelect: %+v", pane)
	}
	t0 = time.Now()
	r.ext("send-keys", "-t", target, "-X", "rectangle-toggle")
	r.await(t, "rectangle off", t0, func(l *Layout) bool { return !l.ActivePaneRectSelect && l.ActivePaneInMode })
	r.ext("send-keys", "-t", target, "-X", "cancel")
	r.await(t, "copy mode exit", time.Now(), func(l *Layout) bool { return !l.ActivePaneInMode && !l.ActivePaneRectSelect })
	if n := r.w.PollRefreshes.Load(); n != 0 {
		t.Fatalf("polled %d times with a control client attached", n)
	}
	if n := r.w.SafetyRefreshes.Load(); n != 0 {
		t.Fatalf("%d safety refreshes: the toggle did not come from the subscription", n)
	}
}

// Item 304: a paste buffer set or deleted outside tmuxtogo reaches the layout without
// the safety refresh, also on tmux older than 3.4, which sends no
// %paste-buffer-changed (checkBuffers). A server with no buffer at all must survive
// the watcher.
func TestLiveOutsidePasteBufferReachesTheLayout(t *testing.T) {
	r := startLiveRig(t, true, time.Hour)
	time.Sleep(1500 * time.Millisecond) // the subscriptions' first values, with no buffer yet
	has := func(l *Layout, name string) bool {
		for _, b := range l.Buffers {
			if b.Name == name {
				return true
			}
		}
		return false
	}
	t0 := time.Now()
	if _, err := r.ext("set-buffer", "-b", "ttg-304", "--", "from-elsewhere"); err != nil {
		t.Fatal(err)
	}
	d := r.await(t, "new paste buffer", t0, func(l *Layout) bool { return has(l, "ttg-304") })
	t.Logf("an outside set-buffer reached the layout in %v", d)
	t0 = time.Now()
	if _, err := r.ext("delete-buffer", "-b", "ttg-304"); err != nil {
		t.Fatal(err)
	}
	r.await(t, "deleted paste buffer", t0, func(l *Layout) bool { return !has(l, "ttg-304") })
}
