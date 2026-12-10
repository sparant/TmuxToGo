package webtty

import (
	"encoding/json"
	"testing"

	"tmuxtogo/pkg/tmux"
)

// The write-authority matrix, and the two properties it has to keep:
//
//  1. EXHAUSTIVENESS. Every message type the protocol accepts is classified.
//     A new one added to isTmuxMessage without a decision about its authority
//     fails here rather than defaulting into whichever behavior the compiler
//     happened to give it.
//  2. ENFORCEMENT AT THE GATE. The classification is applied in
//     handleMasterReadEvent, before dispatch — not inside individual handlers —
//     so a handler cannot be reached at all without the authority for it.

// TestEveryMessageTypeIsClassified sweeps the WHOLE byte space and demands a
// verdict for every value the protocol accepts. isTmuxMessage is the registry of
// tmux message types (handleTmuxMessage is dispatched through it), so anything it
// admits must also have an authority; the base protocol's four input types are
// listed explicitly.
func TestEveryMessageTypeIsClassified(t *testing.T) {
	base := []byte{Input, Ping, ResizeTerminal, SetEncoding}
	for _, b := range base {
		if authorityOf(b) == authUnclassified {
			t.Errorf("base message %q has no authority classification", b)
		}
	}
	for i := 0; i < 256; i++ {
		b := byte(i)
		if !isTmuxMessage(b) {
			continue
		}
		if authorityOf(b) == authUnclassified {
			t.Errorf("tmux message %q is accepted by isTmuxMessage but has no authority "+
				"classification — add it to authorityOf (view-only or requires -w)", b)
		}
	}
}

// The matrix itself, stated once, in the vocabulary of the design decision:
// read-only means WATCH.
func TestReadOnlyAllowsExactlyTheViewingMessages(t *testing.T) {
	view := []struct {
		name string
		msg  byte
	}{
		{"ping", Ping},
		{"resize", ResizeTerminal},
		{"set encoding", SetEncoding},
		{"capture request", TmuxCaptureRequest},
		{"save-info probe", TmuxSaveInfoRequest},
		// The whole-buffer read behind "Download to browser" — the one save a
		// read-only server can still offer, since it writes nothing anywhere.
		{"scrollback request", TmuxScrollbackRequest},
		{"find-bar buffer read", TmuxFindRequest},
		{"scrollback reader read", TmuxReaderRequest},
		// How big the buffer is / how full — a `list-panes -F` + `show-options -v`
		// read. The action that CHANGES it is in the write list below.
		{"scrollback size probe", TmuxHistoryInfoRequest},
		{"refresh (repaint our own pane)", TmuxRefresh},
		// "Is the tmux status line drawn?" — a `show-options -g -v` read. The
		// toggle that answers by CHANGING it is in the write list below.
		{"tmux settings probe", TmuxSettingsRequest},
		// Pans THIS connection's own client's crop of a bigger window
		// (`refresh-client -t <our tty>`); nobody else's screen moves.
		{"pan our own client", TmuxPan},
		// The app layer of recognition rules lives in this connection's memory.
		{"set this connection's app rules", TmuxSetAppLayerRules},
		// Reads tmux paste buffers' text for the clipboard panel, as the
		// scrollback read above reads pane text.
		{"read shared clips", TmuxBufferRequest},
	}
	for _, tc := range view {
		if requiresWrite(tc.msg) {
			t.Errorf("%s (%q) must work on a read-only server", tc.name, tc.msg)
		}
	}

	write := []struct {
		name string
		msg  byte
	}{
		{"input", Input},
		{"select pane", TmuxSelectPane},
		// Not a nicety: a select-window moves the window every OTHER client
		// attached to that session is looking at.
		{"select window", TmuxSelectWindow},
		{"split pane", TmuxSplitPane},
		{"copy mode", TmuxCopyMode},
		{"scroll up", TmuxScrollUp},
		{"scroll down", TmuxScrollDown},
		{"copy tap", TmuxCopyTap},
		// Scrolls a shared pane's copy mode, exactly as the wheel does.
		{"reveal a find match", TmuxFindReveal},
		{"new window", TmuxNewWindow},
		{"switch session", TmuxSwitchSession},
		{"rename window", TmuxRenameWindow},
		{"move window", TmuxMoveWindow},
		{"new session", TmuxNewSession},
		{"rename session", TmuxRenameSession},
		{"kill window", TmuxKillWindow},
		{"kill session", TmuxKillSession},
		{"link window", TmuxLinkWindow},
		{"unlink window", TmuxUnlinkWindow},
		{"save pane to a file on the server", TmuxSavePaneFile},
		{"rewrite the shared @ttg_state", TmuxSetState},
		{"rewrite the common @ttg_common_state", TmuxSetCommonState},
		{"rewrite the server's app rules", TmuxSetAppRules},
		{"resize/clear a scrollback buffer", TmuxHistoryAction},
		// A server-global tmux option: tmux has no per-client `status`, so this
		// hides the status line for every client on the server, terminals included.
		{"toggle the tmux status line", TmuxSettingsAction},
		// Writes or deletes a tmux paste buffer: every browser's clip list and
		// tmux's own paste-buffer see it.
		{"write or delete a shared clip", TmuxBufferAction},
		// Arms what a later "+" TYPES INTO A SHELL, on a session every client
		// shares — a read-only server must not be able to set it.
		{"set a session's new-window menu", TmuxSetSessionCmds},
		// Resizes a window the other computer is looking at too.
		{"fit the window to this client", TmuxFitWindow},
		// The server's applications and groups: the sequences file and @ttg_app_rules.
		{"rewrite the server's applications and groups", TmuxSetSequenceGroups},
		{"change one of the server's applications", TmuxEditApplications},
		// Writes nothing, but answers with a command line, which can hold a secret
		// (item 232 Q7: only a connection that may write is shown it).
		{"read the active pane's command line (trace)", TmuxAppTraceRequest},
	}
	for _, tc := range write {
		if !requiresWrite(tc.msg) {
			t.Errorf("%s (%q) mutates shared state and must require -w", tc.name, tc.msg)
		}
	}
}

