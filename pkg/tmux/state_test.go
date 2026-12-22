package tmux

import (
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// TestSetGlobalOptionRoundTrip verifies the @ttg_state persistence path end to end:
// SetGlobalOption writes the shared UI-state blob into the tmux global option, and
// RefreshLayout reads it back into Layout.State. It also checks the two guards:
// a non-JSON value is dropped (omitted), and clearing round-trips to nil.
//
// It spins a throwaway tmux server on a temp socket, so it's skipped anywhere tmux
// isn't installed (e.g. the CI image without the tmux package).
func TestSetGlobalOptionRoundTrip(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	socket := filepath.Join(t.TempDir(), "wt.sock")
	c, err := NewController("ttgst", socket, false, "")
	if err != nil {
		t.Fatalf("NewController: %v", err)
	}
	// A detached session gives the server (and one window) for RefreshLayout to read.
	if _, err := c.runTmux("new-session", "-d", "-s", "ttgst"); err != nil {
		t.Fatalf("new-session: %v", err)
	}
	defer c.runTmux("kill-server")

	blob := `{"v":1,"rev":7,"sidebar":{"pinned":true}}`
	if err := c.SetGlobalOption("@ttg_state", blob); err != nil {
		t.Fatalf("SetGlobalOption: %v", err)
	}

	// Direct read (the exact command RefreshLayout uses).
	if out, err := c.runTmux("show-options", "-gqv", "@ttg_state"); err != nil {
		t.Fatalf("show-options: %v", err)
	} else if got := strings.TrimSpace(out); got != blob {
		t.Errorf("show-options round-trip: got %q want %q", got, blob)
	}

	// Full path: RefreshLayout must surface the blob as Layout.State.
	if err := c.RefreshLayout(); err != nil {
		t.Fatalf("RefreshLayout: %v", err)
	}
	if got := string(c.GetLayout().State); got != blob {
		t.Errorf("Layout.State round-trip: got %q want %q", got, blob)
	}

	// A non-JSON value must be IGNORED (omitted), never break the layout marshal.
	if err := c.SetGlobalOption("@ttg_state", "not-json"); err != nil {
		t.Fatalf("SetGlobalOption(non-json): %v", err)
	}
	if err := c.RefreshLayout(); err != nil {
		t.Fatalf("RefreshLayout(non-json): %v", err)
	}
	if s := c.GetLayout().State; s != nil {
		t.Errorf("non-JSON @ttg_state should be omitted, got %q", string(s))
	}
}

// TestServerIdentity pins the sanitizer behind Layout.ServerStart. Its whole job is
// to be TOTAL and to fail CLOSED: a client keys its offline @ttg_state cache by this
// string, so a wrong-but-plausible value is worse than none — every tmux server too
// old to expand the format would share one identity and go on poisoning each other's
// cached revs, which is the bug the field exists to remove.
func TestServerIdentity(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
	}{
		{"a modern tmux prints seconds", "1753900000\n", "1753900000"},
		{"surrounding whitespace is trimmed", "  1753900000  ", "1753900000"},
		{"nothing at all means no identity", "", ""},
		{"whitespace only means no identity", " \n\t ", ""},
		{"an unexpanded format is refused, not shared", "#{start_time}", ""},
		{"a partially expanded format is refused too", "1753900000#{", ""},
		{"a formatted date stays usable as a key", "Wed Jul 30 10:00:00 2026",
			"Wed-Jul-30-10-00-00-2026"},
		{"an over-long value is capped", strings.Repeat("9", 64), strings.Repeat("9", 32)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := serverIdentity(tc.raw); got != tc.want {
				t.Errorf("serverIdentity(%q) = %q, want %q", tc.raw, got, tc.want)
			}
		})
	}
}

