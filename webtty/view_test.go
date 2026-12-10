package webtty

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"tmuxtogo/pkg/tmux"
)

// viewCtrl is a failCtrl (every write fails and is counted) that also offers
// the view, recording each pan/follow it is asked for.
type viewCtrlFake struct {
	*failCtrl
	mu      sync.Mutex
	view    tmux.ClientView
	pans    []string
	refused error
}

func (v *viewCtrlFake) ClientView() (tmux.ClientView, bool) {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.view, true
}
func (v *viewCtrlFake) RefreshView() error { return nil }
func (v *viewCtrlFake) PanClient(dx, dy int) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.pans = append(v.pans, fmt.Sprintf("pan %d %d", dx, dy))
	v.view.OffX += dx
	return v.refused
}
func (v *viewCtrlFake) FollowCursor() error {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.pans = append(v.pans, "follow")
	return v.refused
}
func (v *viewCtrlFake) got() []string {
	v.mu.Lock()
	defer v.mu.Unlock()
	return append([]string(nil), v.pans...)
}

func newViewWebTTY(t *testing.T) (*WebTTY, *recordMaster, *viewCtrlFake) {
	t.Helper()
	m := &recordMaster{}
	wt, err := New(m, nil)
	if err != nil {
		t.Fatal(err)
	}
	vc := &viewCtrlFake{failCtrl: &failCtrl{layout: &tmux.Layout{}},
		view: tmux.ClientView{ClientW: 60, ClientH: 20, Status: 1, WindowW: 180, WindowH: 49, WindowID: "@0"}}
	wt.SetTmuxController(vc)
	return wt, m, vc
}

func viewFrames(m *recordMaster) []tmux.ClientView {
	var out []tmux.ClientView
	for _, f := range m.sent() {
		if f[0] != TmuxViewInfo {
			continue
		}
		var v tmux.ClientView
		if err := json.Unmarshal(f[1:], &v); err == nil {
			out = append(out, v)
		}
	}
	return out
}

func TestPanPayloadSanitisation(t *testing.T) {
	cases := []struct {
		payload string
		want    []string // calls reaching the controller
	}{
		{`{"dx":3,"dy":-2}`, []string{"pan 3 -2"}},
		{`{"follow":true}`, []string{"follow"}},
		{``, nil},             // a bare view request
		{`{}`, nil},           // likewise
		{`{"dx":1.5}`, nil},   // not an integer: dropped
		{`{"dx":"3"}`, nil},   // a string: dropped
		{`{"dx":"3; kill-server"}`, nil},
		{`{"dx":1e40}`, nil},  // out of int range: dropped
		{`not json`, nil},
		{`{"dx":5,"cmd":"kill-server"}`, []string{"pan 5 0"}}, // unknown fields carry nothing
	}
	for _, c := range cases {
		wt, _, vc := newViewWebTTY(t)
		wt.permitWrite = true
		frame := append([]byte{TmuxPan}, c.payload...)
		if err := wt.handleMasterReadEvent(frame); err != nil {
			t.Fatalf("%q returned %v", c.payload, err)
		}
		if got := vc.got(); strings.Join(got, ",") != strings.Join(c.want, ",") {
			t.Errorf("%q reached the controller as %q, want %q", c.payload, got, c.want)
		}
		if vc.calls != 0 {
			t.Errorf("%q ran a mutating command: %v", c.payload, vc.seen)
		}
	}
}

// Panning is view-only: a read-only server pans; fitting the window is a write.
func TestPanAllowedReadOnlyFitIsNot(t *testing.T) {
	wt, m, vc := newViewWebTTY(t)
	if err := wt.handleMasterReadEvent([]byte(string(rune(TmuxPan)) + `{"dx":4}`)); err != nil {
		t.Fatal(err)
	}
	if got := vc.got(); len(got) != 1 || got[0] != "pan 4 0" {
		t.Fatalf("read-only pan: %q", got)
	}
	vs := viewFrames(m)
	if len(vs) == 0 || vs[len(vs)-1].OffX != 4 {
		t.Fatalf("pan not answered with the view: %+v", vs)
	}
	if !wt.panned.Load() {
		t.Error("a pan must arm the follow-on-input rule")
	}
	// Fit on a read-only server: refused at the gate, nothing reaches tmux.
	wt.panned.Store(true)
	if err := wt.handleMasterReadEvent([]byte{TmuxFitWindow}); err != nil {
		t.Fatal(err)
	}
	if got := vc.got(); len(got) != 1 {
		t.Errorf("read-only fit reached the controller: %q", got)
	}
}

func TestFitWindowEndsThePan(t *testing.T) {
	wt, _, vc := newViewWebTTY(t)
	wt.permitWrite = true
	wt.panned.Store(true)
	if err := wt.handleMasterReadEvent([]byte{TmuxFitWindow}); err != nil {
		t.Fatal(err)
	}
	if got := vc.got(); len(got) != 1 || got[0] != "follow" {
		t.Errorf("fit after a pan: %q, want a follow", got)
	}
	if wt.panned.Load() {
		t.Error("fit must clear the pan")
	}
}

