package webtty

// Write authority: which client->server messages a server started WITHOUT `-w`
// is allowed to act on.
//
// `-w` (permit-write) used to mean exactly one thing: keystrokes may reach the
// pty. Everything else a browser can ask for arrived later — select/kill/rename
// a window, switch or kill a SESSION, rewrite the shared @ttg_state blob, and
// write a file on the machine tmux runs on — and none of it was ever put behind
// the flag. So a "read-only" server handed any authenticated client the whole
// tmux server plus a filesystem write primitive; the only thing they could not
// do was type.
//
// The rule here is that read-only means WATCH. Not "watch, but you may still
// move the shared console to another window" — a select-window is visible to
// every other client attached to that session, so it is a write. What survives
// is the set of messages that change nothing anyone else can observe: asking for
// capture buffers, asking where a save WOULD land, repainting your own pane,
// ping, and the two frames that describe this browser's own terminal (resize and
// encoding).
//
// The classification is a function rather than a check scattered through
// handleTmuxMessage so that (a) it is enforced ONCE, before dispatch, and (b) a
// message type added later without a decision about its authority fails a test
// instead of silently defaulting to "allowed" (see authority_test.go).

// msgAuthority is what one message type is allowed to do.
type msgAuthority int

const (
	// authUnclassified is the zero value: a message type nobody has decided
	// about. Treated as a write at the gate (fail closed) and failed by the
	// exhaustiveness test.
	authUnclassified msgAuthority = iota
	// authView changes nothing another client can observe.
	authView
	// authWrite mutates the tmux server, the pty, or the filesystem.
	authWrite
)

