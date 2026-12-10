package launch

// The launcher socket and the desktop's rung 4, "page-sockets" (item 225;
// plan-desktop-page-recovery-225.md in tmuxtogo-ios; the wire format is README
// § Launcher socket).
//
// A browser page served through tmuxtogo-launch opens one WebSocket to the
// launcher itself, `<url prefix>__launch`, which the front routes here instead
// of down the tunnel (front.go). It ends at the launcher, not tmuxtogo, so it
// survives the tunnel's loss: the page hears the ladder while rungs 2–3 are
// down. Over it the page becomes the ladder's rung 4: the ladder checks rungs
// 1–3 and then the pages' terminal sockets, and reopens them as rung 4's
// rebuild, so a page whose reopen fails backs off on the ladder's one back-off
// instead of a timer of its own.
//
//   - Check: every registered page is asked check(run) and must answer ok. No
//     pages pass (a launcher with no browser open still reaches running). A
//     page that does not answer in time (a frozen or discarded tab) is
//     dropped from the registry and its socket closed; it does not fail the
//     rung. When it thaws its launcher socket has ended, so it falls back to
//     recovering on its own and probes the launcher again.
//   - Rebuild: reconnect(run) to the pages whose check failed in this run (all
//     of them when the run never checked this rung: a lower rung was rebuilt
//     under them). One page answering not-ok fails the rebuild, and the
//     ladder backs off.
//   - Events: a page's socketClosed is ladder socket-closed tagged with this
//     rung (so a run rebuilding it absorbs it); retry is the ladder's retry;
//     a page registering knocks like a browser connection (kickNow, with the
//     kickGap rule in back-off).
//
// Only tmuxtogo-launch turns this on (Deps.PageSockets), and never with a
// front-end ladder (Deps.Ladder: the iPhone app's own page rungs 4–6): there
// the supervisor has no hub, the front routes nothing here, and a request for
// `__launch` goes down the tunnel to tmuxtogo like any other (which answers it
// with the index page, so a page there never sees a hello).
//
// Who may open it: the request's Host and Origin must name the front's own
// address (127.0.0.1:<port> or localhost:<port>, the rule tmuxtogo applies to
// its terminal socket), and it must carry the launch key's page socket token
// (`?t=`, launchauth.Key.PageSocketToken), which tmuxtogo serves in config.js
// to signed-in pages only. A cross-site page can neither pass the Origin check
// nor read the token.
//
// The only timers are bounds on operations: each page's answer is awaited at
// most the rung's own deadline less pageWaitMargin, and each write at most
// pageWriteWait. Nothing here starts anything on a schedule.

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

const (
	// launchPath is the launcher socket's path under the URL prefix.
	launchPath = "__launch"
	// pageWaitMargin: a page's answer is awaited at most the rung's deadline
	// less this, so the rung answers (and drops a silent page) before the
	// ladder's own deadline fails it.
	pageWaitMargin = 500 * time.Millisecond
	// pageAnswerMargin: the deadline sent to the page is the wait less this,
	// so its answer arrives inside the wait.
	pageAnswerMargin = 500 * time.Millisecond
	// pageWriteWait bounds one message's write to a page.
	pageWriteWait = 2 * time.Second
	// pageQueue is how many messages a page may have unsent; a page that falls
	// that far behind is not reading (frozen) and is dropped.
	pageQueue = 64
	// pageReadLimit bounds one message from a page.
	pageReadLimit = 64 << 10
	// launcherSocketVersion is hello's "ladder" field: the wire format's version.
	launcherSocketVersion = 1
)

// pageHub is the registry of pages on the launcher socket and the rung over
// them.
type pageHub struct {
	token  string // the page socket token; "" refuses every page
	port   int    // the front's port, for the Host and Origin check
	prefix string // the URL path prefix ("/tmux/main@host/")
	out    io.Writer

	// launch and ws are the request-line starts the front routes on (front.go
	// route): the prefix as configured and as escaped.
	launch, ws [][]byte

	// Waits for a page's answer; zero: the rung's deadline less pageWaitMargin.
	checkWait, rebuildWait time.Duration

	events chan ladder.Event // socket-closed, retry: the supervisor reads them
	conns  chan net.Conn     // the front's hand-off to the HTTP server
	stop   chan struct{}     // closed by close
	srv    *http.Server

	mu     sync.Mutex
	pages  map[string]*pageConn
	failed map[ladder.RunID][]string // pages whose check failed, for this run's rebuild
	names  []string                  // every rung's name, for state messages
	rung   int                       // this rung's number
	kick   func()                    // a page registered
	last   []byte                    // the last state message, sent to a page on register
	closed bool
}

