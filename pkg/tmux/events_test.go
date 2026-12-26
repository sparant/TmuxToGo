package tmux

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestNoteParserMapsNotificationsToRefreshes(t *testing.T) {
	cases := []struct {
		line string
		want Notification
	}{
		// Window and pane structure: switch, split, rename, close, resize, zoom.
		{"%layout-change @1 b25d,80x24,0,0,1 b25d,80x24,0,0,1 *", NoteRefresh},
		{"%window-add @4", NoteRefresh},
		{"%window-close @4", NoteRefresh},
		{"%window-renamed @1 editor", NoteRefresh},
		{"%unlinked-window-add @9", NoteRefresh},
		{"%unlinked-window-close @9", NoteRefresh},
		{"%unlinked-window-renamed @9 logs", NoteRefresh},
		{"%session-window-changed $1 @2", NoteRefresh},
		{"%window-pane-changed @1 %3", NoteRefresh},
		{"%pane-mode-changed %3", NoteRefresh},
		// Sessions, including a client (our own phone's) moving between them.
		{"%session-changed $2 work", NoteRefresh},
		{"%session-renamed $2 play", NoteRefresh},
		{"%sessions-changed", NoteRefresh},
		{"%client-session-changed /dev/pts/3 $2 work", NoteRefresh},
		{"%client-detached /dev/pts/3", NoteRefresh},
		{"%paste-buffer-changed buffer0", NoteRefresh},
		{"%paste-buffer-deleted buffer0", NoteRefresh},
		{"%subscription-changed ttg-panes $1 - - - : %1.42.vim;", NoteRefresh},
		// Not layout: pane bytes, flow control, messages, unknown future lines.
		{"%output %1 hello", NoteIgnore},
		{"%extended-output %1 10 : hello", NoteIgnore},
		{"%pause %1", NoteIgnore},
		{"%continue %1", NoteIgnore},
		{"%message hi", NoteIgnore},
		{"%config-error x", NoteIgnore},
		{"%some-future-note @1", NoteIgnore},
		{"", NoteIgnore},
		{"%exit", NoteExit},
		{"%exit detached", NoteExit},
	}
	for _, c := range cases {
		var p NoteParser
		if got := p.Feed(c.line); got != c.want {
			t.Errorf("Feed(%q) = %v, want %v", c.line, got, c.want)
		}
	}
}

func TestNoteParserSkipsCommandReplies(t *testing.T) {
	var p NoteParser
	seq := []struct {
		line string
		want Notification
	}{
		{"%begin 1700000000 12 1", NoteIgnore},
		{"%layout-change @1 x x *", NoteIgnore}, // a reply line that looks like a note
		{"%window-add @3", NoteIgnore},
		{"%end 1700000000 12 1", NoteIgnore},
		{"%window-add @3", NoteRefresh},
		{"%begin 1700000000 13 1", NoteIgnore},
		{"parse error: unknown command", NoteIgnore},
		{"%error 1700000000 13 1", NoteIgnore},
		{"%sessions-changed", NoteRefresh},
	}
	for i, s := range seq {
		if got := p.Feed(s.line); got != s.want {
			t.Errorf("step %d Feed(%q) = %v, want %v", i, s.line, got, s.want)
		}
	}
}

func TestSubscriptionsAreQuotedAndCoverTheUnannounced(t *testing.T) {
	c := newControllerWithRunner("services", false, "", oneSessionServer().run)
	c.SetStateProfile("phone", "")
	subs := c.subscriptions()
	all := strings.Join(subs, "\n")
	for _, want := range []string{"pane_current_command", "pane_pid", "@ttg_working", "@ttg_state_phone",
		CommonStateOption, MarksOption, AppRulesOption} {
		if !strings.Contains(all, want) {
			t.Errorf("subscriptions miss %s:\n%s", want, all)
		}
	}
	for _, s := range subs {
		if strings.Contains(s, "'") {
			t.Errorf("subscription %q contains a single quote", s)
		}
		cmd := subscribeCmd(s)
		if !strings.HasPrefix(cmd, "refresh-client -B '") || !strings.HasSuffix(cmd, "'") {
			t.Errorf("subscribeCmd(%q) = %q", s, cmd)
		}
		if strings.Count(s, ":") < 2 {
			t.Errorf("subscription %q is not name:what:format", s)
		}
	}
}

// fakeConn is a control client the test drives by hand.
type fakeConn struct {
	lines  chan string
	mu     sync.Mutex
	sent   []string
	closed bool
}

