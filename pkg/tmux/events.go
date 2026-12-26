package tmux

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"log"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Event-driven layout refresh (item 246).
//
// The layout used to be re-read every 500 ms per connection: a dozen tmux forks
// (list-windows, list-panes per window, list-sessions, options, buffers) twice a
// second whether anything had changed or not, plus app recognition each time. The
// watcher below instead keeps ONE tmux control-mode client per connection and
// refreshes when tmux says something changed, with a slow safety refresh for what
// tmux does not announce (window activity clocks, a missed notification).
//
// The control client is a separate `tmux -S <sock> -C attach-session` PROCESS.
// Everything it sends comes back on its own stdout — command replies inside a
// %begin/%end block, notifications as %-lines — and nothing it does is drawn in a
// pane. It only ever sends `refresh-client -B` (subscriptions) and `switch-client`
// (to follow the connection's session); never run-shell, display-message without
// -p, or anything else whose output tmux would show in a pane (item 242).
//
// It attaches with `-f no-output,ignore-size`: no %output stream (the pane bytes
// already reach the browser through its own client), and it never takes part in
// window sizing. tmux older than 3.2 rejects those flags; the attach then fails,
// and the watcher falls back to the 500 ms poll it replaces.

// Notification is what one control-mode line asks the watcher to do.
type Notification int

const (
	// NoteIgnore: nothing the layout shows changed (pane output, command replies,
	// pause/continue, messages).
	NoteIgnore Notification = iota
	// NoteRefresh: re-read the layout and send the client what changed.
	NoteRefresh
	// NoteExit: the control client is going away (%exit).
	NoteExit
)

// refreshNotes are the notifications that change something a layout carries:
// windows (add/close/rename, in this session or another), panes and their
// geometry (%layout-change covers split, kill-pane, resize and zoom), the active
// window or pane, a pane entering or leaving a mode, sessions (created, killed,
// renamed, a client moving between them — our own phone's client included), paste
// buffers, and the subscriptions below (options, @ttg_working, pane programs).
var refreshNotes = map[string]bool{
	"%layout-change":           true,
	"%window-add":              true,
	"%window-close":            true,
	"%window-renamed":          true,
	"%unlinked-window-add":     true,
	"%unlinked-window-close":   true,
	"%unlinked-window-renamed": true,
	"%session-window-changed":  true,
	"%window-pane-changed":     true,
	"%pane-mode-changed":       true,
	"%session-changed":         true,
	"%session-renamed":         true,
	"%sessions-changed":        true,
	"%client-session-changed":  true,
	"%client-detached":         true,
	"%paste-buffer-changed":    true,
	"%paste-buffer-deleted":    true,
	"%subscription-changed":    true,
}

// NoteParser classifies a control-mode stream line by line. It is stateful only
// to skip command replies: everything between %begin and its %end / %error is
// the output of a command we sent, and tmux never puts a notification inside
// one.
type NoteParser struct {
	inBlock bool
}

// Feed classifies one line (without its newline).
func (p *NoteParser) Feed(line string) Notification {
	word := line
	if i := strings.IndexByte(line, ' '); i >= 0 {
		word = line[:i]
	}
	if p.inBlock {
		if word == "%end" || word == "%error" {
			p.inBlock = false
		}
		return NoteIgnore
	}
	switch {
	case word == "%begin":
		p.inBlock = true
		return NoteIgnore
	case word == "%exit":
		return NoteExit
	case refreshNotes[word]:
		return NoteRefresh
	}
	// %output, %extended-output, %pause, %continue, %message, %config-error, and
	// anything a newer tmux adds: not a layout change. The safety refresh catches
	// whatever a new notification would have meant.
	return NoteIgnore
}

// controlConn is one running control-mode client.
type controlConn interface {
	// Lines delivers stdout lines; it is closed when the client exits.
	Lines() <-chan string
	// Send writes one command line to the client.
	Send(cmd string) error
	// Close ends the client and waits for it.
	Close()
}

// controlStarter attaches a control client to the session with this id ("$3").
type controlStarter func(sessionID string) (controlConn, error)

// sessionIDPattern is the only shape interpolated into a control command.
var sessionIDPattern = regexp.MustCompile(`^\$[0-9]+$`)