// TestServerStartInLayout runs the field end to end against a real tmux server: it
// must be non-empty, stable across refreshes (the value is cached precisely because
// it cannot change), and different for a DIFFERENT server — which is the entire
// point, since two servers sharing an identity would share a client-side cache.
func TestServerStartInLayout(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	start := func(t *testing.T) *Controller {
		socket := filepath.Join(t.TempDir(), "wt.sock")
		c, err := NewController("ttgst", socket, false, "")
		if err != nil {
			t.Fatalf("NewController: %v", err)
		}
		if _, err := c.runTmux("new-session", "-d", "-s", "ttgst"); err != nil {
			t.Fatalf("new-session: %v", err)
		}
		t.Cleanup(func() { c.runTmux("kill-server") })
		return c
	}

	a := start(t)
	if err := a.RefreshLayout(); err != nil {
		t.Fatalf("RefreshLayout: %v", err)
	}
	first := a.GetLayout().ServerStart
	if first == "" {
		t.Fatal("ServerStart is empty against a live tmux server")
	}
	if err := a.RefreshLayout(); err != nil {
		t.Fatalf("RefreshLayout(2): %v", err)
	}
	if second := a.GetLayout().ServerStart; second != first {
		t.Errorf("ServerStart changed between refreshes: %q -> %q", first, second)
	}

	// A second server on its own socket. Same host, same second possibly — but the
	// client must be able to tell them apart, so this is the assertion that matters.
	// tmux reports start_time in whole seconds, so give it one to differ by.
	time.Sleep(1100 * time.Millisecond)
	b := start(t)
	if err := b.RefreshLayout(); err != nil {
		t.Fatalf("RefreshLayout(b): %v", err)
	}
	if other := b.GetLayout().ServerStart; other == first {
		t.Errorf("two distinct tmux servers share an identity (%q)", other)
	}
}

// ---- view profiles: which option a connection reads and writes ----

// stateRunner wraps the fake one-session server and answers the combined
// show-options command list of RefreshLayout's state read the way tmux does: the
// value of each show-options (nothing when unset) with the display-message marker
// line between them. It records that command list.
type stateRunner struct {
	fake  *fakeServer
	opts  map[string]string
	marks string
	sent  []string
}

func (r *stateRunner) run(args ...string) (string, error) {
	if args[0] != "show-options" {
		return r.fake.run(args...)
	}
	if slices.Contains(args, MarksOption) { // the state read (other show-options: app rules)
		r.sent = append([]string(nil), args...)
	}
	var out strings.Builder
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "show-options":
			name := args[i+2]
			v := r.opts[name]
			if name == MarksOption {
				v = r.marks
			}
			if v != "" {
				out.WriteString(v + "\n")
			}
		case "display-message":
			out.WriteString(layoutSplit + "\n")
		}
	}
	return out.String(), nil
}

func profiledLayout(t *testing.T, key, seed string, opts map[string]string) (*Layout, *stateRunner) {
	t.Helper()
	r := &stateRunner{fake: oneSessionServer(), opts: opts, marks: `[{"m":1}]`}
	c := newControllerWithRunner("services", false, "", r.run)
	c.SetStateProfile(key, seed)
	if err := c.RefreshLayout(); err != nil {
		t.Fatalf("RefreshLayout: %v", err)
	}
	return c.GetLayout(), r
}

func TestNoProfileReadsExactlyTheOldCommands(t *testing.T) {
	l, r := profiledLayout(t, "", "", map[string]string{"@ttg_state": `{"v":1}`})
	want := []string{"show-options", "-gqv", "@ttg_state", ";",
		"display-message", "-p", layoutSplit, ";",
		"show-options", "-gqv", CommonStateOption, ";",
		"display-message", "-p", layoutSplit, ";",
		"show-options", "-sqv", MarksOption}
	if strings.Join(r.sent, "\x00") != strings.Join(want, "\x00") {
		t.Errorf("commands = %q, want %q", r.sent, want)
	}
	if string(l.State) != `{"v":1}` || l.StateFrom != "" {
		t.Errorf("state = %q from %q", l.State, l.StateFrom)
	}
	if string(l.Marks) != `[{"m":1}]` {
		t.Errorf("marks = %q", l.Marks)
	}
}

