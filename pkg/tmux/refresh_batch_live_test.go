package tmux

import (
	"encoding/json"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"tmuxtogo/pkg/tmuxtext"
)

// refreshLayoutLegacy is RefreshLayout as it was before its reads were batched
// (v1.0.17): one tmux command per query and per window. The test below holds the
// batched refresh to exactly its result.
func (c *Controller) refreshLayoutLegacy() error {
	sess := c.session() // where the pane actually is (follows a roaming client)
	// If a split has drifted onto a shared session (synced), decouple it first.
	c.selfHeal(sess)
	sess = c.session()
	// Get session info
	sessionOut, err := c.runTmux("display-message", "-t", exactPaneOf(sess), "-p", sessionIdentFormat)
	if err != nil {
		return err
	}
	sessionID, sessionName, ok := parseSessionIdent(sessionOut)
	if !ok {
		return fmt.Errorf("invalid session output: %s", sessionOut)
	}

	layout := &Layout{
		SessionID:   sessionID,
		SessionName: sessionName,
	}

	// All sessions with grouping info. This drives the sidebar session list, its
	// Active flag, and the pane's LOGICAL session (SessionBase): a split pane's
	// own session is an ephemeral web-* group, but the UI must present the
	// group's base session as "where this pane is".
	var rows []sessionRow
	sessionsOut, err := c.runTmux("list-sessions", "-F", sessionsFormat)
	if err == nil {
		rows = parseSessionRows(sessionsOut)
		layout.SessionBase = logicalBase(rows, sess)
		// Each session's new-window command, from a SECOND list-sessions pass —
		// see sessionCmdsFormat for why it cannot share the first one's line. A
		// failure costs the sidebar's command field its value, never the layout:
		// buildSessions takes a nil map as "no session has one".
		var menus map[string][]NewCmd
		if cmdsOut, cerr := c.runTmux("list-sessions", "-F", sessionCmdsFormat); cerr == nil {
			menus = parseSessionCmds(cmdsOut)
		}
		var empty map[string]bool
		if out, err := c.runTmux("list-panes", "-a", "-F", emptinessFormat); err == nil {
			empty = parseSessionEmptiness(out, rows)
		}
		layout.Sessions = buildSessions(rows, sess, empty, menus)
	}
	if layout.SessionBase == "" {
		layout.SessionBase = sess
	}

	// How many distinct logical sessions each window is linked into (for the
	// sidebar's unlink-vs-kill × affordance). Computed once per refresh.
	var linkCounts map[string]int
	if out, err := c.runTmux("list-windows", "-a", "-F", "#{window_id}|#{session_name}"); err == nil {
		linkCounts = parseWindowLinkCounts(out, rows)
	}

	// Get windows
	windowsOut, err := c.runTmux("list-windows", "-t", exactSession(sess), "-F", windowsFormat)
	if err != nil {
		return err
	}

	for _, win := range parseWindowRows(windowsOut) {
		// Distinct logical sessions holding this window; default to 1 (it's at
		// least in the session we're listing) when the lookup came back empty.
		if sc := linkCounts[win.ID]; sc > 0 {
			win.SessionCount = sc
		} else {
			win.SessionCount = 1
		}

		if win.Active {
			layout.ActiveWinID = win.ID
		}

		// Get panes for this window (window ids are already exact tmux targets).
		panesOut, err := c.runTmux("list-panes", "-t", win.ID, "-F", panesFormat)
		if err != nil {
			continue
		}

		win.Panes = parsePaneRows(panesOut)
		for _, pane := range win.Panes {
			if pane.Active && win.Active {
				layout.ActivePaneID = pane.ID
				layout.ActivePaneInMode = pane.InMode
				layout.ActivePaneMouse = pane.MouseAny
				layout.ActivePaneAltScreen = pane.AltScreen
				layout.ActivePaneRectSelect = pane.RectSelect
			}
		}

		layout.Windows = append(layout.Windows, win)
	}

	// The app in the active pane (key + label only; see app.go).
	c.recogniseActive(layout)
	layout.ServerSequences = ServerSequences.Current()
	layout.SequenceGroups = ServerRules.SequenceGroupsLayer()

	// Global @ttg_working across ALL sessions, keyed by window_id, plus the window
	// DIRECTORY those ids refer to. The per-session Windows list above only covers
	// `sess`, so a window in another session (e.g. an `editors` window while this
	// region views `services`) would carry no status and its recent-tab dot would go
	// blank/stale as the focus roams between sessions. One `list-windows -a` makes
	// every window's light foreground-independent — and, since the fork is already
	// happening, carries the session/index/name that make such a window NAVIGABLE
	// (see Layout.AllWindows).
	if allOut, err := c.runTmux("list-windows", "-a", "-F", allWindowsFormat); err == nil {
		layout.AllWorking, layout.AllWorkingSince, layout.AllActivity, layout.AllWindows = parseAllWindows(allOut, rows)
	}

	// The clipboard ring's shared state (size, write slot, pin order). Read BEFORE
	// the @ttg_state read below, which the state tests pin as the last show-options.
	// A failure leaves Ring nil, and the browser keeps a local ring.
	_ = c.MigrateRing()
	if st, err := c.ReadRing(); err == nil {
		layout.Ring = &st
	}

	// Shared UI visual-state blob (@ttg_state SERVER-global option). Rides this push
	// so every attaching client converges on the same visual state. Unset => "" =>
	// omitted; a non-JSON value is ignored rather than breaking the layout marshal.
	//
	// The scrollback marks (@tmuxtogo-marks, marks.go) are read in the same command
	// list, split off by a marker line no option value can contain (both values are
	// compact one-line JSON, and an unset option prints nothing at all).
	//
	// A connection with a view profile (SetStateProfile) reads its own option
	// first, then the seed profile's, then @ttg_state, and takes the first that is
	// valid JSON; Layout.StateFrom names the option when it is not its own.
	stateOpts := c.stateReadOrder()
	args := []string{}
	for _, o := range stateOpts {
		args = append(args, "show-options", "-gqv", o, ";",
			"display-message", "-p", layoutSplit, ";")
	}
	args = append(args, "show-options", "-gqv", CommonStateOption, ";",
		"display-message", "-p", layoutSplit, ";")
	args = append(args, "show-options", "-sqv", MarksOption)
	if raw, err := c.runTmux(args...); err == nil {
		parts := strings.Split(raw, layoutSplit+"\n")
		for i, o := range stateOpts {
			if i >= len(parts) {
				break
			}
			if s := tmuxtext.JSON(strings.TrimSpace(parts[i])); s != "" && json.Valid([]byte(s)) {
				layout.State = json.RawMessage(s)
				if o != c.stateOption {
					layout.StateFrom = o
				}
				break
			}
		}
		if len(parts) > len(stateOpts) {
			if s := tmuxtext.JSON(strings.TrimSpace(parts[len(stateOpts)])); s != "" && json.Valid([]byte(s)) {
				layout.Common = json.RawMessage(s)
			}
		}
		if len(parts) > len(stateOpts)+1 {
			if s := tmuxtext.JSON(strings.TrimSpace(parts[len(stateOpts)+1])); s != "" && json.Valid([]byte(s)) {
				layout.Marks = json.RawMessage(s)
			}
		}
	}

	// tmux's paste buffers: the shared copy-buffer list. Only names, times and
	// sizes; the browser fetches the text it does not have yet.
	if refs, err := c.ListBuffers(); err == nil {
		layout.Buffers = refs
	}

	// Which tmux SERVER this is, for the client's per-server offline cache key (see
	// Layout.ServerStart). Resolved once — a running server's start time is fixed —
	// and only re-attempted while it is still unknown, so the steady state costs
	// nothing per refresh.
	c.layoutMu.RLock()
	serverID := c.serverID
	c.layoutMu.RUnlock()
	if serverID == "" {
		if raw, err := c.runTmux("display-message", "-p", serverStartFormat); err == nil {
			serverID = serverIdentity(raw)
		}
	}
	layout.ServerStart = serverID
	layout.StateSeq = true

	c.layoutMu.Lock()
	c.serverID = serverID
	c.layoutCache = layout
	c.layoutMu.Unlock()

	return nil
}

