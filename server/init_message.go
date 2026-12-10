package server

type InitMessage struct {
	Arguments string `json:"Arguments,omitempty"`
	AuthToken string `json:"AuthToken,omitempty"`
	// Session is the caller-chosen tmux session name for this connection. The
	// split-view frontend generates one grouped-session name per extra region
	// (e.g. "web-a1b2c3") and sends it here at connect time; the server threads
	// it into BOTH the pty env (so attach-web.sh joins that grouped session) and
	// this connection's per-connection tmux layout controller. Empty => the
	// default shared base session (single-view / primary region, unchanged).
	Session string `json:"Session,omitempty"`
	// Window is the window a NEW split region starts on: a window id ("@5"), or
	// "new" for a fresh window. WindowSession is the session it is shown
	// through, which the region's grouped session is grouped with. Both go to
	// attach-web.sh, which selects the window in the same tmux command that
	// creates the grouped session, so no other window is ever that session's
	// current one (and nothing else can be counted as a visit). Empty => the
	// group's current window, as before.
	Window        string `json:"Window,omitempty"`
	WindowSession string `json:"WindowSession,omitempty"`
	// Profile is the page's view-profile key ("iphone-default"): the connection
	// reads and writes its UI state in the tmux option @ttg_state_<Profile>.
	// ProfileSeed is the key a not-yet-used Profile copies from. Both are checked
	// by sanitizeProfileKey; anything invalid means no profile (the shared
	// @ttg_state, exactly as before view profiles).
	Profile     string `json:"Profile,omitempty"`
	ProfileSeed string `json:"ProfileSeed,omitempty"`
}