func newPageHub(token string, port int, prefix string, out io.Writer) *pageHub {
	if out == nil {
		out = io.Discard
	}
	h := &pageHub{token: token, port: port, prefix: prefix, out: out,
		events: make(chan ladder.Event, 16), conns: make(chan net.Conn),
		stop: make(chan struct{}), pages: map[string]*pageConn{}, failed: map[ladder.RunID][]string{}}
	prefixes := []string{prefix}
	if esc := (&url.URL{Path: prefix}).EscapedPath(); esc != prefix {
		prefixes = append(prefixes, esc)
	}
	for _, p := range prefixes {
		h.launch = append(h.launch, []byte("GET "+p+launchPath))
		h.ws = append(h.ws, []byte("GET "+p+"ws?"))
	}
	h.srv = &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second, ErrorLog: log.New(io.Discard, "", 0)}
	return h
}

// start serves the launcher socket's HTTP until close.
func (h *pageHub) start() {
	go func() { _ = h.srv.Serve(hubListener{h}) }()
}

// bind gives the hub its place in the ladder: every rung's name, its own
// number, and the knock a page registering makes.
func (h *pageHub) bind(names []string, rung int, kick func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.names, h.rung, h.kick = names, rung, kick
}

// close ends the HTTP server and drops every page.
func (h *pageHub) close() {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	h.closed = true
	close(h.stop)
	pages := h.list()
	h.mu.Unlock()
	h.srv.Close()
	for _, p := range pages {
		h.drop(p)
	}
}

// serve hands a connection the front routed here to the HTTP server.
func (h *pageHub) serve(c net.Conn) {
	select {
	case h.conns <- c:
	case <-h.stop:
		c.Close()
	}
}

// hubListener is the HTTP server's listener: the connections the front hands
// over.
type hubListener struct{ h *pageHub }

func (l hubListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.h.conns:
		return c, nil
	case <-l.h.stop:
		return nil, net.ErrClosed
	}
}
func (l hubListener) Close() error   { return nil }
func (l hubListener) Addr() net.Addr { return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)} }

// frontRoute is where the front sends a connection.
type frontRoute int

const (
	routeMore   frontRoute = iota // undecided: read more of the request line
	routePipe                     // down the tunnel, and knock (as before)
	routeQuiet                    // down the tunnel without a knock: a registered page's terminal socket
	routeLaunch                   // the launcher socket: served here
)

// route decides from the first bytes of a connection. Only a start that could
// still be `GET <prefix>__launch` or `GET <prefix>ws?` is undecided; every
// other connection is decided by its first bytes. A nil hub (no launcher
// socket: the app's launcher, adopt mode, local mode) pipes everything.
func (h *pageHub) route(b []byte) frontRoute {
	if h == nil {
		return routePipe
	}
	more := false
	for _, p := range h.launch {
		switch {
		case bytes.HasPrefix(b, p):
			if len(b) == len(p) {
				more = true
				continue
			}
			if c := b[len(p)]; c == ' ' || c == '?' {
				return routeLaunch
			}
		case bytes.HasPrefix(p, b):
			more = true
		}
	}
	for _, p := range h.ws {
		switch {
		case bytes.HasPrefix(b, p):
			rest := b[len(p):]
			end := bytes.IndexAny(rest, " \r\n")
			if end < 0 {
				more = true
				continue
			}
			if q, err := url.ParseQuery(string(rest[:end])); err == nil {
				if id := q.Get("lp"); id != "" && h.registered(id) {
					return routeQuiet
				}
			}
			return routePipe
		case bytes.HasPrefix(p, b):
			more = true
		}
	}
	if more {
		return routeMore
	}
	return routePipe
}

func (h *pageHub) registered(id string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	_, ok := h.pages[id]
	return ok
}

// allowed says why a launcher socket request is refused ("" when it is not).
func (h *pageHub) allowed(r *http.Request) string {
	hosts := []string{fmt.Sprintf("127.0.0.1:%d", h.port), fmt.Sprintf("localhost:%d", h.port)}
	okHost, okOrigin := false, false
	origin := r.Header.Get("Origin")
	for _, a := range hosts {
		okHost = okHost || strings.EqualFold(r.Host, a)
		okOrigin = okOrigin || strings.EqualFold(origin, "http://"+a)
	}
	switch {
	case !okHost:
		return "host"
	case !okOrigin:
		return "origin"
	case h.token == "" || subtle.ConstantTimeCompare([]byte(r.URL.Query().Get("t")), []byte(h.token)) != 1:
		return "sign-in"
	}
	return ""
}

