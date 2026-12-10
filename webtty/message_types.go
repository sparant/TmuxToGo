package webtty

// Protocols defines the name of this protocol,
// which is supposed to be used to the subprotocol of Websockt streams.
var Protocols = []string{"webtty"}

const (
	// Unknown message type, maybe sent by a bug
	UnknownInput = '0'
	// User input typically from a keyboard
	Input = '1'
	// Ping to the server
	Ping = '2'
	// Notify that the browser size has been changed
	ResizeTerminal = '3'
	// Change encoding
	SetEncoding = '4'
)

const (
	// Unknown message type, maybe set by a bug
	UnknownOutput = '0'
	// Normal output to the terminal
	Output = '1'
	// Pong to the browser
	Pong = '2'
	// Set window title of the terminal
	SetWindowTitle = '3'
	// Set terminal preference
	SetPreferences = '4'
	// Make terminal to reconnect
	SetReconnect = '5'
	// Set the input buffer size
	SetBufferSize = '6'

	// Tmux layout update (JSON payload)
	TmuxLayoutUpdate = '7'
	// '8' was TmuxPaneOutput, never sent.
	// Tmux mode update (copy mode state)
	TmuxModeUpdate = '9'
	// Tmux window capture data (JSON payload; see TmuxCaptureRequest). Reuses the
	// 'A' output slot formerly reserved for the never-emitted TmuxSessionInfo.
	TmuxCaptureData = 'A'
	// Tmux error
	TmuxError = 'B'
	// Result of a TmuxSavePaneFile request (JSON payload: {"ok":bool,"path":"…",
	// "error":"…","env":{…}}). Lets the browser report where the file landed, or
	// why not — the env is the SaveEnv the write was resolved against.
	TmuxSaveResult = 'C'
	// Answer to a TmuxSaveInfoRequest: the SaveEnv for one window (JSON) — which
	// directory a relative save resolves against, whether the pane's own directory
	// is visible to tmuxtogo at all, and whether tmuxtogo is containerized. Shown in
	// the save dropdown BEFORE a save, so a surprising destination is never a
	// surprise. See webtty/savepath.go.
	TmuxSaveInfo = 'D'
	// Answer to a TmuxScrollbackRequest: one window's ENTIRE pane buffer (JSON:
	// {"windowId":"@N","token":N,"data":"<base64 text>","error":"…"}). Its own
	// frame rather than a TmuxCaptureData, because it is not a screen: it is
	// unbounded, one-shot, and must never enter the capture cache the thumbnails
	// read. See handleScrollbackRequest.
	TmuxScrollbackData = 'E'
	// One window's scrollback ACCOUNTING (JSON: a tmux.HistoryReport plus the
	// outcome of whatever action asked for it). Answers both TmuxHistoryInfoRequest
	// and TmuxHistoryAction, so the numbers on screen are always the ones tmux held
	// after the last thing that was done to them. Note the pairing: TmuxScrollback*
	// above is the buffer's CONTENTS, this is its size and how full it is.
	TmuxHistoryInfo = 'F'
	// The tmux SETTINGS this UI can change (JSON: a tmux.Settings). Answers both
	// TmuxSettingsRequest and TmuxSettingsAction, for the same reason
	// TmuxHistoryInfo answers both of its messages: the outcome of a change and
	// the state it left behind are one answer, and splitting them lets a menu
	// report "turned on" beside a checkbox still drawn unticked.
	TmuxSettings = 'G'
	// Answer to a TmuxFindRequest: one window's ENTIRE pane buffer for the find
	// bar (JSON: {"windowId":"@N","token":N,"paneId":"%N","data":"<base64
	// text>","error":"…"}). The same text as a TmuxScrollbackData, plus the pane
	// it was read from: the find bar's line numbers are that pane's, and the
	// TmuxFindReveal that scrolls to a match has to name it. Its own frame
	// rather than a field on TmuxScrollbackData because the two have different
	// consumers — one starts a download, the other must never.
	TmuxFindData = 'H'
	// Answer to a TmuxReaderRequest (JSON: {"token":N,"info":{…},"text":bool,
	// "data":"<base64>","anchor":"…","news":{"lines":N,"found":bool},
	// "error":"…"}): one pane's geometry and history counters, plus — for a
	// snapshot — its whole buffer with colours, wrapped rows joined, and the
	// anchor a poll counts new lines from; for a poll, that count.
	// See pkg/tmux/reader.go.
	TmuxReaderData = 'I'
	// Activity clocks that moved since the last layout this client was sent
	// (JSON: {"<window id>":"<#{window_activity}>",...}), sent INSTEAD of a
	// TmuxLayoutUpdate when nothing else in the layout changed. The browser
	// writes them into the layout it holds. See layout_delta.go.
	TmuxActivityUpdate = 'J'
	// This connection's tmux client's VIEW of its window (JSON: a
	// tmux.ClientView — {"cw","ch","sl","ww","wh","ox","oy","win"}): the
	// client's size, the window's, and where the client's crop of a bigger
	// window is. Sent when it changes (the layout poll), and after every
	// TmuxPan/TmuxFitWindow. See pkg/tmux/view.go.
	TmuxViewInfo = 'K'
	// Answer to a TmuxBufferRequest or TmuxBufferAction (JSON: see buffers.go):
	// the text of the tmux paste buffers asked for, or the buffer a write landed
	// in. The buffer LIST rides the layout (Layout.Buffers).
	TmuxBuffers = 'L'
	// Answer to a TmuxAppTraceRequest (JSON: {"id":…,"trace":{…}} or {"id":…,"error":"…"};
	// pkg/tmux/apptrace.go). THE ONE FRAME THAT CARRIES A COMMAND LINE: the active pane's
	// argv, read fresh, traced level by level. Sent only to the connection that asked,
	// only as this answer; never in the layout, never logged.
	TmuxAppTrace = 'M'
	// Answer to a TmuxSetState or TmuxSetCommonState write that named the rev it was
	// built on (JSON: {"option":"state"|"common","id":…,"ok":bool,"rev":N,"state":{…},
	// "error":"…"}; statewrite.go). Sent only to the writer.
	TmuxStateResult = 'N'
)