// The first keystroke after a pan puts the view back on the cursor, once.
func TestInputEndsThePan(t *testing.T) {
	wt, _, vc := newViewWebTTY(t)
	wt.panned.Store(true)
	wt.unpanOnInput()
	wt.unpanOnInput()
	deadline := time.Now().Add(2 * time.Second)
	for len(vc.got()) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond)
	if got := vc.got(); len(got) != 1 || got[0] != "follow" {
		t.Errorf("input after a pan: %q, want exactly one follow", got)
	}
	// Not panned: typing runs nothing.
	wt.unpanOnInput()
	time.Sleep(50 * time.Millisecond)
	if got := vc.got(); len(got) != 1 {
		t.Errorf("input without a pan ran %q", got)
	}
}

// A refusal (our client's tty is ambiguous) is explained, and keeps the pane.
func TestPanRefusalIsExplained(t *testing.T) {
	wt, m, vc := newViewWebTTY(t)
	vc.refused = fmt.Errorf("%w: client tty /dev/pts/7 matches 2 clients, not panning", tmux.ErrRefused)
	if err := wt.handleMasterReadEvent([]byte(string(rune(TmuxPan)) + `{"dx":1}`)); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, f := range m.sent() {
		if f[0] == TmuxError && strings.Contains(string(f[1:]), "matches 2 clients") {
			found = true
		}
	}
	if !found {
		t.Error("a refused pan must tell the browser why")
	}
}

// The poll sends the view only when it changed.
func TestViewChangesDeduplicated(t *testing.T) {
	wt, m, vc := newViewWebTTY(t)
	for i := 0; i < 3; i++ {
		if err := wt.SendTmuxViewChanges(false); err != nil {
			t.Fatal(err)
		}
	}
	if n := len(viewFrames(m)); n != 1 {
		t.Fatalf("unchanged view sent %d times", n)
	}
	vc.mu.Lock()
	vc.view.OffX = 7
	vc.mu.Unlock()
	_ = wt.SendTmuxViewChanges(false)
	if vs := viewFrames(m); len(vs) != 2 || vs[1].OffX != 7 {
		t.Fatalf("changed view not sent: %+v", vs)
	}
}

// A controller without the view (every older fake) is left alone.
func TestPanWithoutViewControllerIsIgnored(t *testing.T) {
	wt, m, _ := newFailingWebTTY(t, &tmux.Layout{})
	if err := wt.handleMasterReadEvent([]byte(string(rune(TmuxPan)) + `{"dx":1}`)); err != nil {
		t.Fatal(err)
	}
	if n := len(viewFrames(m)); n != 0 {
		t.Errorf("sent %d view frames without a view", n)
	}
}

// The view tells the page whether it is held by a pan (the page's "Live ↓"):
// set by a pan, cleared by a follow, by input, by the window no longer being
// bigger, and by another window on screen (tmux drops the pan there itself).
func TestViewSaysWhenPanned(t *testing.T) {
	last := func(m *recordMaster) tmux.ClientView {
		t.Helper()
		vs := viewFrames(m)
		if len(vs) == 0 {
			t.Fatal("no view frame")
		}
		return vs[len(vs)-1]
	}
	send := func(wt *WebTTY, payload string) {
		t.Helper()
		if err := wt.handleMasterReadEvent([]byte(string(rune(TmuxPan)) + payload)); err != nil {
			t.Fatal(err)
		}
	}
	wt, m, vc := newViewWebTTY(t)
	send(wt, ``)
	if last(m).Panned {
		t.Error("a fresh view must not say panned")
	}
	send(wt, `{"dy":-3}`)
	if !last(m).Panned {
		t.Error("after a pan the view must say panned")
	}
	send(wt, `{"follow":true}`)
	if last(m).Panned {
		t.Error("a follow must clear panned")
	}
	// Another window on screen: tmux follows there, so the flag goes too.
	send(wt, `{"dy":-1}`)
	vc.mu.Lock()
	vc.view.WindowID = "@7"
	vc.mu.Unlock()
	if err := wt.SendTmuxViewChanges(true); err != nil {
		t.Fatal(err)
	}
	if last(m).Panned || wt.panned.Load() {
		t.Error("a different window must clear panned")
	}
	// Window fits the client: nothing to be panned in.
	send(wt, `{"dy":-1}`)
	vc.mu.Lock()
	vc.view.WindowW, vc.view.WindowH = 60, 19
	vc.mu.Unlock()
	if err := wt.SendTmuxViewChanges(true); err != nil {
		t.Fatal(err)
	}
	if last(m).Panned {
		t.Error("a window that fits must not say panned")
	}
	// Omitted from the JSON when false (old pages see the frame they always did).
	data, _ := json.Marshal(tmux.ClientView{ClientW: 1})
	if strings.Contains(string(data), "pan") {
		t.Errorf("panned=false must be omitted: %s", data)
	}
}