// execControl is the real controlStarter: `tmux [-S sock] -u -C attach-session -f
// no-output,ignore-size -t <id>`.
func execControl(socket string) controlStarter {
	return func(sessionID string) (controlConn, error) {
		if !sessionIDPattern.MatchString(sessionID) {
			return nil, fmt.Errorf("control client: %q is not a session id", sessionID)
		}
		args := []string{}
		if socket != "" {
			args = append(args, "-S", socket)
		}
		// -u: tmux flags each client UTF-8 or not at attach from the locale, and the server
		// of a remote login often runs in the POSIX one; a control client flagged utf8=0 gets
		// command replies with every wide character replaced (item 281; pkg/launch/attach.go
		// does the same for the terminal clients).
		args = append(args, "-u", "-C", "attach-session", "-f", "no-output,ignore-size", "-t", sessionID)
		cmd := exec.Command("tmux", args...)
		stdin, err := cmd.StdinPipe()
		if err != nil {
			return nil, err
		}
		stdout, err := cmd.StdoutPipe()
		if err != nil {
			return nil, err
		}
		var stderr strings.Builder
		cmd.Stderr = &limitedWriter{w: &stderr, n: 2048}
		if err := cmd.Start(); err != nil {
			return nil, err
		}
		cc := &execConn{cmd: cmd, stdin: stdin, lines: make(chan string, 256), done: make(chan struct{}), stderr: &stderr}
		go cc.read(stdout)
		return cc, nil
	}
}

type limitedWriter struct {
	w io.Writer
	n int
}

func (l *limitedWriter) Write(b []byte) (int, error) {
	if l.n > 0 {
		k := len(b)
		if k > l.n {
			k = l.n
		}
		l.w.Write(b[:k])
		l.n -= k
	}
	return len(b), nil
}

type execConn struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	lines  chan string
	done   chan struct{}
	once   sync.Once
	mu     sync.Mutex
	stderr *strings.Builder
}

func (c *execConn) read(r io.Reader) {
	defer close(c.lines)
	sc := bufio.NewScanner(r)
	// A subscription line carries a whole option value (@ttg_state can be large).
	sc.Buffer(make([]byte, 64*1024), 16*1024*1024)
	for sc.Scan() {
		select {
		case c.lines <- sc.Text():
		case <-c.done:
			return
		}
	}
}

func (c *execConn) Lines() <-chan string { return c.lines }

func (c *execConn) Send(cmd string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	_, err := io.WriteString(c.stdin, cmd+"\n")
	return err
}

func (c *execConn) Close() {
	c.once.Do(func() {
		close(c.done)
		// An empty line or EOF on stdin ends a control client by itself; kill it
		// by pid only if it has not gone within a second.
		c.stdin.Close()
		exited := make(chan struct{})
		go func() { c.cmd.Wait(); close(exited) }()
		select {
		case <-exited:
		case <-time.After(time.Second):
			c.cmd.Process.Kill()
			<-exited
		}
		if s := strings.TrimSpace(c.stderr.String()); s != "" {
			log.Printf("tmux control client: %s", s)
		}
	})
}

// subscriptions are the `refresh-client -B` formats the control client watches:
// tmux re-evaluates each inside the server about once a second and sends
// %subscription-changed only when the value differs. They cover what changes
// without any notification:
//
//   - ttg-panes: each pane of the session's pid, current command and the app key
//     its title names (titleKeyFormat: tmux matches the title rules itself, so a
//     spinner in the title changes nothing) — a program starting, ending or
//     setting its title in a pane, the app key's trigger (app recognition runs
//     only when one of these changes; see recogniseActive) — and its
//     alternate-screen and mouse flags, which the page's prose font reads (item 278);
//   - ttg-working: every window's @ttg_working light, in every session;
//   - ttg-state: the shared options a layout carries (UI state blobs, scrollback
//     marks, the clipboard ring, the application rules).
//
// Paste buffers are NOT subscribed (tmux 3.4 announces them, older ones are
// listed: see checkBuffers): tmux 3.2a's server exits
// when a subscription reads #{buffer_created} while it holds no buffer.
func (c *Controller) subscriptions() []string {
	opts := append([]string{}, c.stateReadOrder()...)
	opts = append(opts, CommonStateOption, MarksOption, clipSizeOption, clipNextOption, pinOrderOption, AppRulesOption)
	var st strings.Builder
	for _, o := range opts {
		st.WriteString("#{" + o + "}|")
	}
	return []string{
		"ttg-panes::#{W:#{P:#{pane_id}.#{pane_pid}.#{pane_current_command}." + titleKeyFormat() + ".#{alternate_on}#{mouse_any_flag}#{rectangle_toggle};}}",
		"ttg-working::#{S:#{W:#{window_id}=#{@ttg_working}.#{@ttg_working_since};}}",
		"ttg-state::" + st.String(),
	}
}