// Tmux input message types (client -> server)
const (
	// Select a pane by ID
	TmuxSelectPane = '5'
	// Select a window by ID
	TmuxSelectWindow = '6'
	// Split current pane (payload: "h" or "v")
	TmuxSplitPane = '7'
	// '8' was TmuxClosePane, which no client sent. '8' and 'A' stay unused so
	// such a frame is unclassified (and refused), never misread.
	// Enter/exit copy mode (payload: "1" or "0")
	TmuxCopyMode = '9'
	// 'A' was TmuxSendCommand, "run a raw tmux command", never implemented.
	// Scroll in copy mode (payload: lines as string)
	TmuxScrollUp   = 'B'
	TmuxScrollDown = 'C'
	// Create a new window and run one entry of the target session's new-window
	// menu in it (payload: "<menu index> <session>"; the session may be empty for
	// the pane's own, and a payload with no leading integer means index 0, which
	// is what a client older than the menu sends).
	//
	// The index goes FIRST because it is machine-shaped and the session name is
	// user-arbitrary — the same rule every other payload here follows.
	TmuxNewWindow = 'D'
	// Switch session by name
	TmuxSwitchSession = 'E'
	// Rename a window (payload: "<windowID> <new name>")
	TmuxRenameWindow = 'F'
	// Request capture buffers (payload JSON: {"windows":["@3",...]|"all","force":bool})
	TmuxCaptureRequest = 'G'
	// Reorder a window to a new ordinal position (payload: "<windowID> <targetPos>",
	// targetPos 0-based in index order). Drag-and-drop from the sidebar.
	TmuxMoveWindow = 'H'
	// Create a fresh session and switch this pane's view to it (no payload).
	TmuxNewSession = 'I'
	// Rename a session (payload: "<oldName> <new name>"). Double-click a session
	// tab in the sidebar.
	TmuxRenameSession = 'J'
	// Kill a window by id (payload: "<windowID>"). Sidebar hover × on a window.
	TmuxKillWindow = 'K'
	// Kill a session by name (payload: "<sessionName>"). Sidebar hover × on a session.
	TmuxKillSession = 'L'
	// Link a window into another session (payload: "<windowID> <targetSession>").
	// Drag a window tab onto a session tab in the sidebar. The window keeps running
	// and now appears in both sessions.
	TmuxLinkWindow = 'M'
	// Unlink a window from THIS pane's session (payload: "<windowID>"). Sidebar
	// hover × on a window that is linked into other sessions too — removes it here
	// but leaves it running in the others (contrast TmuxKillWindow, the last-link
	// case which ends its processes).
	TmuxUnlinkWindow = 'N'
	// Save a window's pane buffer to a file on the machine tmux runs on (payload
	// JSON: {"windowId":"@N","path":"~/out.txt"}). The server captures the pane
	// fresh, writes clean text, and replies with a TmuxSaveResult. Relative paths
	// resolve against the pane's own working directory.
	TmuxSavePaneFile = 'O'
	// Persist the shared UI visual-state blob into the tmux SERVER-global option
	// @ttg_state (payload: the raw JSON blob; with "casBase" it is applied only to that
	// rev and answered, statewrite.go). It round-trips back to every client on
	// the next TmuxLayoutUpdate (Layout.State), so the visual state is shared across
	// clients and survives reconnect / tmuxtogo restart. See StateStore on the client.
	TmuxSetState = 'P'
	// Force tmux to fully redraw THIS pane's client (no payload). The browser paints
	// hover previews by blitting another window's cached capture straight into a
	// region's xterm; ending the hover has to put the region's REAL screen back, and
	// only tmux knows it. `refresh-client` repaints it authoritatively. See
	// hover-preview.js on the client.
	TmuxRefresh = 'Q'
	// Ask where a save for this window would land (payload JSON: {"windowId":"@N"}).
	// Read-only — writes nothing; the reply is a TmuxSaveInfo.
	TmuxSaveInfoRequest = 'R'
	// Ask for a window's ENTIRE pane buffer — tmux history + visible screen —
	// (payload JSON: {"windowId":"@N","token":N}). Read-only: it forks
	// `capture-pane -S -`. The reply is a TmuxScrollbackData carrying the same
	// token, which is how the browser tells its own reply from the one it asked
	// for a moment ago and gave up on. Used by "Download to browser" when the
	// save dropdown's scope is the whole buffer.
	TmuxScrollbackRequest = 'S'
	// Ask how big one window's scrollback is and how much of it is used (payload
	// JSON: {"windowId":"@N"}). Read-only — `list-panes -F` and `show-options -v`.
	// The reply is a TmuxHistoryInfo. Sent when the scrollback dropdown opens.
	TmuxHistoryInfoRequest = 'T'
	// Change a scrollback buffer (payload JSON: {"windowId":"@N","action":"…",
	// "limit":N,"force":bool}). Three actions: "default" sets what NEW windows are
	// born with (`set-option -g history-limit`), "resize" rebuilds this window's
	// panes at a new size, "clear" empties them. The reply is a TmuxHistoryInfo
	// carrying the outcome AND the fresh numbers. See pkg/tmux/history.go for why
	// a resize has to rebuild panes rather than set an option.
	TmuxHistoryAction = 'U'
	// Ask for the tmux settings the link menu shows (no payload). Read-only —
	// `show-options -g -v`. The reply is a TmuxSettings. Sent when the menu opens.
	TmuxSettingsRequest = 'V'
	// Change one tmux setting (payload JSON: {"statusBar":bool}, {"clipboard":bool},
	// or {"renameForward":bool,"window":"@N"}). Named fields rather than a bare
	// "on"/"off" so a second setting needs no second message type — which is why
	// adding `clipboard` cost a field, and `renameForward` a field and a target.
	// Exactly ONE setting per frame: the reply carries a single Error, so a frame
	// that changed two things could not report a half-failure. ("window" is not a
	// second setting — it scopes renameForward, and is ignored without it.) The
	// reply is a TmuxSettings carrying the state tmux was left in.
	TmuxSettingsAction = 'W'
	// Replace a session's NEW-WINDOW MENU — the ordered list of commands its "+"
	// buttons offer (payload: "<session>\x00<json array>"; an empty array, or an
	// empty second half, clears it). Stored in the session's @ttg_newcmds user
	// option and echoed back on every layout push as Session.NewCmds.
	//
	// NUL-separated rather than space-separated because the first half is
	// user-typed: a session name can contain spaces, so there is no first-space
	// rule that works. Same reason and same separator as TmuxRenameSession.
	//
	// The menu is JSON because its entries are arbitrary command lines — a
	// pipeline contains '|', a loop contains ';' — so no single-byte delimiter is
	// safe. See pkg/tmux/newcmds.go, including why '$' is written \u0024.
	TmuxSetSessionCmds = 'X'
	// Ask for a window's ENTIRE pane buffer to search it (payload JSON:
	// {"windowId":"@N","token":N}). Read-only, exactly like TmuxScrollbackRequest
	// (same `capture-pane -S -`, same one-at-a-time limit); the reply is a
	// TmuxFindData, which also names the pane. The browser does the matching —
	// see pkg/tmux/find.go for why it is not tmux's search.
	TmuxFindRequest = 'Y'
	// Scroll copy mode to one find match and let tmux highlight it (payload
	// JSON: {"paneId":"%N","line":N,"col":N,"search":{"regex":bool,"text":"…"}}).
	// line/col are the match's position in the TmuxFindData text: line 0 is the
	// oldest history row, col counts characters. The search is what tmux runs
	// from just before the match to land on it — see Controller.RevealLine.
	// Enters copy mode if needed; the reply is a TmuxModeUpdate.
	TmuxFindReveal = 'Z'
	// Read a pane for the scrollback READER, the read-only second view beside a
	// live pane (payload JSON: {"windowId":"@N","paneId":"%N","token":N,
	// "text":bool,"anchor":"…"}). paneId wins when given; otherwise the window's
	// active pane. text=true is a snapshot (`capture-pane -e -J -S -`, under the
	// same one-at-a-time limit as every whole-buffer read); text=false is the
	// cheap poll, counting new lines after the snapshot's anchor. Read-only
	// either way; the reply is a TmuxReaderData.
	TmuxReaderRequest = 'a'
	// Pan THIS connection's own tmux client over a window bigger than it (payload
	// JSON: {"dx":N,"dy":N} whole cells, right/down positive; or {"follow":true}
	// to follow the cursor again; {} only asks for the view). Integers only — a
	// payload that does not unmarshal into ints is dropped. Runs
	// `refresh-client -t <our tty> -L/-R/-U/-D <n>` or `-c` and nothing else;
	// the reply is a TmuxViewInfo. See pkg/tmux/view.go.
	TmuxPan = 'b'
	// Make the window this connection's size (no payload): re-announce the pty's
	// size so tmux's `window-size latest` makes this client the latest one —
	// what typing here would also do. The reply is a TmuxViewInfo once tmux has
	// taken it in.
	TmuxFitWindow = 'c'
	// Read tmux paste buffers' text for the shared clipboard list (payload JSON:
	// {"token":N,"names":[...]}). Answered by TmuxBuffers.
	TmuxBufferRequest = 'd'
	// Write or delete one tmux paste buffer (payload JSON: {"token":N,"op":"set"|
	// "delete","name":"…","data":"<base64>"}). Answered by TmuxBuffers.
	TmuxBufferAction = 'e'
	// Change the scrollback marks (payload JSON: {"put":[{mark…}],"remove":["id",…]}).
	// A PATCH applied to the tmux option @tmuxtogo-marks (pkg/tmux/marks.go); the
	// result reaches every client on the layout push (Layout.Marks).
	TmuxMarksAction = 'f'
	// Persist the common UI blob shared by every view profile (save directory,
	// session order, profile list) into the tmux SERVER-global option
	// @ttg_common_state (payload: the raw JSON blob, 16 KB cap). It comes back to
	// every client on the layout push (Layout.Common).
	TmuxSetCommonState = 'g'
	// A finger tapped the pane while it is in copy mode (payload: "<col>,<row>",
	// pane-relative cells). With a copy-mode selection up the tap only clears it;
	// without one it selects the word under the finger. Never leaves copy mode.
	TmuxCopyTap = 'h'
	// Replace THIS SERVER's app-recognition rules (payload: a JSON array of
	// {"match","key","label"}; 16 KB cap). Validated (a bad regular expression or key
	// is refused with the reason, as a TmuxError); written to the rules file and to the
	// tmux option @ttg_app_rules, which is only its live copy. See pkg/tmux/apprules.go.
	TmuxSetAppRules = 'i'
	// Give THIS CONNECTION the app layer of recognition rules (same payload). Held in
	// memory, written nowhere: the connected app's own rules, tried after the server's.
	TmuxSetAppLayerRules = 'j'
	// Replace THIS SERVER's layer of key sequences (payload: {"sequences":[...],"groups":[...]};
	// 64 KB cap). A write; every client sees it on the layout push (layout.serverSequences).
	TmuxSetServerSequences = 'k'
	// Ask for the match trace of the active pane's command line (payload JSON: {"id":…,
	// "mine":[application…],"server":[application…]?}; 16 KB cap). mine is the app's own
	// applications as the editor holds them now, drafts included; server, when present,
	// replaces this server's saved applications for this one answer. The reply is a
	// TmuxAppTrace. Needs -w: it reads a command line, which can hold a secret.
	TmuxAppTraceRequest = 'l'
	// Replace THIS SERVER's applications and the app's groups (payload JSON: {"groups":[…],
	// "applications":[…]}; 64 KB cap). A write: the sequences file's "applications",
	// "seqGroups" and the "appRules" mirror, and @ttg_app_rules; every client sees it on the
	// layout push (layout.sequenceGroups). See pkg/tmux/applications.go.
	TmuxSetSequenceGroups = 'm'
	// Replace the services list (item 106, payload: a JSON array of
	// {"name","port","path"}, validated here) in the tmux SERVER-global option
	// @ttg_services. The launcher reads it over SSH and forwards each port; the
	// page's Services group is the editor. Needs write access.
	TmuxSetServices = 'n'
	// Change single things of THIS SERVER's applications (payload JSON: {"edits":[…]};
	// 64 KB cap). A write like TmuxSetSequenceGroups, but each edit is applied to what the
	// file holds now, so two edits never replace each other. See pkg/tmux/appedit.go.
	TmuxEditApplications = 'o'
)