// A type nobody has ruled on fails CLOSED. The gate asks requiresWrite, so an
// unclassified byte must be refused rather than waved through — the failure mode
// of a missed classification should be a control that does nothing, not a
// control that does everything.
func TestUnclassifiedMessagesFailClosed(t *testing.T) {
	if !requiresWrite('~') { // not a protocol message at all
		t.Error("an unclassified message type must be treated as a write")
	}
}

// Enforcement: drive handleMasterReadEvent (the real entry point) on a read-only
// WebTTY with the whole mutating surface and prove nothing reached tmux, then do
// the same with -w and prove it all did.
func TestGateBlocksMutationsWithoutPermitWrite(t *testing.T) {
	frames := [][]byte{
		{TmuxSelectPane, '%', '1'},
		{TmuxSelectWindow, '@', '3'},
		{TmuxSplitPane, 'h'},
		{TmuxCopyMode, '1'},
		{TmuxScrollUp, '3'},
		{TmuxScrollDown, '3'},
		{TmuxCopyTap, '1', ',', '1'},
		{TmuxNewWindow},
		{TmuxSwitchSession, 'x'},
		[]byte(string(rune(TmuxRenameWindow)) + "@3 build"),
		[]byte(string(rune(TmuxMoveWindow)) + "@3 2"),
		{TmuxNewSession},
		[]byte(string(rune(TmuxRenameSession)) + "old\x00new"),
		{TmuxKillWindow, '@', '3'},
		[]byte(string(rune(TmuxKillSession)) + "scratch"),
		[]byte(string(rune(TmuxLinkWindow)) + "@3 other"),
		{TmuxUnlinkWindow, '@', '3'},
		[]byte(string(rune(TmuxSetState)) + `{"v":1}`),
		[]byte(string(rune(TmuxSetCommonState)) + `{"v":1}`),
		// The scrollback writes: a rebuild kills whatever runs in the panes it
		// replaces, and a clear discards history nobody can get back.
		[]byte(string(rune(TmuxHistoryAction)) + `{"windowId":"@3","action":"default","limit":50000}`),
		// The status-line toggle: a server-global option, so it changes what every
		// client on this tmux server sees — terminals included.
		[]byte(string(rune(TmuxSettingsAction)) + `{"statusBar":true}`),
	}

	t.Run("read-only", func(t *testing.T) {
		wt, _, ctrl := newFailingWebTTY(t, &tmux.Layout{})
		for _, f := range frames {
			if err := wt.handleMasterReadEvent(f); err != nil {
				t.Fatalf("blocked message %q returned %v — that tears the connection down "+
					"and SIGHUPs the pane; blocked must mean dropped", f[0], err)
			}
		}
		if ctrl.calls != 0 {
			t.Errorf("a read-only server ran %d tmux commands: %v", ctrl.calls, ctrl.seen)
		}
	})

	t.Run("with -w", func(t *testing.T) {
		wt, _, ctrl := newFailingWebTTY(t, &tmux.Layout{})
		wt.permitWrite = true
		for _, f := range frames {
			if err := wt.handleMasterReadEvent(f); err != nil {
				t.Fatalf("message %q returned %v", f[0], err)
			}
		}
		if ctrl.calls != len(frames) {
			t.Errorf("with -w, %d of %d messages reached tmux: %v", ctrl.calls, len(frames), ctrl.seen)
		}
	})
}