// layoutSplit separates the two options read in one command list (RefreshLayout).

// The batched RefreshLayout reads in one tmux command list what the old one read
// in 13+windows commands, and must build the very same layout: against a real
// tmux server with several sessions (a grouped web-* shadow among them), split
// windows, paste buffers, UI-state options, and names built to break a parser —
// '|', '$', ';', quotes, non-ASCII, and the old separator itself.
func TestBatchedRefreshBuildsTheOldLayout(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	sock := filepath.Join(t.TempDir(), "ttg-batch.sock")
	ext := func(args ...string) string {
		t.Helper()
		out, err := runTmuxOn(sock, args...)
		if err != nil {
			t.Fatalf("tmux %q: %v", args, err)
		}
		return out
	}
	ext("new-session", "-d", "-s", "dev", "-x", "160", "-y", "48")
	t.Cleanup(func() { _, _ = runTmuxOn(sock, "kill-server") })
	odd := []string{"build | test", "$HOME and \\$x", "a;b ; c", `say "hi" 'there'`, "ünïcödé ✓", layoutSplit, "tmuxtogo-layout-0123456789abcdef"}
	for i, name := range odd {
		ext("new-window", "-d", "-t", "dev:", "-n", name)
		if i%2 == 0 {
			ext("split-window", "-d", "-t", "dev:"+fmt.Sprint(i+1))
		}
		if i%3 == 0 {
			ext("split-window", "-d", "-h", "-t", "dev:"+fmt.Sprint(i+1))
		}
	}
	ext("set-option", "-w", "-t", "dev:2", "@ttg_working", "busy")
	ext("select-pane", "-t", "dev:1.1", "-T", "title | with $pipes; and ;")
	ext("new-session", "-d", "-s", "odd | session $1", "-n", "x|y")
	ext("new-window", "-d", "-t", "=odd | session $1:")
	ext("new-session", "-d", "-t", "dev", "-s", "web-abc123")
	ext("link-window", "-s", "dev:3", "-t", "=odd | session $1:")
	ext("set-buffer", "-b", "clip one", "hello | world")
	ext("set-buffer", "some $text; here")
	ext("set-option", "-g", "@ttg_state", `{"v":1,"s":"a|b;c"}`)
	ext("set-option", "-g", CommonStateOption, `{"common":true}`)
	ext("set-option", "-s", MarksOption, `[{"m":1}]`)

	for _, profiled := range []bool{false, true} {
		var batched atomic.Int64
		c := newControllerWithRunner("dev", false, "", func(args ...string) (string, error) {
			for _, a := range args {
				if strings.HasPrefix(a, "tmuxtogo-layout-") && a != layoutSplit {
					batched.Add(1)
					break
				}
			}
			return runTmuxOn(sock, args...)
		})
		c.socket = sock
		if profiled {
			c.SetStateProfile("phone", "desktop")
			ext("select-window", "-t", "dev:4")
		}
		if err := c.refreshLayoutLegacy(); err != nil {
			t.Fatal(err)
		}
		old, _ := json.Marshal(c.GetLayout())
		if err := c.RefreshLayout(); err != nil {
			t.Fatal(err)
		}
		got, _ := json.Marshal(c.GetLayout())
		if batched.Load() != 1 {
			t.Fatalf("the refresh ran %d batched command lists, want 1 (it fell back to one command at a time)", batched.Load())
		}
		if string(got) != string(old) {
			t.Errorf("batched layout differs from the old one:\nold %s\nnew %s", old, got)
		}
		var l Layout
		_ = json.Unmarshal(got, &l)
		if len(l.Windows) != len(odd)+1 || len(l.Sessions) < 2 || len(l.Buffers) < 2 || l.State == nil || l.Marks == nil {
			t.Errorf("the fixture did not reach the layout: %d windows, %d sessions, %d buffers, state %s, marks %s",
				len(l.Windows), len(l.Sessions), len(l.Buffers), l.State, l.Marks)
		}
	}
}

// A refresh whose command list fails (here: the session is gone) asks again one
// command at a time and reports the failure as the old refresh did.
func TestBatchedRefreshFailureFallsBackPerCommand(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	sock := filepath.Join(t.TempDir(), "ttg-batch-fail.sock")
	if _, err := runTmuxOn(sock, "new-session", "-d", "-s", "keep"); err != nil {
		t.Skipf("no tmux server: %v", err)
	}
	t.Cleanup(func() { _, _ = runTmuxOn(sock, "kill-server") })
	var calls atomic.Int64
	c := newControllerWithRunner("gone", false, "", func(args ...string) (string, error) {
		calls.Add(1)
		return runTmuxOn(sock, args...)
	})
	c.socket = sock
	errNew := c.RefreshLayout()
	errOld := c.refreshLayoutLegacy()
	if errNew == nil || errOld == nil || errNew.Error() != errOld.Error() {
		t.Errorf("new refresh error %v, old %v: want the same failure", errNew, errOld)
	}
	if c.GetLayout() != nil {
		t.Errorf("a failed refresh cached a layout")
	}
}