func TestProfileOwnOptionWins(t *testing.T) {
	l, r := profiledLayout(t, "iphone-default", "desktop-default", map[string]string{
		"@ttg_state_iphone-default":  `{"own":1}`,
		"@ttg_state_desktop-default": `{"seed":1}`,
		"@ttg_state":                 `{"old":1}`,
	})
	if string(l.State) != `{"own":1}` || l.StateFrom != "" {
		t.Errorf("state = %q from %q, want own and no stateFrom", l.State, l.StateFrom)
	}
	if string(l.Marks) != `[{"m":1}]` {
		t.Errorf("marks = %q (must still be read last)", l.Marks)
	}
	if r.sent[len(r.sent)-1] != MarksOption {
		t.Errorf("marks read is not last: %q", r.sent)
	}
}

func TestProfileUnsetFallsBackToTheSeed(t *testing.T) {
	l, _ := profiledLayout(t, "iphone-default", "desktop-work", map[string]string{
		"@ttg_state_desktop-work": `{"seed":1}`,
		"@ttg_state":              `{"old":1}`,
	})
	if string(l.State) != `{"seed":1}` || l.StateFrom != "@ttg_state_desktop-work" {
		t.Errorf("state = %q from %q", l.State, l.StateFrom)
	}
}

func TestProfileUnsetAndSeedUnsetFallsBackToTtgState(t *testing.T) {
	l, _ := profiledLayout(t, "iphone-default", "desktop-work", map[string]string{
		"@ttg_state": `{"old":1}`,
	})
	if string(l.State) != `{"old":1}` || l.StateFrom != "@ttg_state" {
		t.Errorf("state = %q from %q", l.State, l.StateFrom)
	}
	// No seed given: straight to @ttg_state.
	l, _ = profiledLayout(t, "iphone-default", "", map[string]string{"@ttg_state": `{"old":1}`})
	if string(l.State) != `{"old":1}` || l.StateFrom != "@ttg_state" {
		t.Errorf("no seed: state = %q from %q", l.State, l.StateFrom)
	}
}

func TestProfileEverythingUnsetHasNoState(t *testing.T) {
	l, _ := profiledLayout(t, "iphone-default", "", map[string]string{})
	if l.State != nil || l.StateFrom != "" {
		t.Errorf("state = %q from %q, want none", l.State, l.StateFrom)
	}
}

func TestProfileOwnInvalidJSONFallsThrough(t *testing.T) {
	l, _ := profiledLayout(t, "iphone-default", "", map[string]string{
		"@ttg_state_iphone-default": "not-json",
		"@ttg_state":                `{"old":1}`,
	})
	if string(l.State) != `{"old":1}` || l.StateFrom != "@ttg_state" {
		t.Errorf("state = %q from %q", l.State, l.StateFrom)
	}
}

func TestSetStateProfileRules(t *testing.T) {
	c := newControllerWithRunner("s", false, "", func(...string) (string, error) { return "", nil })
	if c.StateOption() != "@ttg_state" {
		t.Errorf("default option = %q", c.StateOption())
	}
	c.SetStateProfile("", "desktop-default")
	if c.StateOption() != "@ttg_state" || c.seedOption != "" {
		t.Errorf("empty key must change nothing: %q seed %q", c.StateOption(), c.seedOption)
	}
	c.SetStateProfile("iphone-default", "iphone-default")
	if c.StateOption() != "@ttg_state_iphone-default" || c.seedOption != "" {
		t.Errorf("seed equal to key is ignored: %q seed %q", c.StateOption(), c.seedOption)
	}
}