// subscribeCmd quotes one subscription for the control client's command parser.
// Single quotes: no $ or ~ expansion, and '#' is not a comment. The formats are
// ours and contain no single quote.
func subscribeCmd(sub string) string {
	return "refresh-client -B '" + sub + "'"
}

// LayoutWatcher keeps one connection's layout current: refreshes on tmux
// notifications, a safety refresh when nothing has been heard for a while, and the
// old fixed poll only while no control client can be attached.
type LayoutWatcher struct {
	ctrl *Controller
	send func()

	// Safety is the longest the layout goes un-refreshed while tmux is quiet.
	Safety time.Duration
	// Poll is the fixed refresh used while no control client is attached.
	Poll time.Duration
	// BufferCheck is how often the paste buffers are listed while tmux has not
	// announced one (checkBuffers).
	BufferCheck time.Duration
	// Debounce gathers the burst of notifications one action produces (a split is
	// a %layout-change and a %window-pane-changed) into one refresh.
	Debounce time.Duration

	start controlStarter

	// checkedID / checkedOK cache target's destroy-unattached check (Run's
	// goroutine only).
	checkedID string
	checkedOK bool
	// versionKnown / bufferNotes cache tmuxAnnouncesBuffers (Run's goroutine only).
	versionKnown bool
	bufferNotes  bool

	// Counters, for tests and the latency measurements.
	EventRefreshes  atomic.Int64
	SafetyRefreshes atomic.Int64
	PollRefreshes   atomic.Int64
	BufferChecks    atomic.Int64
	Attaches        atomic.Int64
	onRefresh       func(reason string)
}

// watchers is every running LayoutWatcher's nudge channel in this process.
var watchers struct {
	mu  sync.Mutex
	set map[chan struct{}]struct{}
}