// ServeHTTP is the launcher socket's handshake.
func (h *pageHub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !strings.HasSuffix(r.URL.Path, "/"+launchPath) {
		http.NotFound(w, r)
		return
	}
	if why := h.allowed(r); why != "" {
		http.Error(w, "launcher socket refused ("+why+")", http.StatusForbidden)
		return
	}
	ws, err := wsAccept(w, r, pageReadLimit)
	if err != nil {
		return // wsAccept answered already
	}
	h.register(ws)
}

// pageConn is one page on the launcher socket.
type pageConn struct {
	id   string
	ws   *wsConn
	send chan []byte
	done chan struct{}
	once sync.Once

	mu    sync.Mutex
	waits map[pageWaitKey]chan pageAnswer
}

type pageWaitKey struct {
	kind string // "check" or "reconnect"
	run  ladder.RunID
}

type pageAnswer struct {
	ok     bool
	detail string
}

// pageMsg is any message on the launcher socket (README § Launcher socket).
type pageMsg struct {
	Type string `json:"type"`

	// down: hello
	Launcher string `json:"launcher,omitempty"`
	Ladder   int    `json:"ladder,omitempty"`
	Page     string `json:"page,omitempty"`

	// down: check, reconnect; up: checkResult, reconnectResult
	RunID      ladder.RunID `json:"runId,omitempty"`
	DeadlineMs int64        `json:"deadlineMs,omitempty"`
	OK         *bool        `json:"ok,omitempty"`
	Detail     string       `json:"detail,omitempty"`
	Sockets    []struct {
		Unit   int    `json:"unit"`
		OK     bool   `json:"ok"`
		Reason string `json:"reason,omitempty"`
	} `json:"sockets,omitempty"`

	// up: socketClosed
	Unit    *int `json:"unit,omitempty"`
	Primary bool `json:"primary,omitempty"`
	Mute    bool `json:"mute,omitempty"`
}

// stateMsg is the ladder state as pages see it.
type stateMsg struct {
	Type      string       `json:"type"`
	Run       ladder.RunID `json:"run"`
	Reason    string       `json:"reason"`
	Phase     string       `json:"phase"`
	Rung      int          `json:"rung"`
	RungName  string       `json:"rungName"`
	Verified  int          `json:"verified"`
	Rungs     int          `json:"rungs"`
	BackoffMs int64        `json:"backoffMs"`
	Failures  int          `json:"failures"`
	Cover     struct {
		Up   bool   `json:"up"`
		Text string `json:"text"`
	} `json:"cover"`
}

func newPageID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("p%d", time.Now().UnixNano())
	}
	return "p" + hex.EncodeToString(b[:])
}

// register adds a page: hello, the ladder's last state, then its reader and
// writer; then it knocks.
func (h *pageHub) register(ws *wsConn) {
	p := &pageConn{id: newPageID(), ws: ws, send: make(chan []byte, pageQueue), done: make(chan struct{}),
		waits: map[pageWaitKey]chan pageAnswer{}}
	hello, _ := json.Marshal(pageMsg{Type: "hello", Launcher: "tmuxtogo-launch", Ladder: launcherSocketVersion, Page: p.id})
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		ws.Close()
		return
	}
	h.pages[p.id] = p
	p.send <- hello
	if h.last != nil {
		p.send <- h.last
	}
	kick := h.kick
	h.mu.Unlock()
	go h.write(p)
	go h.read(p)
	if kick != nil {
		kick()
	}
}

// drop unregisters p and closes its socket, once.
func (h *pageHub) drop(p *pageConn) {
	p.once.Do(func() {
		h.mu.Lock()
		if h.pages[p.id] == p {
			delete(h.pages, p.id)
		}
		h.mu.Unlock()
		close(p.done)
		p.ws.Close()
	})
}

// list is every registered page (h.mu held).
func (h *pageHub) list() []*pageConn {
	out := make([]*pageConn, 0, len(h.pages))
	for _, p := range h.pages {
		out = append(out, p)
	}
	return out
}

func (h *pageHub) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.pages)
}