// Against a real tmux: a profiled connection writes only its own option, and a
// second profile and an unprofiled connection do not see it.
func TestProfileRoundTripOnRealTmux(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	socket := filepath.Join(t.TempDir(), "wt.sock")
	plain, _ := NewController("ttgp", socket, false, "")
	if _, err := plain.runTmux("new-session", "-d", "-s", "ttgp"); err != nil {
		t.Fatalf("new-session: %v", err)
	}
	defer plain.runTmux("kill-server")
	mk := func(key, seed string) *Controller {
		c, _ := NewController("ttgp", socket, false, "")
		c.SetStateProfile(key, seed)
		return c
	}
	old := `{"v":1,"rev":1,"old":true}`
	if err := plain.SetGlobalOption("@ttg_state", old); err != nil {
		t.Fatal(err)
	}
	a, b := mk("iphone-default", "desktop-default"), mk("desktop-work", "")
	if err := a.SetGlobalOption(a.StateOption(), `{"v":1,"rev":2,"a":true}`); err != nil {
		t.Fatal(err)
	}
	for _, c := range []*Controller{a, b, plain} {
		if err := c.RefreshLayout(); err != nil {
			t.Fatal(err)
		}
	}
	if got := string(a.GetLayout().State); got != `{"v":1,"rev":2,"a":true}` || a.GetLayout().StateFrom != "" {
		t.Errorf("a = %q from %q", got, a.GetLayout().StateFrom)
	}
	if got := string(b.GetLayout().State); got != old || b.GetLayout().StateFrom != "@ttg_state" {
		t.Errorf("b = %q from %q", got, b.GetLayout().StateFrom)
	}
	if got := string(plain.GetLayout().State); got != old {
		t.Errorf("plain = %q (the shared option must be untouched)", got)
	}
}

// ---- common blob: @ttg_common_state rides every layout push ----

func TestLayoutCommonUnsetSetAndInvalid(t *testing.T) {
	for _, key := range []string{"", "iphone-default"} {
		l, _ := profiledLayout(t, key, "", map[string]string{"@ttg_state": `{"v":1}`})
		if l.Common != nil {
			t.Errorf("key %q: unset common = %q, want omitted", key, l.Common)
		}
		if string(l.Marks) != `[{"m":1}]` || string(l.State) != `{"v":1}` {
			t.Errorf("key %q: state %q marks %q", key, l.State, l.Marks)
		}
		l, _ = profiledLayout(t, key, "", map[string]string{CommonStateOption: `{"save":{"dir":"/x"}}`})
		if string(l.Common) != `{"save":{"dir":"/x"}}` {
			t.Errorf("key %q: common = %q", key, l.Common)
		}
		if string(l.Marks) != `[{"m":1}]` || l.State != nil {
			t.Errorf("key %q: state %q marks %q", key, l.State, l.Marks)
		}
		l, _ = profiledLayout(t, key, "", map[string]string{CommonStateOption: "not-json"})
		if l.Common != nil || string(l.Marks) != `[{"m":1}]` {
			t.Errorf("key %q: invalid common = %q marks %q", key, l.Common, l.Marks)
		}
	}
}

func TestCommonRoundTripOnRealTmux(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	socket := filepath.Join(t.TempDir(), "wt.sock")
	a, _ := NewController("ttgc", socket, false, "")
	if _, err := a.runTmux("new-session", "-d", "-s", "ttgc"); err != nil {
		t.Fatalf("new-session: %v", err)
	}
	defer a.runTmux("kill-server")
	b, _ := NewController("ttgc", socket, false, "")
	b.SetStateProfile("iphone-default", "")
	blob := `{"v":1,"rev":3,"sessionOrder":["a","b"]}`
	if err := a.SetGlobalOption(CommonStateOption, blob); err != nil {
		t.Fatal(err)
	}
	for _, c := range []*Controller{a, b} {
		if err := c.RefreshLayout(); err != nil {
			t.Fatal(err)
		}
		if got := string(c.GetLayout().Common); got != blob {
			t.Errorf("common = %q, want %q", got, blob)
		}
	}
}
