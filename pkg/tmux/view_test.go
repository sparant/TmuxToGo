package tmux

import (
	"errors"
	"reflect"
	"strings"
	"sync"
	"testing"
)

// A host console (pid 901) and our pane's client (pid 4242), as
// `list-clients -F clientViewFormat` prints them; the window is 180×49 and our
// client 60×20 with a one-line status, panned to (10,29).
const viewFixture = `901|/dev/pts/1|180|50|180|49|||on|@0|services
4242|/dev/pts/7|60|20|180|49|10|29|on|@0|odd|name
`

func TestParseClientViewRows(t *testing.T) {
	rows := parseClientViewRows(viewFixture)
	if len(rows) != 2 {
		t.Fatalf("want 2 rows, got %d", len(rows))
	}
	want := ClientView{ClientW: 60, ClientH: 20, Status: 1, WindowW: 180, WindowH: 49, OffX: 10, OffY: 29, WindowID: "@0"}
	if rows[1].view != want || rows[1].session != "odd|name" || rows[1].pid != 4242 || rows[1].tty != "/dev/pts/7" {
		t.Fatalf("bad row: %+v", rows[1])
	}
	if !rows[1].view.Larger() {
		t.Error("180×49 window on a 60×(20-1) client must be Larger")
	}
	// Empty offsets (the window fits that client) read as 0.
	if rows[0].view.OffX != 0 || rows[0].view.OffY != 0 || rows[0].view.Larger() {
		t.Errorf("fitting client: %+v larger=%v", rows[0].view, rows[0].view.Larger())
	}
	// Short lines are dropped, not misread.
	if got := parseClientViewRows("1|/dev/pts/2|80\n"); len(got) != 0 {
		t.Errorf("short row parsed: %+v", got)
	}
}

func TestStatusLines(t *testing.T) {
	for in, want := range map[string]int{"off": 0, "": 0, "on": 1, "2": 2, "5": 5, "9": 1, "junk": 1} {
		if got := statusLines(in); got != want {
			t.Errorf("statusLines(%q) = %d, want %d", in, got, want)
		}
	}
}

func TestLargerByHeightOnly(t *testing.T) {
	// 80 wide on 80, but 30 rows of window on 24-1 rows of client.
	v := ClientView{ClientW: 80, ClientH: 24, Status: 1, WindowW: 80, WindowH: 30}
	if !v.Larger() {
		t.Error("taller window must be Larger")
	}
	v.WindowH = 23
	if v.Larger() {
		t.Error("23 rows fit in 24 minus a status line")
	}
}

func TestPanArgs(t *testing.T) {
	cases := []struct {
		dx, dy int
		want   []string
	}{
		{0, 0, nil},
		{5, 0, []string{"refresh-client", "-t", "/dev/pts/7", "-R", "5"}},
		{-3, 0, []string{"refresh-client", "-t", "/dev/pts/7", "-L", "3"}},
		{0, 2, []string{"refresh-client", "-t", "/dev/pts/7", "-D", "2"}},
		{0, -4, []string{"refresh-client", "-t", "/dev/pts/7", "-U", "4"}},
		{7, -1, []string{"refresh-client", "-t", "/dev/pts/7", "-R", "7", ";", "refresh-client", "-t", "/dev/pts/7", "-U", "1"}},
		// Clamped to MaxPanStep per axis.
		{1 << 30, -(1 << 30), []string{"refresh-client", "-t", "/dev/pts/7", "-R", "1000", ";", "refresh-client", "-t", "/dev/pts/7", "-U", "1000"}},
	}
	for _, c := range cases {
		if got := panArgs("/dev/pts/7", c.dx, c.dy); !reflect.DeepEqual(got, c.want) {
			t.Errorf("panArgs(%d,%d) = %q, want %q", c.dx, c.dy, got, c.want)
		}
	}
}

// recRunner records every tmux argv and answers list-clients from a fixture.
type recRunner struct {
	mu      sync.Mutex
	argv    [][]string
	clients string // clientsFormat rows
	views   string // clientViewFormat rows
}