// post queues msg for p; a page whose queue is full is not reading and is
// dropped.
func (h *pageHub) post(p *pageConn, msg []byte) {
	select {
	case <-p.done:
	case p.send <- msg:
	default:
		h.drop(p)
	}
}

func (h *pageHub) write(p *pageConn) {
	for {
		select {
		case <-p.done:
			return
		case msg := <-p.send:
			if err := p.ws.WriteText(msg, time.Now().Add(pageWriteWait)); err != nil {
				h.drop(p)
				return
			}
		}
	}
}

func (h *pageHub) read(p *pageConn) {
	defer h.drop(p)
	for {
		data, err := p.ws.ReadMessage()
		if err != nil {
			return
		}
		var m pageMsg
		if json.Unmarshal(data, &m) != nil {
			continue // not ours to judge; the page's next message may be fine
		}
		switch m.Type {
		case "checkResult", "reconnectResult":
			kind := strings.TrimSuffix(m.Type, "Result")
			a := pageAnswer{ok: m.OK != nil && *m.OK, detail: m.Detail}
			if !a.ok && a.detail == "" {
				a.detail = socketsDetail(&m)
			}
			p.mu.Lock()
			ch := p.waits[pageWaitKey{kind, m.RunID}]
			p.mu.Unlock()
			if ch != nil {
				select {
				case ch <- a:
				default: // answered twice: the first counts
				}
			} // else late (its run has moved on) or never asked: dropped
		case "socketClosed":
			detail := "page " + p.id
			if m.Unit != nil {
				detail += fmt.Sprintf(" socket %d", *m.Unit)
			}
			if m.Mute {
				detail += " mute"
			}
			h.mu.Lock()
			rung := h.rung
			h.mu.Unlock()
			h.event(ladder.Event{Kind: ladder.EventSocketClosed, Rung: rung, Detail: detail})
		case "retry":
			h.event(ladder.Event{Kind: ladder.EventRetry, Detail: "page " + p.id})
		}
	}
}

// socketsDetail words a not-ok answer from its sockets list.
func socketsDetail(m *pageMsg) string {
	var bad []string
	for _, s := range m.Sockets {
		if !s.OK {
			r := s.Reason
			if r == "" {
				r = "not ok"
			}
			bad = append(bad, fmt.Sprintf("socket %d %s", s.Unit, r))
		}
	}
	if len(bad) == 0 {
		return "not ok"
	}
	return strings.Join(bad, ", ")
}

func (h *pageHub) event(ev ladder.Event) {
	select {
	case h.events <- ev:
	case <-h.stop:
	}
}

// state sends a ladder state to every page, and keeps it for pages that
// register later. It never blocks (LadderHost.State's rule).
func (h *pageHub) state(st ladder.State) {
	m := stateMsg{Type: "state", Run: st.Run, Reason: string(st.Reason), Phase: st.Phase.String(), Rung: st.Rung,
		Verified: st.Verified, Rungs: st.Rungs, BackoffMs: st.Backoff.Milliseconds(), Failures: st.Failures}
	m.Cover.Up, m.Cover.Text = st.Cover.Up, st.Cover.Text
	h.mu.Lock()
	if st.Rung > 0 && st.Rung <= len(h.names) {
		m.RungName = h.names[st.Rung-1]
	}
	data, _ := json.Marshal(m)
	h.last = data
	pages := h.list()
	h.mu.Unlock()
	for _, p := range pages {
		h.post(p, data)
	}
}

// pageOutcome is one page's part in an operation.
type pageOutcome int

const (
	pageOK     pageOutcome = iota
	pageFailed             // answered not ok
	pageSilent             // no answer in time: dropped
	pageGone               // its socket ended meanwhile
)