// The view-only half of the same proof: a read-only client can still watch.
// Capture and save-info go through the capture provider, not the controller, so
// they are asserted against a fake provider; refresh-client is a controller call.
func TestGateLetsAReadOnlyClientWatch(t *testing.T) {
	wt, m, ctrl := newFailingWebTTY(t, &tmux.Layout{})
	cp := &countingCapture{}
	wt.SetCaptureProvider(cp)

	// (ResizeTerminal is classified view-only above but not driven here: it reaches
	// through to the pty slave, which this fixture does not have.)
	for _, f := range [][]byte{
		{Ping},
		[]byte("4base64"),
		[]byte(string(rune(TmuxCaptureRequest)) + `{"windows":"all"}`),
		[]byte(string(rune(TmuxSaveInfoRequest)) + `{"windowId":"@0"}`),
		// Seeing how big a buffer is, and how full, changes nothing.
		[]byte(string(rune(TmuxHistoryInfoRequest)) + `{"windowId":"@0"}`),
		// "Is tmux drawing its status line?" — a show-options read.
		{TmuxSettingsRequest},
		{TmuxRefresh},
	} {
		if err := wt.handleMasterReadEvent(f); err != nil {
			t.Fatalf("view-only message %q was refused: %v", f[0], err)
		}
	}
	if ctrl.repainted == 0 {
		t.Error("refresh-client never reached the controller on a read-only server")
	}
	if ctrl.calls != 0 {
		t.Errorf("a view-only exchange mutated something: %v", ctrl.seen)
	}
	if len(m.sent()) == 0 {
		t.Error("nothing was sent back to a watching client")
	}
	cp.wait(t, 1) // the capture request ran
}

// The browser cannot grey out controls it does not know are forbidden, so the
// authority is part of the handshake, on every connection.
func TestInitMessageCarriesTheWriteAuthority(t *testing.T) {
	for _, tc := range []struct {
		name string
		opts []Option
		want bool
	}{
		{"read-only", nil, false},
		{"with -w", []Option{WithPermitWrite()}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := &recordMaster{}
			wt, err := New(m, nil, tc.opts...)
			if err != nil {
				t.Fatal(err)
			}
			if err := wt.sendInitializeMessage(); err != nil {
				t.Fatal(err)
			}
			var got *bool
			for _, f := range m.sent() {
				if f[0] != SetPreferences {
					continue
				}
				var prefs struct {
					PermitWrite *bool `json:"permitWrite"`
				}
				if err := json.Unmarshal(f[1:], &prefs); err != nil {
					t.Fatalf("preferences frame is not valid JSON: %s (%v)", f[1:], err)
				}
				if prefs.PermitWrite != nil {
					got = prefs.PermitWrite
				}
			}
			if got == nil {
				t.Fatalf("no preferences frame carried permitWrite: %q", m.sent())
			}
			if *got != tc.want {
				t.Errorf("permitWrite = %v, want %v", *got, tc.want)
			}
		})
	}
}