func newFakeConn() *fakeConn { return &fakeConn{lines: make(chan string, 64)} }

func (f *fakeConn) Lines() <-chan string { return f.lines }
func (f *fakeConn) Send(cmd string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, cmd)
	return nil
}
func (f *fakeConn) Close() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.closed = true
}
func (f *fakeConn) sentCmds() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.sent...)
}

type watchRig struct {
	srv   *fakeServer
	ctrl  *Controller
	w     *LayoutWatcher
	conns chan *fakeConn
	sends chan struct{}
	stop  func()
}

func newWatchRig(t *testing.T, safety time.Duration, events bool) *watchRig {
	t.Helper()
	srv := oneSessionServer()
	ctrl := newControllerWithRunner("services", false, "", srv.run)
	if err := ctrl.Start(); err != nil {
		t.Fatal(err)
	}
	r := &watchRig{srv: srv, ctrl: ctrl, conns: make(chan *fakeConn, 8), sends: make(chan struct{}, 64)}
	r.w = NewLayoutWatcher(ctrl, func() { r.sends <- struct{}{} })
	r.w.Safety = safety
	r.w.Poll = 40 * time.Millisecond
	r.w.Debounce = 5 * time.Millisecond
	if events {
		r.w.start = func(id string) (controlConn, error) {
			c := newFakeConn()
			r.conns <- c
			return c, nil
		}
	} else {
		r.w.DisableEvents()
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { r.w.Run(ctx); close(done) }()
	r.stop = func() { cancel(); <-done }
	t.Cleanup(r.stop)
	return r
}

func (r *watchRig) conn(t *testing.T) *fakeConn {
	t.Helper()
	select {
	case c := <-r.conns:
		return c
	case <-time.After(2 * time.Second):
		t.Fatal("the watcher never attached a control client")
		return nil
	}
}

func (r *watchRig) waitSend(t *testing.T) {
	t.Helper()
	select {
	case <-r.sends:
	case <-time.After(2 * time.Second):
		t.Fatal("no refresh was sent")
	}
}

func (r *watchRig) drainSends() int {
	n := 0
	for {
		select {
		case <-r.sends:
			n++
		default:
			return n
		}
	}
}

func TestWatcherRefreshesOncePerBurstAndIsQuietOtherwise(t *testing.T) {
	r := newWatchRig(t, time.Hour, true)
	c := r.conn(t)
	r.waitSend(t) // the catch-up refresh after attaching
	time.Sleep(30 * time.Millisecond)
	r.drainSends()

	// Idle: nothing is refreshed, so nothing runs against tmux.
	r.srv.mu.Lock()
	before := len(r.srv.calls)
	r.srv.mu.Unlock()
	time.Sleep(150 * time.Millisecond)
	if n := r.drainSends(); n != 0 {
		t.Fatalf("%d refreshes while tmux was quiet", n)
	}
	r.srv.mu.Lock()
	idleCalls := len(r.srv.calls) - before
	r.srv.mu.Unlock()
	if idleCalls != 0 {
		t.Fatalf("%d tmux commands while idle", idleCalls)
	}

	// A split is a burst of notifications: one refresh.
	ev := r.w.EventRefreshes.Load()
	c.lines <- "%layout-change @0 x x *"
	c.lines <- "%window-pane-changed @0 %5"
	r.waitSend(t)
	time.Sleep(40 * time.Millisecond)
	if extra := r.drainSends(); extra != 0 {
		t.Fatalf("a burst of two notifications made %d refreshes", 1+extra)
	}
	if got := r.w.EventRefreshes.Load() - ev; got != 1 {
		t.Fatalf("event refreshes = %d, want 1", got)
	}

	// Pane output and command replies are not layout changes.
	c.lines <- "%output %0 hello"
	c.lines <- "%begin 1 2 1"
	c.lines <- "%layout-change @0 x x *"
	c.lines <- "%end 1 2 1"
	time.Sleep(60 * time.Millisecond)
	if n := r.drainSends(); n != 0 {
		t.Fatalf("output / a reply block caused %d refreshes", n)
	}
}

func TestWatcherSubscribesAndFollowsTheSession(t *testing.T) {
	r := newWatchRig(t, time.Hour, true)
	c := r.conn(t)
	r.waitSend(t)
	sent := c.sentCmds()
	subs := 0
	for _, s := range sent {
		if strings.HasPrefix(s, "refresh-client -B ") {
			subs++
		}
		if strings.Contains(s, "run-shell") || strings.Contains(s, "display-message") {
			t.Fatalf("the control client sent %q (its output could land in a pane)", s)
		}
	}
	if subs != len(r.ctrl.subscriptions()) {
		t.Fatalf("sent %d subscriptions, want %d: %q", subs, len(r.ctrl.subscriptions()), sent)
	}

	// The connection's view moves to another session: the control client follows.
	r.srv.mu.Lock()
	r.srv.sessions[0]["session_id"] = "$7"
	for _, w := range r.srv.windows {
		w["session_id"] = "$7"
	}
	for _, p := range r.srv.panes {
		p["session_id"] = "$7"
	}
	r.srv.mu.Unlock()
	c.lines <- "%client-session-changed /dev/pts/1 $7 services"
	r.waitSend(t)
	time.Sleep(20 * time.Millisecond)
	found := false
	for _, s := range c.sentCmds() {
		if s == "switch-client -t '$7'" {
			found = true
		}
	}
	if !found {
		t.Fatalf("control client did not follow to $7: %q", c.sentCmds())
	}
}

func TestWatcherSafetyRefreshWhenQuiet(t *testing.T) {
	r := newWatchRig(t, 60*time.Millisecond, true)
	r.conn(t)
	time.Sleep(250 * time.Millisecond)
	if n := r.w.SafetyRefreshes.Load(); n < 2 || n > 5 {
		t.Fatalf("safety refreshes in 250ms at 60ms = %d", n)
	}
	if n := r.w.PollRefreshes.Load(); n != 0 {
		t.Fatalf("polled %d times with a control client attached", n)
	}
}

func TestWatcherPollsWhileNoControlClientAndReattaches(t *testing.T) {
	r := newWatchRig(t, time.Hour, true)
	c := r.conn(t)
	c.lines <- "%begin 1 1 1"
	c.lines <- "%end 1 1 1"
	time.Sleep(20 * time.Millisecond)
	close(c.lines) // tmux went away
	time.Sleep(200 * time.Millisecond)
	if n := r.w.PollRefreshes.Load(); n < 2 {
		t.Fatalf("polled %d times with no control client", n)
	}
	c2 := r.conn(t) // retried after the backoff
	if c2 == c {
		t.Fatal("same conn")
	}
	if !c.closed {
		t.Fatal("the dead control client was not closed")
	}
}

func TestWatcherWithEventsDisabledPolls(t *testing.T) {
	r := newWatchRig(t, time.Hour, false)
	time.Sleep(150 * time.Millisecond)
	if n := r.w.PollRefreshes.Load(); n < 2 {
		t.Fatalf("polled %d times", n)
	}
	if n := r.w.Attaches.Load(); n != 0 {
		t.Fatalf("attached %d control clients with events disabled", n)
	}
}

func TestRecognitionRunsOnlyWhenThePaneProgramChanges(t *testing.T) {
	srv := oneSessionServer()
	c := newControllerWithRunner("services", false, "", srv.run)
	for i := 0; i < 3; i++ {
		if err := c.RefreshLayout(); err != nil {
			t.Fatal(err)
		}
	}
	if n := c.recognised.Load(); n != 1 {
		t.Fatalf("three refreshes of an unchanged pane recognised %d times, want 1", n)
	}
	if c.GetLayout().ActivePaneApp == nil {
		t.Fatal("the reused answer was not put in the layout")
	}
	srv.mu.Lock()
	srv.panes[0]["pane_current_command"] = "vim"
	srv.mu.Unlock()
	c.RefreshLayout()
	if n := c.recognised.Load(); n != 2 {
		t.Fatalf("a command change recognised %d times in all, want 2", n)
	}
	c.RefreshLayout()
	if n := c.recognised.Load(); n != 2 {
		t.Fatalf("recognised again with nothing changed (%d)", n)
	}
	// A trace asks for a fresh look on the next refresh.
	if _, err := c.AppTrace(nil, nil, false); err != nil {
		t.Fatal(err)
	}
	c.RefreshLayout()
	if n := c.recognised.Load(); n != 3 {
		t.Fatalf("after a trace recognised %d times in all, want 3", n)
	}
	// Switching to the other window's pane is a different pane.
	srv.mu.Lock()
	srv.windows[0]["window_active"], srv.windows[1]["window_active"] = "0", "1"
	srv.mu.Unlock()
	c.RefreshLayout()
	if n := c.recognised.Load(); n != 4 {
		t.Fatalf("a window switch recognised %d times in all, want 4", n)
	}
}

func TestAnOptionWriteRefreshesEveryWatcherAtOnce(t *testing.T) {
	a := newWatchRig(t, time.Hour, true)
	b := newWatchRig(t, time.Hour, true)
	a.conn(t)
	b.conn(t)
	a.waitSend(t)
	b.waitSend(t)
	time.Sleep(30 * time.Millisecond)
	a.drainSends()
	b.drainSends()
	if err := a.ctrl.SetGlobalOption(StateOptionDefault, `{"rev":2}`); err != nil {
		t.Fatal(err)
	}
	a.waitSend(t) // the writer's own client
	b.waitSend(t) // and another connection in this process
}

func TestAnnouncesBuffers(t *testing.T) {
	for v, want := range map[string]bool{
		"3.4": true, "3.4\n": true, "3.5a": true, "next-3.6": true, "4.0": true,
		"3.3a": false, "3.2": false, "2.9a": false, "": false, "master": false,
	} {
		if got := announcesBuffers(v); got != want {
			t.Errorf("announcesBuffers(%q) = %v, want %v", v, got, want)
		}
	}
}

// A tmux that announces paste buffers (3.4+) is never asked for its list: the
// notifications are the event (item 304's once-a-second listing only stands in
// for them on an older tmux).
func TestWatcherNeverListsBuffersOnATmuxThatAnnouncesThem(t *testing.T) {
	srv := oneSessionServer()
	var lists atomic.Int32
	ctrl := newControllerWithRunner("services", false, "", func(args ...string) (string, error) {
		switch {
		case len(args) > 0 && args[0] == "list-buffers":
			lists.Add(1)
		case len(args) > 2 && args[0] == "display-message" && args[2] == "#{version}":
			return "3.4\n", nil
		}
		return srv.run(args...)
	})
	if err := ctrl.Start(); err != nil {
		t.Fatal(err)
	}
	sends := make(chan struct{}, 64)
	w := NewLayoutWatcher(ctrl, func() { sends <- struct{}{} })
	w.Safety, w.BufferCheck, w.Debounce = time.Hour, 10*time.Millisecond, 5*time.Millisecond
	w.start = func(string) (controlConn, error) { return newFakeConn(), nil }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { w.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	<-sends // the attach catch-up
	before := lists.Load()
	time.Sleep(150 * time.Millisecond)
	if n := w.BufferChecks.Load(); n != 0 {
		t.Fatalf("%d buffer listings on a tmux that announces buffers", n)
	}
	if n := lists.Load() - before; n != 0 {
		t.Fatalf("%d list-buffers while idle", n)
	}
}

// Item 304: until tmux has announced a paste buffer, the watcher lists them and
// refreshes when the list differs from the layout's; once announced it stops.
func TestWatcherListsBuffersUntilTmuxAnnouncesThem(t *testing.T) {
	var list atomic.Value
	list.Store("")
	srv := oneSessionServer()
	ctrl := newControllerWithRunner("services", false, "", func(args ...string) (string, error) {
		if len(args) > 0 && args[0] == "list-buffers" {
			return list.Load().(string), nil
		}
		return srv.run(args...)
	})
	if err := ctrl.Start(); err != nil {
		t.Fatal(err)
	}
	conns := make(chan *fakeConn, 1)
	sends := make(chan struct{}, 64)
	w := NewLayoutWatcher(ctrl, func() { sends <- struct{}{} })
	w.Safety, w.BufferCheck, w.Debounce = time.Hour, 20*time.Millisecond, 5*time.Millisecond
	w.start = func(string) (controlConn, error) { c := newFakeConn(); conns <- c; return c, nil }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { w.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	c := <-conns
	<-sends // the attach catch-up
	time.Sleep(80 * time.Millisecond)
	if n := len(sends); n != 0 {
		t.Fatalf("an unchanged buffer list caused %d refreshes", n)
	}
	list.Store("1700000000\t5\tbuffer0\n")
	select {
	case <-sends:
	case <-time.After(2 * time.Second):
		t.Fatal("a new paste buffer never reached the layout")
	}
	c.lines <- "%paste-buffer-changed buffer0"
	<-sends
	time.Sleep(40 * time.Millisecond)
	before := w.BufferChecks.Load()
	time.Sleep(100 * time.Millisecond)
	if n := w.BufferChecks.Load() - before; n != 0 {
		t.Fatalf("%d listings after tmux announced a paste buffer", n)
	}
}