// NudgeWatchers asks every layout watcher in this process to refresh now. A
// write to a shared option (UI state, application rules) is announced to tmux
// clients only by the subscriptions, which tmux checks once a second; the
// connection that wrote it, and every other connection here, should not wait
// that long when this process already knows.
func NudgeWatchers() {
	watchers.mu.Lock()
	defer watchers.mu.Unlock()
	for ch := range watchers.set {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func addWatcher() chan struct{} {
	ch := make(chan struct{}, 1)
	watchers.mu.Lock()
	if watchers.set == nil {
		watchers.set = map[chan struct{}]struct{}{}
	}
	watchers.set[ch] = struct{}{}
	watchers.mu.Unlock()
	return ch
}

func removeWatcher(ch chan struct{}) {
	watchers.mu.Lock()
	delete(watchers.set, ch)
	watchers.mu.Unlock()
}

// DefaultSafety is the safety refresh period. It stays (2026-12-26, the power
// pass): it is the only thing that carries #{window_activity} to the page while
// tmux is otherwise quiet (control mode sends no notification for pane output
// with no-output set, and a subscription to every window's activity clock would
// fire once a second for every printing window, sending more, not less), and the
// page's activity-driven capture refreshes and work lights read those clocks. It
// costs the server one layout read every 5 s and sends the browser only what
// changed (layout_delta.go): nothing at all while every window is idle.
const DefaultSafety = 5 * time.Second

// DefaultBufferCheck is the paste buffer listing period.
const DefaultBufferCheck = time.Second

// checkBuffers reports whether tmux's paste buffer list differs from the one the
// layout carries. tmux older than 3.4 sends no %paste-buffer-changed or -deleted,
// so there a buffer set outside tmuxtogo would wait for the safety refresh (item
// 304). The rule: on a tmux that announces buffers (3.4 and later, by its
// #{version}: announcesBuffers) the watcher never lists them, the notifications
// are the event; on an older or unknown one, until the control client has
// announced a paste buffer once, the watcher lists them itself.
func (w *LayoutWatcher) checkBuffers() bool {
	w.BufferChecks.Add(1)
	refs, err := w.ctrl.ListBuffers()
	l := w.ctrl.GetLayout()
	return err == nil && l != nil && !slices.Equal(refs, l.Buffers)
}

// announcesBuffers reports whether a tmux of this #{version} sends
// %paste-buffer-changed and %paste-buffer-deleted (3.4 and later). Versions look
// like "3.4", "3.3a" or "next-3.5"; anything else is not known to, and false.
func announcesBuffers(version string) bool {
	v := strings.TrimPrefix(strings.TrimSpace(version), "next-")
	var major, minor int
	if n, _ := fmt.Sscanf(v, "%d.%d", &major, &minor); n != 2 {
		return false
	}
	return major > 3 || major == 3 && minor >= 4
}

// tmuxAnnouncesBuffers asks the server its version once per watcher (Run's
// goroutine only); a failed ask is asked again at the next attach.
func (w *LayoutWatcher) tmuxAnnouncesBuffers() bool {
	if !w.versionKnown {
		out, err := w.ctrl.runTmux("display-message", "-p", "#{version}")
		if err == nil && strings.TrimSpace(out) != "" {
			w.versionKnown, w.bufferNotes = true, announcesBuffers(out)
		}
	}
	return w.bufferNotes
}

// NewLayoutWatcher watches ctrl's server through its own socket. send pushes the
// refreshed layout (and view) to the client; it must send only what changed.
func NewLayoutWatcher(ctrl *Controller, send func()) *LayoutWatcher {
	return &LayoutWatcher{
		ctrl:        ctrl,
		send:        send,
		Safety:      DefaultSafety,
		Poll:        500 * time.Millisecond,
		BufferCheck: DefaultBufferCheck,
		Debounce:    10 * time.Millisecond,
		start:       execControl(ctrl.socket),
	}
}

// DisableEvents makes the watcher poll only (the pre-246 behaviour).
func (w *LayoutWatcher) DisableEvents() {
	w.start = nil
}

func (w *LayoutWatcher) refresh(reason string) {
	w.ctrl.RefreshLayout()
	w.send()
	if w.onRefresh != nil {
		w.onRefresh(reason)
	}
}

// target is the session the control client sits on: the connection's LOGICAL
// session (Layout.SessionBase), never a tmuxtogo web-* grouped shadow.
//
// A shadow is armed with destroy-unattached, and a control client does not count
// as attached: tmux destroys the shadow when the region's real client leaves,
// with the control client still on it, and tmux 3.3a then crashes (seen on every
// page reload in the split-view verify: "server exited unexpectedly", the whole
// server and every session gone). A shadow shares its group's windows, so the
// base session is notified of the same %layout-change and subscribes to the same
// panes. A session the user armed with destroy-unattached is refused for the same
// reason; that connection polls instead.
func (w *LayoutWatcher) target() (string, bool) {
	l := w.ctrl.GetLayout()
	if l == nil {
		return "", false
	}
	name := l.SessionBase
	if name == "" {
		name = l.SessionName
	}
	if isWebShadowName(name) {
		return "", false
	}
	id := ""
	for _, s := range l.Sessions {
		if s.Name == name {
			id = s.ID
		}
	}
	if id == "" && l.SessionName == name {
		id = l.SessionID
	}
	if !sessionIDPattern.MatchString(id) {
		return "", false
	}
	if id != w.checkedID {
		// The effective value, inherited from -g included: "1"/"on" (3.3) or
		// "on"/"keep-last"/"keep-group" (3.4+) all destroy an unattached session.
		out, err := w.ctrl.runTmux("display-message", "-t", id, "-p", "#{destroy-unattached}")
		v := strings.TrimSpace(out)
		w.checkedID, w.checkedOK = id, err == nil && (v == "" || v == "0" || v == "off")
	}
	return id, w.checkedOK
}

// Run watches until ctx is done.
func (w *LayoutWatcher) Run(ctx context.Context) {
	var (
		conn     controlConn
		lines    <-chan string
		parser   NoteParser
		attached string // session id the control client sits on
		heard    bool   // the current client has said anything at all
		told     bool   // buffers are announced: by this tmux's version, or the client has announced one
		failures int    // consecutive attaches that died silent
		retryAt  time.Time
		backoff  = time.Second
	)
	defer func() {
		if conn != nil {
			conn.Close()
		}
	}()

	nudge := addWatcher()
	defer removeWatcher(nudge)

	safety := time.NewTimer(w.Safety)
	defer safety.Stop()
	poll := time.NewTicker(w.Poll)
	defer poll.Stop()
	var debounce <-chan time.Time
	buffers := time.NewTicker(w.BufferCheck)
	defer buffers.Stop()

	drop := func() {
		conn.Close()
		conn, lines, attached = nil, nil, ""
		if !heard {
			failures++
		} else {
			failures = 0
		}
		retryAt = time.Now().Add(backoff)
		if backoff < 10*time.Second {
			backoff *= 2
		}
	}
	// follow keeps the control client on the session the connection is viewing,
	// so %layout-change (sent only for the client's own session's windows) and the
	// ttg-panes subscription describe the panes the client shows.
	follow := func() {
		if conn == nil {
			return
		}
		id, ok := w.target()
		if !ok {
			// Nowhere safe to sit (see target): leave rather than stay on a
			// session that no longer describes this connection.
			drop()
			return
		}
		if id == attached {
			return
		}
		if err := conn.Send("switch-client -t '" + id + "'"); err == nil {
			attached = id
		}
	}
	doRefresh := func(reason string) {
		w.refresh(reason)
		follow()
		if !safety.Stop() {
			select {
			case <-safety.C:
			default:
			}
		}
		safety.Reset(w.Safety)
	}

	for {
		if conn == nil && w.start != nil && failures < 5 && !time.Now().Before(retryAt) {
			if id, ok := w.target(); ok {
				if c, err := w.start(id); err == nil {
					conn, lines, attached, heard, told = c, c.Lines(), id, false, w.tmuxAnnouncesBuffers()
					parser = NoteParser{}
					w.Attaches.Add(1)
					for _, s := range w.ctrl.subscriptions() {
						_ = conn.Send(subscribeCmd(s))
					}
					// Anything that changed while no client was attached.
					debounce = time.After(w.Debounce)
				} else {
					log.Printf("tmux control client failed to start (polling): %v", err)
					failures++
					retryAt = time.Now().Add(backoff)
				}
				if failures == 5 {
					log.Printf("tmux control client keeps failing; polling every %v from now on", w.Poll)
				}
			}
		}
		var pollC <-chan time.Time
		if conn == nil {
			pollC = poll.C
		}
		var buffersC <-chan time.Time
		if conn != nil && !told {
			buffersC = buffers.C
		}
		var retryC <-chan time.Time
		if conn == nil && w.start != nil && failures < 5 {
			retryC = time.After(time.Until(retryAt) + time.Millisecond)
		}

		select {
		case <-ctx.Done():
			return
		case line, ok := <-lines:
			if !ok {
				drop()
				debounce = time.After(w.Debounce)
				continue
			}
			heard = true
			switch parser.Feed(line) {
			case NoteRefresh:
				told = told || strings.HasPrefix(line, "%paste-buffer-")
				if debounce == nil {
					debounce = time.After(w.Debounce)
				}
			case NoteExit:
				drop()
				debounce = time.After(w.Debounce)
			}
		case <-nudge:
			if debounce == nil {
				debounce = time.After(w.Debounce)
			}
		case <-debounce:
			debounce = nil
			w.EventRefreshes.Add(1)
			doRefresh("event")
		case <-safety.C:
			w.SafetyRefreshes.Add(1)
			doRefresh("safety")
		case <-pollC:
			w.PollRefreshes.Add(1)
			doRefresh("poll")
		case <-buffersC:
			if debounce == nil && w.checkBuffers() {
				debounce = time.After(w.Debounce)
			}
		case <-retryC:
		}
	}
}