func (r *recRunner) run(args ...string) (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.argv = append(r.argv, append([]string(nil), args...))
	if len(args) >= 3 && args[0] == "list-clients" {
		if args[2] == clientViewFormat {
			return r.views, nil
		}
		return r.clients, nil
	}
	return "", nil
}

func (r *recRunner) commands() [][]string {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out [][]string
	for _, a := range r.argv {
		if a[0] != "list-clients" {
			out = append(out, a)
		}
	}
	return out
}

func TestPanClientTargetsOnlyOurClient(t *testing.T) {
	r := &recRunner{
		clients: "901|/dev/pts/1|services\n4242|/dev/pts/7|services\n",
		views:   viewFixture,
	}
	c := newControllerWithRunner("services", false, "", r.run)
	c.SetClient("/dev/pts/7", 4242)
	if err := c.PanClient(-2, 3); err != nil {
		t.Fatal(err)
	}
	cmds := r.commands()
	want := [][]string{{"refresh-client", "-t", "/dev/pts/7", "-L", "2", ";", "refresh-client", "-t", "/dev/pts/7", "-D", "3"}}
	if !reflect.DeepEqual(cmds, want) {
		t.Fatalf("argv = %q, want %q", cmds, want)
	}
	// Every refresh-client in the argv names our tty and nothing else.
	for _, a := range cmds {
		for i, s := range a {
			if s == "-t" && a[i+1] != "/dev/pts/7" {
				t.Errorf("command aimed at %q: %q", a[i+1], a)
			}
		}
	}
	v, ok := c.ClientView()
	if !ok || v.OffX != 10 || v.WindowW != 180 {
		t.Errorf("view not re-read after the pan: %+v ok=%v", v, ok)
	}

	r.argv = nil
	if err := c.FollowCursor(); err != nil {
		t.Fatal(err)
	}
	if got := r.commands(); !reflect.DeepEqual(got, [][]string{{"refresh-client", "-t", "/dev/pts/7", "-c"}}) {
		t.Errorf("follow argv = %q", got)
	}
}

func TestPanClientRefusesUnknownOrAmbiguousClient(t *testing.T) {
	// Unknown tty: nothing runs.
	r := &recRunner{clients: "901|/dev/pts/1|services\n", views: viewFixture}
	c := newControllerWithRunner("services", false, "", r.run)
	if err := c.PanClient(1, 0); !errors.Is(err, ErrRefused) {
		t.Errorf("unknown client: err = %v, want ErrRefused", err)
	}
	if err := c.FollowCursor(); !errors.Is(err, ErrRefused) {
		t.Errorf("unknown client follow: err = %v, want ErrRefused", err)
	}
	// Our tty string shared with a host console: refuse.
	r = &recRunner{clients: "901|/dev/pts/7|services\n4242|/dev/pts/7|services\n", views: viewFixture}
	c = newControllerWithRunner("services", false, "", r.run)
	c.SetClient("/dev/pts/7", 4242)
	err := c.PanClient(1, 0)
	if !errors.Is(err, ErrRefused) || !strings.Contains(err.Error(), "2 clients") {
		t.Errorf("ambiguous tty: err = %v, want a refusal", err)
	}
	if n := len(r.commands()); n != 0 {
		t.Errorf("a refused pan ran %d tmux commands", n)
	}
}

// session() reads the view from the list it already runs: no extra fork.
func TestRefreshKeepsViewFromSessionList(t *testing.T) {
	r := &recRunner{views: viewFixture}
	c := newControllerWithRunner("services", false, "", r.run)
	c.SetClient("/dev/pts/7", 4242)
	if s := c.session(); s != "odd|name" {
		t.Fatalf("session = %q", s)
	}
	if v, ok := c.ClientView(); !ok || v.ClientW != 60 || v.OffY != 29 {
		t.Errorf("view = %+v ok=%v", v, ok)
	}
}