// authorityOf classifies one client->server message type.
//
// Both message-type spaces are covered: the base protocol ('1'..'4') and the
// tmux extension ('5'..'Z'). They are disjoint by construction, so one switch
// can speak for both.
func authorityOf(msgType byte) msgAuthority {
	switch msgType {

	// ---- view-only ------------------------------------------------------------
	case Ping:
		return authView
	case ResizeTerminal, SetEncoding:
		// Facts about THIS browser's terminal. A resize reaches the pty, but the
		// pty is this connection's own; nothing shared moves.
		return authView
	case TmuxCaptureRequest:
		// Reads window contents. It forks `capture-pane`, which is a read.
		return authView
	case TmuxSaveInfoRequest:
		// "Where would a save land?" — deliberately writes nothing (the writability
		// probe creates and removes its own temp file, which is not user-visible
		// state).
		return authView
	case TmuxScrollbackRequest:
		// Reads one window's history buffer. `capture-pane -S -` is the same read
		// as any other capture — bigger, but it moves nothing. Read-only servers
		// keep it deliberately: "Download to browser" is the save path that asks
		// nothing of the filesystem, and it is the only one they have.
		return authView
	case TmuxFindRequest:
		// The find bar's read of one window's buffer: the same `capture-pane -S -`
		// as TmuxScrollbackRequest, so the same ruling. A viewer can read the
		// buffer; searching it in their own browser moves nothing.
		return authView
	case TmuxReaderRequest:
		// The scrollback reader: the same whole-buffer read again, or just the
		// pane's counters. It draws the text in the viewer's own browser and
		// never puts the pane into copy mode, so a viewer may use it.
		return authView
	case TmuxHistoryInfoRequest:
		// Reads one window's scrollback accounting (`list-panes -F` +
		// `show-options -v`). Nothing is written, and a viewer who can see the
		// buffer's contents should certainly be allowed to see how big it is.
		return authView
	case TmuxSettingsRequest:
		// Reads the tmux settings the link menu shows (`show-options -g -v`).
		// Telling a viewer whether the status line is drawn changes nothing; the
		// ACTION that draws or hides it is a write, below.
		return authView
	case TmuxRefresh:
		// `refresh-client` on this pane's OWN client: it repaints a screen that the
		// hover preview scribbled on. No tmux state changes.
		return authView
	case TmuxBufferRequest:
		// Reads clip text, as TmuxScrollbackRequest reads pane text.
		return authView
	case TmuxSetAppLayerRules:
		// Rules held in this connection's own memory (nothing is written, nothing
		// shared moves): they only change what THIS connection is told the app is.
		return authView
	case TmuxPan:
		// Pans THIS connection's own tmux client (`refresh-client -t <our tty>`):
		// the crop is per client, so no other client's screen moves, and the
		// window, its size and its panes are untouched.
		return authView

	// ---- requires -w ----------------------------------------------------------
	case Input:
		// The original meaning of the flag, kept here so the matrix is complete and
		// the table test speaks about it too.
		return authWrite
	case TmuxSelectPane, TmuxSelectWindow, TmuxSplitPane:
		return authWrite
	case TmuxCopyMode, TmuxScrollUp, TmuxScrollDown, TmuxFindReveal, TmuxCopyTap:
		// Copy mode and scrolling drive tmux MODES on a shared pane: another client
		// attached to the same session watches the scrollback move.
		return authWrite
	case TmuxNewWindow, TmuxRenameWindow, TmuxMoveWindow, TmuxKillWindow,
		TmuxLinkWindow, TmuxUnlinkWindow:
		return authWrite
	case TmuxNewSession, TmuxSwitchSession, TmuxRenameSession, TmuxKillSession:
		return authWrite
	case TmuxSetSessionCmds:
		// Writes a tmux option on a session every client shares, and that option
		// decides what a later "+" TYPES INTO A SHELL. A read-only server must not
		// be able to arm that.
		return authWrite
	case TmuxFitWindow:
		// Resizes a window every client attached to it sees: the other computer's
		// view of it shrinks to this one.
		return authWrite
	case TmuxSavePaneFile:
		// Writes a file on the machine tmux runs on.
		return authWrite
	case TmuxSetState:
		// Rewrites @ttg_state, which every other client adopts.
		return authWrite
	case TmuxSetCommonState:
		// Rewrites @ttg_common_state, which every other client adopts.
		return authWrite
	case TmuxSetAppRules:
		// Rewrites the server's rules file and @ttg_app_rules, which every client of
		// this server then recognises apps by.
		return authWrite
	case TmuxSetServerSequences:
		// Rewrites the server's sequences file, which every client of this server shows.
		return authWrite
	case TmuxSetSequenceGroups:
		// Rewrites the server's applications and groups (the sequences file and
		// @ttg_app_rules), which every client recognises apps by and shows.
		return authWrite
	case TmuxEditApplications:
		// The same file and option as TmuxSetSequenceGroups, one change at a time.
		return authWrite
	case TmuxAppTraceRequest:
		// Changes nothing, but answers with the active pane's COMMAND LINE, which can
		// hold a secret (`mysql -p…`, a token in an env word). Only a connection that may
		// write is shown it (user decision, item 232 Q7): a read-only viewer is refused.
		return authWrite
	case TmuxSetServices:
		// Rewrites @ttg_services: which remote ports the launcher forwards to
		// every client's browser.
		return authWrite
	case TmuxBufferAction:
		// Writes or deletes a tmux paste buffer that every other client — and
		// tmux's own paste — sees.
		return authWrite
	case TmuxMarksAction:
		// Rewrites @tmuxtogo-marks, which every other client adopts.
		return authWrite
	case TmuxSettingsAction:
		// Rewrites a server-GLOBAL tmux option, a server-global HOOK, or one
		// window's option — whichever the payload named. tmux has no per-client
		// `status`, so hiding the status line hides it for every client on the
		// server, including a terminal nobody in this browser can see; and the
		// rename hook decides whether a command runs on every rename anywhere on
		// the server. That makes this one of the more far-reaching writes here,
		// not one of the smaller ones.
		return authWrite
	case TmuxHistoryAction:
		// The loudest write in the protocol: a resize REBUILDS panes, which kills
		// whatever is running in them, and "clear" throws away history no one can
		// get back. Setting the default merely rewrites a server-global option —
		// still a write, and still one every other client lives with.
		return authWrite
	}
	return authUnclassified
}

// requiresWrite is the gate's question: may a read-only connection act on this?
// Unclassified fails closed — a message type nobody has ruled on is refused
// rather than waved through.
func requiresWrite(msgType byte) bool {
	return authorityOf(msgType) != authView
}