// ask sends kind (check or reconnect) for run to each page and waits up to
// wait for every answer. A silent page is dropped. It returns ctx's error when
// the run ends first.
func (h *pageHub) ask(ctx context.Context, kind string, run ladder.RunID, wait time.Duration, pages []*pageConn) (map[*pageConn]pageOutcome, map[*pageConn]string, error) {
	deadline := wait - pageAnswerMargin
	if deadline <= 0 {
		deadline = wait / 2 // a wait shorter than the margin (tests)
	}
	msg, _ := json.Marshal(pageMsg{Type: kind, RunID: run, DeadlineMs: deadline.Milliseconds()})
	type res struct {
		p      *pageConn
		o      pageOutcome
		detail string
	}
	results := make(chan res, len(pages))
	parent := ctx
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	for _, p := range pages {
		k := pageWaitKey{kind, run}
		ch := make(chan pageAnswer, 1)
		p.mu.Lock()
		p.waits[k] = ch
		p.mu.Unlock()
		h.post(p, msg)
		go func(p *pageConn) {
			defer func() { p.mu.Lock(); delete(p.waits, k); p.mu.Unlock() }()
			t := time.NewTimer(wait) // a bound on this answer, not a reason to start anything
			defer t.Stop()
			select {
			case a := <-ch:
				if a.ok {
					results <- res{p, pageOK, ""}
				} else {
					results <- res{p, pageFailed, a.detail}
				}
			case <-p.done:
				results <- res{p, pageGone, ""}
			case <-t.C:
				results <- res{p, pageSilent, ""}
			case <-ctx.Done():
				results <- res{p, pageGone, ""}
			}
		}(p)
	}
	outcomes := map[*pageConn]pageOutcome{}
	details := map[*pageConn]string{}
	for range pages {
		r := <-results
		outcomes[r.p], details[r.p] = r.o, r.detail
	}
	if parent.Err() != nil {
		return nil, nil, context.Cause(parent) // the run ended: not a verdict on any page
	}
	for p, o := range outcomes {
		if o == pageSilent {
			fmt.Fprintf(h.out, "\ra browser page did not answer (%s); dropped from the launcher until it reconnects\n", kind)
			h.drop(p)
		}
	}
	return outcomes, details, nil
}

func (h *pageHub) waitFor(op ladder.Op) time.Duration {
	spec := ladder.PageSockets()
	if op == ladder.OpRebuild {
		if h.rebuildWait > 0 {
			return h.rebuildWait
		}
		return spec.RebuildDeadline - pageWaitMargin
	}
	if h.checkWait > 0 {
		return h.checkWait
	}
	return spec.CheckDeadline - pageWaitMargin
}

// check is rung 4's check: every page answers ok, or the rung fails; no pages
// pass, and a silent page is dropped rather than failing it.
func (h *pageHub) check(ctx context.Context, run ladder.RunID) error {
	h.mu.Lock()
	pages := h.list()
	h.mu.Unlock()
	var failed []string
	var why []string
	if len(pages) > 0 {
		outcomes, details, err := h.ask(ctx, "check", run, h.waitFor(ladder.OpCheck), pages)
		if err != nil {
			return err
		}
		for p, o := range outcomes {
			if o == pageFailed {
				failed = append(failed, p.id)
				why = append(why, details[p])
			}
		}
	}
	h.mu.Lock()
	h.failed = map[ladder.RunID][]string{run: failed} // only the latest run's
	h.mu.Unlock()
	if len(failed) > 0 {
		return fmt.Errorf("%d of %d pages not ok: %s", len(failed), len(pages), strings.Join(why, "; "))
	}
	return nil
}

// rebuild is rung 4's rebuild: the pages whose check failed in this run (or
// every page, when the run never checked this rung) reopen their sockets.
func (h *pageHub) rebuild(ctx context.Context, run ladder.RunID) error {
	h.mu.Lock()
	var pages []*pageConn
	if ids, checked := h.failed[run]; checked {
		for _, id := range ids {
			if p := h.pages[id]; p != nil {
				pages = append(pages, p)
			}
		}
	} else {
		pages = h.list()
	}
	h.mu.Unlock()
	if len(pages) == 0 {
		return nil
	}
	outcomes, details, err := h.ask(ctx, "reconnect", run, h.waitFor(ladder.OpRebuild), pages)
	if err != nil {
		return err
	}
	var why []string
	for p, o := range outcomes {
		if o == pageFailed {
			why = append(why, details[p])
		}
	}
	if len(why) > 0 {
		return fmt.Errorf("%d of %d pages did not reconnect: %s", len(why), len(pages), strings.Join(why, "; "))
	}
	return nil
}

// pageSocketsRung is the desktop's rung 4 over the hub.
type pageSocketsRung struct{ h *pageHub }

func (r pageSocketsRung) Spec() ladder.Spec { return ladder.PageSockets() }
func (r pageSocketsRung) Check(ctx context.Context, run ladder.RunID) error {
	return r.h.check(ctx, run)
}
func (r pageSocketsRung) Rebuild(ctx context.Context, run ladder.RunID) error {
	return r.h.rebuild(ctx, run)
}
