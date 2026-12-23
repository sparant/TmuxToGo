package server

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync/atomic"

	"github.com/gorilla/websocket"

	"tmuxtogo/pkg/tmux"
	"tmuxtogo/webtty"
)

// windowIDPattern is a tmux window id, the only window a client may name.
var windowIDPattern = regexp.MustCompile(`^@[0-9]{1,9}$`)

// sanitizeStartWindow keeps a split region's start window only when it is a
// window id or "new" (InitMessage.Window).
func sanitizeStartWindow(w string) string {
	if w == "new" || windowIDPattern.MatchString(w) {
		return w
	}
	return ""
}

// sanitizeGroupSession keeps an existing session's name as the client sent it,
// less what no tmux session name holds (':' and '.' — tmux replaces them) and
// control characters. It only ever reaches tmux as one quoted argument.
func sanitizeGroupSession(s string) string {
	if len(s) > 64 {
		s = s[:64]
	}
	var b strings.Builder
	for _, r := range s {
		if r < 0x20 || r == 0x7f || r == ':' || r == '.' {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// sanitizeSessionName restricts a client-supplied tmux session name to a safe
// charset ([A-Za-z0-9_-], capped length). The name flows into tmux target
// syntax and a pty env var, so anything outside this set is dropped rather than
// escaped. Returns "" if nothing usable remains (caller falls back to the base).
func sanitizeSessionName(s string) string {
	if len(s) > 64 {
		s = s[:64]
	}
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') ||
			(r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// profileKeyRe is the shape of a view-profile key: <platform>-<name>.
var profileKeyRe = regexp.MustCompile(`^[a-z0-9]{1,16}-[a-z0-9][a-z0-9-]{0,23}$`)

// sanitizeProfileKey returns s when it is a valid view-profile key, else "".
// The key becomes part of a tmux option name, so anything else is refused whole
// (no profile) rather than cleaned.
func sanitizeProfileKey(s string) string {
	if profileKeyRe.MatchString(s) {
		return s
	}
	return ""
}

func (server *Server) generateHandleWS(ctx context.Context, cancel context.CancelFunc, counter *counter) http.HandlerFunc {
	once := new(int64)

	go func() {
		select {
		case <-counter.timer().C:
			cancel()
		case <-ctx.Done():
		}
	}()

	return func(w http.ResponseWriter, r *http.Request) {
		if server.options.Once {
			success := atomic.CompareAndSwapInt64(once, 0, 1)
			if !success {
				http.Error(w, "Server is shutting down", http.StatusServiceUnavailable)
				return
			}
		}

		num := counter.add(1)
		closeReason := "unknown reason"

		defer func() {
			num := counter.done()
			log.Printf(
				"Connection closed by %s: %s, connections: %d/%d",
				closeReason, r.RemoteAddr, num, server.options.MaxConnection,
			)

			if server.options.Once {
				cancel()
			}
		}()

		if int64(server.options.MaxConnection) != 0 {
			if num > server.options.MaxConnection {
				closeReason = "exceeding max number of connections"
				return
			}
		}

		log.Printf("New client connected: %s, connections: %d/%d", r.RemoteAddr, num, server.options.MaxConnection)

		if r.Method != "GET" {
			http.Error(w, "Method not allowed", 405)
			return
		}

		conn, err := server.upgrader.Upgrade(w, r, nil)
		if err != nil {
			closeReason = err.Error()
			return
		}
		defer conn.Close()

		if server.options.PassHeaders {
			err = server.processWSConn(ctx, conn, r.Header)
		} else {
			err = server.processWSConn(ctx, conn, nil)
		}

		switch err {
		case ctx.Err():
			closeReason = "cancelation"
		case webtty.ErrSlaveClosed:
			closeReason = server.factory.Name()
		case webtty.ErrMasterClosed:
			closeReason = "client"
		default:
			closeReason = fmt.Sprintf("an error: %s", err)
		}
	}
}

func (server *Server) processWSConn(ctx context.Context, conn *websocket.Conn, headers map[string][]string) error {
	// Bound the read BEFORE the first read. The auth handshake below is the very
	// first message on the connection and it happens while the client is still
	// anonymous, so without a limit an unauthenticated peer can make the server
	// buffer a message of any size it likes. gorilla defaults to unlimited; the
	// ceiling is webtty's message size, which every legitimate frame fits inside
	// (see wsWrapper, which re-arms the same value for the session proper).
	conn.SetReadLimit(webtty.DefaultBufferSize)

	// The connect's steps, logged as one "connect:" line once the first layout
	// is out (socket accepted -> first frames). Cheap: a few clock reads.
	clock := tmux.NewPhaseClock()

	// The read limit counts the bytes on the wire, so with permessage-deflate a
	// small compressed frame could inflate to any size: the message itself is
	// read through the same bound.
	typ, initReader, err := conn.NextReader()
	if err != nil {
		return fmt.Errorf("failed to authenticate websocket connection: %w", err)
	}
	if typ != websocket.TextMessage {
		return errors.New("failed to authenticate websocket connection: invalid message type")
	}
	initLine, err := io.ReadAll(io.LimitReader(initReader, webtty.DefaultBufferSize+1))
	if err != nil {
		return fmt.Errorf("failed to authenticate websocket connection: %w", err)
	}
	if len(initLine) > webtty.DefaultBufferSize {
		return errors.New("failed to authenticate websocket connection: message too large")
	}

	var init InitMessage
	err = json.Unmarshal(initLine, &init)
	if err != nil {
		return fmt.Errorf("failed to authenticate websocket connection: %w", err)
	}
	if subtle.ConstantTimeCompare([]byte(init.AuthToken), []byte(server.options.Credential)) != 1 {
		return errors.New("failed to authenticate websocket connection")
	}

	queryPath := "?"
	if server.options.PermitArguments && init.Arguments != "" {
		queryPath = init.Arguments
	}

	query, err := url.Parse(queryPath)
	if err != nil {
		return fmt.Errorf("failed to parse arguments: %w", err)
	}
	params := query.Query()
	clock.Mark("init")

	// Per-connection tmux session (split-view). The client picks a grouped
	// session name (init.Session); we sanitize it and, when tmux mode is on,
	// thread it into BOTH the pty and this connection's layout controller.
	// Empty / absent => the detected base session (services) — single-view path,
	// unchanged. sessionName is "" when tmux mode is off.
	sessionName := ""
	groupSession := "" // the session a new split region is grouped with (InitMessage)
	landSession := ""  // the session the primary attaches on instead of the base (InitMessage)
	landWindow := ""   // the window a split asked to attach on (InitMessage.Window)
	if server.tmuxSession != "" {
		sessionName = sanitizeSessionName(init.Session)
		if sessionName == "" {
			sessionName = server.tmuxSession
		}
		// Inject the chosen name into the pty as an env var (via the header ->
		// HTTP_* env channel localcommand already implements). attach-web.sh
		// reads HTTP_TMUXTOGO_SESSION to join/create the matching grouped session.
		// Only inject for a non-primary (grouped) region; the primary keeps the
		// shared attach so it stays in sync with the ssh console.
		if sessionName != server.tmuxSession {
			if headers == nil {
				headers = map[string][]string{}
			}
			headers["TmuxToGo-Session"] = []string{sessionName}
			// …and, for a new split, the window it starts on (attach-web.sh).
			if w := sanitizeStartWindow(init.Window); w != "" {
				headers["TmuxToGo-Window"] = []string{w}
				if w != "new" {
					landWindow = w
				}
				// A group session that has gone is the attach script's to replace
				// with the base; the controller and the pty's size follow suit.
				if g := sanitizeGroupSession(init.WindowSession); g != "" && tmux.SessionExists(server.tmuxSocket, g) {
					headers["TmuxToGo-Window-Session"] = []string{g}
					groupSession = g
				}
			}
		} else if l := sanitizeGroupSession(init.LandSession); l != "" && l != server.tmuxSession && tmux.SessionExists(server.tmuxSocket, l) &&
			(init.LandWindow == "" || (windowIDPattern.MatchString(init.LandWindow) && tmux.WindowIn(server.tmuxSocket, l, init.LandWindow))) {
			// The primary's landing session (InitMessage.LandSession): attached
			// directly, so the base's window, which it would only pass through, is
			// never shown at another size.
			if headers == nil {
				headers = map[string][]string{}
			}
			headers["TmuxToGo-Land-Session"] = []string{l}
			landSession = l
		}
	}

	// The pty starts at the size the window it will show already has, so its
	// tmux client attaches without resizing (and reflowing) anything; see
	// pkg/tmux/attachsize.go. Without tmux mode it keeps the pty's default.
	var size TermSize
	if server.tmuxSession != "" {
		start := "" // only a split starts on a window of its own (attach-web.sh)
		if sessionName != server.tmuxSession {
			start = sanitizeStartWindow(init.Window)
		}
		if c, r, ok := tmux.AttachSize(server.tmuxSocket, tmux.AttachTargets(sessionName, server.tmuxSession, start, groupSession, landSession)); ok {
			size = TermSize{Cols: c, Rows: r}
		}
	}
	clock.Mark("size")

	var slave Slave
	slave, err = server.factory.New(params, headers, size)
	if err != nil {
		return fmt.Errorf("failed to create backend: %w", err)
	}
	defer slave.Close()
	clock.Mark("pty")

	titleVars := server.titleVariables(
		[]string{"server", "master", "slave"},
		map[string]map[string]interface{}{
			"server": server.options.TitleVariables,
			"master": map[string]interface{}{
				"remote_addr": conn.RemoteAddr(),
			},
			"slave": slave.WindowTitleVariables(),
		},
	)

	titleBuf := new(bytes.Buffer)
	err = server.titleTemplate.Execute(titleBuf, titleVars)
	if err != nil {
		return fmt.Errorf("failed to fill window title template: %w", err)
	}

	opts := []webtty.Option{
		webtty.WithWindowTitle(titleBuf.Bytes()),
	}
	if server.options.PermitWrite {
		opts = append(opts, webtty.WithPermitWrite())
	}
	if server.options.EnableReconnect {
		opts = append(opts, webtty.WithReconnect(server.options.ReconnectTime))
	}
	if server.options.Width > 0 {
		opts = append(opts, webtty.WithFixedColumns(server.options.Width))
	}
	if server.options.Height > 0 {
		opts = append(opts, webtty.WithFixedRows(server.options.Height))
	}
	tty, err := webtty.New(newWSWrapper(conn, webtty.DefaultBufferSize), slave, opts...)
	if err != nil {
		return fmt.Errorf("failed to create webtty: %w", err)
	}

	// Set up a PER-CONNECTION tmux controller targeting this connection's session
	// (grouped region or the shared base). Each connection owns its own controller
	// so its sidebar reflects/controls only its own current window — the crux of
	// the split-view feature. tmux mode is on iff a base session was detected.
	if server.tmuxSession != "" {
		// A split pane (session != the shared base) always views sessions through
		// its own grouped web-* session; groupBase records the logical session it
		// is viewing (drives self-heal + regroup-on-switch). The primary sits
		// directly on the shared base (groupBase = "" => never re-grouped).
		split := sessionName != server.tmuxSession
		groupBase := ""
		if split {
			groupBase = server.tmuxSession
			// A split started on a window of another session is grouped with
			// that session (attach-web.sh), and views it.
			if groupSession != "" {
				groupBase = groupSession
			}
		}
		ctrl, err := tmux.NewController(sessionName, server.tmuxSocket, split, groupBase)
		if err != nil {
			log.Printf("Warning: failed to create tmux controller for %q: %v", sessionName, err)
		} else if err := func() error {
			// Give the controller the pane's EXACT client identity — the pty's
			// slave tty AND the exec'd tmux client's pid — so client-scoped tmux
			// commands and client-row lookups target this pane's client and
			// nothing else. The pid disambiguates when a host-side client shares
			// our tty STRING across pid namespaces (a bare/collided switch-client
			// historically dragged the ssh console, or switched nothing while
			// the layout claimed otherwise).
			ttyName, pid := "", 0
			if t, ok := slave.(interface{ TtyName() string }); ok {
				ttyName = t.TtyName()
			}
			if p, ok := slave.(interface{ Pid() int }); ok {
				pid = p.Pid()
			}
			ctrl.SetClient(ttyName, pid)
			// A connection asked to land somewhere: its first layout says where its
			// client really is, so the page can tell a direct landing from a miss.
			if landSession != "" || landWindow != "" {
				ctrl.AwaitClient()
			}
			ctrl.SetStateProfile(sanitizeProfileKey(init.Profile), sanitizeProfileKey(init.ProfileSeed))
			// The defaults go in before the initial layout is read (StartWith),
			// so it already has the status line's effect on pane heights and
			// the first push needs no second refresh.
			clock.Mark("setup")
			return ctrl.StartWithClock(clock, func() {
				// Hide tmux's own status line, unless the user has told tmuxtogo
				// they want it (see pkg/tmux/settings.go). Gated on -w for the
				// same reason every other mutation is: a read-only server
				// watches, it does not rearrange the tmux server it is watching.
				if server.options.PermitWrite {
					ctrl.ApplyStatusDefault()
					// …and let a program inside a pane reach the BROWSER's
					// clipboard with OSC 52, which stock tmux drops. Same
					// default-not-policy rules; the long why is in
					// pkg/tmux/settings.go.
					ctrl.ApplyClipboardDefault()
				}
			})
		}(); err != nil {
			log.Printf("Warning: failed to start tmux controller for %q: %v", sessionName, err)
		} else {
			defer ctrl.Stop()
			tty.SetTmuxController(ctrl)
			// Hand this connection the ONE server-global capture store (shared by
			// pointer across all connections) so Exposé / optimistic paint read a
			// single deduped capture per window.
			tty.SetCaptureProvider(server.captureStore)
			// Watch for layout changes and send updates for THIS session.
			// The watcher gets a PER-CONNECTION context, not ctx (server lifetime):
			// on the server ctx every disconnect would leave the goroutine polling
			// — and, via selfHeal/regroupOnto, MUTATING tmux — forever, forking
			// half a dozen tmux commands per tick on behalf of a dead connection.
			//
			// It starts once the first layout is out (SetAfterInit): its control
			// client attach and first refresh used to run beside the first
			// layout's own and slow it. Nothing is lost in between: the watcher
			// refreshes as its control client attaches, which covers every change
			// since the initial layout was read, and tmux notifies it of the rest.
			connCtx, cancelConn := context.WithCancel(ctx)
			defer cancelConn()
			tty.SetAfterInit(func() {
				clock.Mark("send")
				askSession := landSession
				if landWindow != "" {
					askSession = groupSession
				}
				if note := tmux.LandNote(askSession, landWindow, ctrl.GetLayout()); note != "" {
					log.Printf("connect: first layout after %s; %s", clock, note)
				} else {
					log.Printf("connect: first layout after %s", clock)
				}
				go server.handleTmuxEvents(connCtx, tty, ctrl)
			})
		}
	}

	err = tty.Run(ctx)

	return err
}

// handleTmuxEvents keeps this connection's layout current and sends its client
// what changed. Refreshes follow tmux's own control-mode notifications, with a
// slow safety refresh (pkg/tmux/events.go); TMUXTOGO_LAYOUT_EVENTS=0 restores the
// fixed 500 ms poll, which is also what runs while no control client can attach.
func (server *Server) handleTmuxEvents(ctx context.Context, tty *webtty.WebTTY, ctrl *tmux.Controller) {
	if ctrl == nil {
		return
	}
	w := tmux.NewLayoutWatcher(ctrl, func() {
		// Sends only what changed since this client's last layout: the whole
		// layout, just the activity clocks that moved, or nothing.
		if err := tty.SendTmuxLayoutChanges(); err != nil {
			log.Printf("Failed to send tmux layout: %v", err)
		}
		// The client's view of its window rode the same refresh.
		if err := tty.SendTmuxViewChanges(false); err != nil {
			log.Printf("Failed to send tmux view: %v", err)
		}
	})
	if os.Getenv("TMUXTOGO_LAYOUT_EVENTS") == "0" {
		w.DisableEvents()
	}
	w.Run(ctx)
}

func (server *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	indexVars, err := server.indexVariables(r)
	if err != nil {
		http.Error(w, "Internal Server Error", 500)
		return
	}

	indexBuf := new(bytes.Buffer)
	err = server.indexTemplate.Execute(indexBuf, indexVars)
	if err != nil {
		http.Error(w, "Internal Server Error", 500)
		return
	}

	// Never serve a stale page after a rebuild (see noStore rationale).
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	w.Write(indexBuf.Bytes())
}

func (server *Server) handleManifest(w http.ResponseWriter, r *http.Request) {
	indexVars, err := server.indexVariables(r)
	if err != nil {
		http.Error(w, "Internal Server Error", 500)
		return
	}

	indexBuf := new(bytes.Buffer)
	err = server.manifestTemplate.Execute(indexBuf, indexVars)
	if err != nil {
		http.Error(w, "Internal Server Error", 500)
		return
	}

	w.Write(indexBuf.Bytes())
}

func (server *Server) indexVariables(r *http.Request) (map[string]interface{}, error) {
	titleVars := server.titleVariables(
		[]string{"server", "master"},
		map[string]map[string]interface{}{
			"server": server.options.TitleVariables,
			"master": map[string]interface{}{
				"remote_addr": r.RemoteAddr,
			},
		},
	)

	titleBuf := new(bytes.Buffer)
	err := server.titleTemplate.Execute(titleBuf, titleVars)
	if err != nil {
		return nil, err
	}

	// The build's cached asset path (assets.go), "./" when there is none.
	assets := "./"
	if server.assets != "" {
		assets = "./" + server.assets
	}
	indexVars := map[string]interface{}{
		"title":  titleBuf.String(),
		"assets": assets,
		// config.js and auth_token.js, inline (configScript). template.JS: the text is
		// JS already, every value in it quoted by jsQuote.
		"config": template.JS(server.authTokenScript() + "\n" + server.configScript()),
	}
	return indexVars, err
}

func (server *Server) handleAuthToken(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/javascript")
	w.Header().Set("Cache-Control", "no-store")
	w.Write([]byte(server.authTokenScript()))
}

// authTokenScript is auth_token.js: the socket's sign-in, behind the page's own auth.
func (server *Server) authTokenScript() string {
	return "var gotty_auth_token = " + jsQuote(server.options.Credential) + ";"
}

// jsQuote writes s as a single-quoted JS string that is also safe inside an HTML
// <script> element (the index inlines config.js): quotes, backslashes, line ends and
// < > & are escaped, so no value can end the string or the element. A plain value (a
// base64url token, a commit hash, digits) comes out as it went in, between quotes.
func jsQuote(s string) string {
	var b strings.Builder
	b.WriteByte('\'')
	for _, c := range s {
		switch c {
		case '\\', '\'', '"':
			b.WriteByte('\\')
			b.WriteRune(c)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '<', '>', '&', '\u2028', '\u2029':
			fmt.Fprintf(&b, `\u%04x`, c)
		default:
			b.WriteRune(c)
		}
	}
	b.WriteByte('\'')
	return b.String()
}

// Build identity, stamped at build time via -ldflags (Makefile BUILD_OPTIONS, fed
// the git short-hash + the commit's timestamp; launch.sh passes the host commit as
// a build-arg). Surfaced to the UI so the toolbar can show which build is running.
//
// BuildTime is the COMMIT's committer time, not the moment the compiler ran —
// deliberately, so that a commit determines the binary byte for byte (see the
// reproducibility notes in the Makefile). It identifies the source at least as
// well for "which build is this?", and unlike a wall clock it is the same on
// every machine that builds it.
var (
	BuildCommit = "dev"
	BuildTime   = ""
)

func (server *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/javascript")
	// no-store so a rebuild's new build id is never served from cache.
	w.Header().Set("Cache-Control", "no-store")
	w.Write([]byte(server.configScript()))
}

// configScript is config.js. The index carries the same text inline, with
// auth_token.js (indexVariables "config"): two blocking scripts the page waited on
// before its code could run were two more round trips on every load, ~2 x 250 ms
// through the phone's tunnel on cellular. The two files are still served for a
// custom index (--index) that names them.
func (server *Server) configScript() string {
	// tmuxtogo_webgl seeds the renderer preference for a client that has never
	// expressed one. It is a default, not an override: a stored preference in
	// the shared tmux UI state wins. Before this the --enable-webgl flag was
	// read by nothing, so it advertised a setting it could not deliver.
	webgl := "false"
	if server.options.EnableWebGL {
		webgl = "true"
	}
	lines := []string{
		"var gotty_term = 'xterm';",
		"var gotty_ws_query_args = " + jsQuote(server.options.WSQueryArgs) + ";",
		"var tmuxtogo_build = " + jsQuote(BuildCommit) + ";",
		"var tmuxtogo_built = " + jsQuote(BuildTime) + ";",
		"var tmuxtogo_webgl = " + webgl + ";",
		// tmuxtogo_instance names THIS tmuxtogo server among the several that can front
		// one tmux server (tmuxtogo-launch runs one per port). The shared @ttg_state blob
		// keys per-instance UI settings by it — today the preview bar's thickness.
		"var tmuxtogo_instance = " + jsQuote(instanceID(server.options.Port)) + ";",
		// tmuxtogo_launch_token is the launcher socket's sign-in (tmuxtogo-launch's
		// <prefix>__launch, README § Launcher socket), derived from the launch key;
		// '' without --launcher-auth. config.js is behind the session cookie then,
		// so only a signed-in page reads it. base64url: nothing to escape.
		"var tmuxtogo_launch_token = " + jsQuote(server.launchToken()) + ";",
	}
	return strings.Join(lines, "\n")
}

// launchToken is the launch key's page socket token, or "" without one.
func (server *Server) launchToken() string {
	if !server.options.LauncherAuth || server.options.LaunchKey == nil {
		return ""
	}
	return server.options.LaunchKey.PageSocketToken()
}

// instanceID is the per-instance key served as tmuxtogo_instance: the listen port,
// reduced to digits so it can never break out of the JS string it is written into.
// The port, not the base path, because --random-url makes the path change on every
// launch and the setting it keys should survive a restart.
func instanceID(port string) string {
	var b strings.Builder
	for _, r := range port {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// titleVariables merges maps in a specified order.
// varUnits are name-keyed maps, whose names will be iterated using order.
func (server *Server) titleVariables(order []string, varUnits map[string]map[string]interface{}) map[string]interface{} {
	titleVars := map[string]interface{}{}

	for _, name := range order {
		vars, ok := varUnits[name]
		if !ok {
			panic("title variable name error")
		}
		for key, val := range vars {
			titleVars[key] = val
		}
	}

	// safe net for conflicted keys
	for _, name := range order {
		titleVars[name] = varUnits[name]
	}

	return titleVars
}
