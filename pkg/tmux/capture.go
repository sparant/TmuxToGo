package tmux

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"strconv"
	"strings"
	"sync"
	"time"
)

// CaptureFreshnessTTL is the coalescing window: a capture whose CapturedAt is
// younger than this is reused instead of re-forking tmux. Multiple TerminalUnit
// connections / overlapping UI triggers (Exposé + sidebar poll) therefore do not
// stampede the socket. `force=true` bypasses it.
const CaptureFreshnessTTL = 500 * time.Millisecond

// MaxCleanReuse bounds how long a screen may be carried forward on tmux's word
// that the window printed nothing (see clean) before it is captured for real
// again. The activity check is exact for output; this is the net under the few
// ways a screen changes without any (`send-keys -R` resetting a terminal, a
// wall clock stepped back onto the very second of the last output).
const MaxCleanReuse = 10 * time.Second

// Skipping work for windows that have not changed
//
// Two separate savings, each correct on its own terms.
//
// 1. tmux need not capture a window that printed nothing. tmux stamps
// window_activity (gettimeofday) and applies the bytes to the pane's screen in
// one function, input_parse_buffer, and runs single-threaded: list-windows and
// capture-pane see both or neither. Each cached screen carries knownAt, an
// instant by which it reflected every output, and holds this invariant:
//
//	every output not on the cached screen happened at or after knownAt.
//
// knownAt is read from the clock BEFORE tmux is asked anything (`asked`), so
// both ways of setting it keep the invariant: a capture taken after asked
// shows everything before asked; and a window found clean (below) printed
// nothing between the old knownAt and this listing, so asked is still covered.
// Then any output the cached screen misses has activity >= floor(knownAt), and
// clean demands activity < floor(knownAt): it cannot pass. Whole seconds are
// why the comparison is strict — a capture at 10.2s does not vouch for output
// at 10.7s, both "10". The activity must also equal what it was at the capture,
// which catches output stamped by a clock that was stepped backwards.
// MaxCleanReuse is the net under both.
//
// 2. A screen the browser already holds need not be sent again. The browser
// names the hashes it holds in each request, and a screen with that hash goes
// back as Same, without its data. The server keeps no record of what any
// browser has, so nothing can drift: every request restates it, and a browser
// whose cache moved on meanwhile ignores the Same (its hash no longer matches)
// and gets the full screen on its next request.
//
// Gen orders the calls: each takes the next one together with `asked`, under
// one lock, so gen order is the real order of the asked instants, whatever the
// wall clock does. The store never replaces a screen with one from an earlier
// call, and a browser drops a reply carrying an older gen than it holds —
// replies to requests sent over different sockets can arrive out of order.
// Gens restart with the process, which Epoch names.

// CaptureEntry is a color-preserving snapshot of ONE window's active pane AS SEEN
// FROM one session (a "placement"). A window linked into several real sessions
// produces one entry per session — same screen, but each carrying that session's
// name and the window's index WITHIN it. Ephemeral web-* grouped shadows collapse
// onto their base, so a split's grouped sessions add no extra entries.
type CaptureEntry struct {
	WindowID    string
	SessionName string // the placement's session (a real session, not a web-* shadow)
	Index       int
	Name        string
	Cols        int
	Rows        int
	// CapturedAt is knownAt: the screen reflects every output before it (see
	// above). A capture, or a check that found the window unchanged, moves it.
	CapturedAt time.Time
	ANSI       []byte // raw SGR-annotated screen, lines joined by \r\n
	Gen        uint64 // the call that captured or checked it; see above

	// What the screen was captured from, for clean: the pane and its process,
	// its size and mode, the window's activity just before the capture, and
	// when the capture itself (not a check) ran.
	pane       paneIdentity
	activity   int64
	capturedAt time.Time
}

// paneIdentity is what makes a cached screen a candidate for the window's
// screen at all: a different active pane, a respawned process, a resize or a
// mode change is a different screen, whatever the activity says.
type paneIdentity struct {
	id     string
	pid    string
	cols   int
	rows   int
	inMode string
}

// CaptureWire is the JSON-marshalable shape sent to the client (ANSI as base64).
type CaptureWire struct {
	WindowID    string `json:"windowId"`
	SessionName string `json:"sessionName"`
	Index       int    `json:"index"`
	Name        string `json:"name"`
	Cols        int    `json:"cols"`
	Rows        int    `json:"rows"`
	CapturedAt  int64  `json:"capturedAt"` // unix seconds
	Data        string `json:"data"`       // base64 of ANSI; empty when Same
	Hash        string `json:"hash"`       // see ScreenHash
	Same        bool   `json:"same,omitempty"`
	Gen         uint64 `json:"gen"`
}

// Wire converts an entry to its client-facing form.
func (e CaptureEntry) Wire() CaptureWire {
	return CaptureWire{
		WindowID:    e.WindowID,
		SessionName: e.SessionName,
		Index:       e.Index,
		Name:        e.Name,
		Cols:        e.Cols,
		Rows:        e.Rows,
		CapturedAt:  e.CapturedAt.Unix(),
		Data:        base64.StdEncoding.EncodeToString(e.ANSI),
		Hash:        e.ScreenHash(),
		Gen:         e.Gen,
	}
}

// WireUnless is Wire without the screen when have, the hash the browser holds
// for this window, is already this screen's.
func (e CaptureEntry) WireUnless(have string) CaptureWire {
	w := e.Wire()
	if have != "" && have == w.Hash {
		w.Data, w.Same = "", true
	}
	return w
}

// ScreenHash fingerprints what a browser draws from an entry: its size and its
// screen. 128 bits of SHA-256, so two different screens never share one.
func (e CaptureEntry) ScreenHash() string {
	h := sha256.New()
	h.Write([]byte(strconv.Itoa(e.Cols) + "x" + strconv.Itoa(e.Rows) + "\x00"))
	h.Write(e.ANSI)
	return hex.EncodeToString(h.Sum(nil)[:16])
}

// WindowInfo is one (session, window) placement from EnumerateWindows: everything
// needed to capture the window (active pane id + dims) plus this session's label
// metadata (session name + the window's index within that session).
type WindowInfo struct {
	WindowID    string
	SessionName string
	Index       int
	Name        string
	PaneID      string // active pane of the window (%N) — the capture target
	Cols        int
	Rows        int
	// Activity is #{window_activity}: unix seconds of the window's last output,
	// stamped whether or not monitor-activity is on. 0 when tmux gave none.
	Activity int64
	PanePID  string // #{pane_pid}: a respawned pane has a new one
	InMode   string // #{pane_in_mode}
}

func (w WindowInfo) identity() paneIdentity {
	return paneIdentity{id: w.PaneID, pid: w.PanePID, cols: w.Cols, rows: w.Rows, inMode: w.InMode}
}

// tmuxRunner runs a tmux subcommand and returns stdout. Injectable so tests can
// supply a fake tmux without forking.
type tmuxRunner func(args ...string) (string, error)

// CaptureStore is the SERVER-GLOBAL cache of per-window capture buffers. It is
// constructed once in server.Run with the tmux socket and shared (by pointer) by
// every connection's WebTTY — NOT per-connection and NOT on the per-connection
// TmuxController. Keeping it server-global is what makes "exactly one capture per
// window across all connections/grouped sessions" fall out for free: enumeration
// dedups by window_id, and capture is read-only (capture-pane never moves the
// active pane or disturbs any client), so it is always safe to run.
type CaptureStore struct {
	run tmuxRunner
	now func() time.Time

	mu sync.Mutex
	// byWindow caches the latest SCREEN per window_id (the coalescing key). A window
	// has one screen regardless of how many sessions it's placed in, so the cache
	// stays keyed by window_id; the per-session placements are built on top of it in
	// CaptureWindows. The SessionName/Index on a cached entry are just whichever
	// placement captured it and are overridden per placement on the way out.
	byWindow map[string]CaptureEntry
	gen      uint64 // the last Gen handed out, with its asked, under mu
	epoch    string // names this process's run of Gen
}

// Epoch names this store's Gen sequence; a browser compares gens only within one.
func (s *CaptureStore) Epoch() string { return s.epoch }

// NewCaptureStore builds a store that talks to the given `tmux -S <socket>`
// (empty => tmux default socket), mirroring Controller.runTmux.
func NewCaptureStore(socket string) *CaptureStore {
	run := func(args ...string) (string, error) {
		return runTmuxOn(socket, args...)
	}
	return newCaptureStoreWithRunner(run, time.Now)
}

// newCaptureStoreWithRunner is the test seam.
func newCaptureStoreWithRunner(run tmuxRunner, now func() time.Time) *CaptureStore {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return &CaptureStore{
		run:      run,
		now:      now,
		byWindow: make(map[string]CaptureEntry),
		epoch:    hex.EncodeToString(b[:]),
	}
}

// enumSep separates fields in the list-windows format. tmux SANITIZES all
// control bytes (tab, \x1f, \x01, …) to '_' in -F output, so a non-printable
// separator is impossible — we use '|' and put the only user-arbitrary TEXT field
// (window_name) LAST, parsed with SplitN, so a '|' typed into a window name
// can't break the split. The placement's session rides as #{session_id} ("$3")
// and is resolved back to a name from a `list-sessions`: it is the row's second
// user-arbitrary value and only one of the two can hold the final slot, so the
// one that has a machine-safe id form gives the slot up. The remaining fields
// are @/%-ids and integers.
const enumSep = "|"
const enumFields = 10

// EnumerateWindows lists every window across every session on the server
// (`list-windows -a`) and returns one WindowInfo per (session, window) PLACEMENT:
// a window LINKED into services + mywork yields TWO entries (one per real session,
// each with its own window index), so Exposé can show — and navigate to — each.
//
// Ephemeral web-* grouped split shadows mirror their base session's window list, so
// they never add a placement (they'd just duplicate the base). The one exception is
// a window that appears ONLY under web-* sessions — vanishingly rare, since grouped
// sessions mirror a base that is itself always listed — where a single collapsed
// placement is kept so the window isn't lost.
//
// This is the "every window across all sessions, one tile per placement" source of
// truth for both Exposé and "all"-window capture requests.
func (s *CaptureStore) EnumerateWindows() ([]WindowInfo, error) {
	// Field order: id | session_id | index | pane_id | cols | rows | activity |
	// pane_pid | pane_in_mode | name(LAST).
	format := strings.Join([]string{
		"#{window_id}", "#{session_id}", "#{window_index}",
		"#{pane_id}", "#{pane_width}", "#{pane_height}", "#{window_activity}",
		"#{pane_pid}", "#{pane_in_mode}", "#{window_name}",
	}, enumSep)

	out, err := s.run("list-windows", "-a", "-F", format)
	if err != nil {
		return nil, err
	}

	// One extra fork, to turn each row's session_id back into the name the tile is
	// labelled with and the name a click navigates to. A placement whose session
	// can't be named is dropped: it could be neither labelled nor switched to.
	sessOut, err := s.run("list-sessions", "-F", sessionsFormat)
	if err != nil {
		return nil, err
	}
	sessionNames := sessionNamesByID(parseSessionRows(sessOut))

	// Parse every row first, so we can decide the web-* fallback knowing whether a
	// window has ANY real-session placement (a real placement may be listed after a
	// window's web-* line).
	type row struct {
		info  WindowInfo
		isWeb bool
	}
	var rows []row
	hasReal := make(map[string]bool) // window_id -> has a non-web placement somewhere
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if line == "" {
			continue
		}
		f := strings.SplitN(line, enumSep, enumFields)
		if len(f) < enumFields {
			continue
		}
		sessionName, ok := sessionNames[f[1]]
		if !ok {
			continue
		}
		idx, _ := strconv.Atoi(f[2])
		cols, _ := strconv.Atoi(f[4])
		rowsN, _ := strconv.Atoi(f[5])
		activity, _ := strconv.ParseInt(f[6], 10, 64)
		info := WindowInfo{
			WindowID:    f[0],
			SessionName: sessionName,
			Index:       idx,
			Name:        f[9],
			PaneID:      f[3],
			Cols:        cols,
			Rows:        rowsN,
			Activity:    activity,
			PanePID:     f[7],
			InMode:      f[8],
		}
		isWeb := isWebShadowName(sessionName)
		if !isWeb {
			hasReal[f[0]] = true
		}
		rows = append(rows, row{info: info, isWeb: isWeb})
	}

	var wins []WindowInfo
	seen := make(map[string]bool)        // "session\x00window_id" -> real placement emitted
	webFallback := make(map[string]bool) // window_id -> web-only fallback emitted
	for _, r := range rows {
		if r.isWeb {
			// A shadow placement only survives if the window has no real session
			// anywhere (else the real placement(s) cover it); keep just one.
			if hasReal[r.info.WindowID] || webFallback[r.info.WindowID] {
				continue
			}
			webFallback[r.info.WindowID] = true
			wins = append(wins, r.info)
			continue
		}
		key := r.info.SessionName + "\x00" + r.info.WindowID
		if seen[key] {
			continue
		}
		seen[key] = true
		wins = append(wins, r.info)
	}
	return wins, nil
}

// CaptureWindows refreshes and returns capture entries for the requested windows,
// ONE per (session, window) placement (a linked window yields an entry per session).
// windowIDs==nil (or empty) means "all placements". `force` bypasses the freshness
// coalescing. Read-only: it only runs list-windows + capture-pane and never touches
// the active pane, so it is safe against any window at any time.
//
// A window's SCREEN is captured at most once per call even when it has several
// placements (they share the same panes); each placement then carries that shared
// screen with its OWN session name + window index.
//
// Forced or not, a window tmux says printed nothing since its cached screen was
// known current is not captured again (see clean and the notes above): the
// cached screen is re-dated and served.
func (s *CaptureStore) CaptureWindows(windowIDs []string, force bool) ([]CaptureEntry, error) {
	// Before tmux is asked anything: everything printed before this instant is on
	// any screen captured, or checked unchanged, from the listing below.
	s.mu.Lock()
	s.gen++
	gen, asked := s.gen, s.now()
	s.mu.Unlock()
	placements, err := s.EnumerateWindows()
	if err != nil {
		return nil, err
	}

	// Which window_ids are we returning? nil request => all placements.
	wantAll := len(windowIDs) == 0
	want := make(map[string]bool, len(windowIDs))
	for _, id := range windowIDs {
		want[id] = true
	}

	now := s.now()
	captured := make(map[string]CaptureEntry) // window_id -> screen captured this call
	var out []CaptureEntry
	for _, p := range placements {
		if !wantAll && !want[p.WindowID] {
			continue
		}

		// Resolve the window's screen once per call (then reuse it for every
		// placement of the same window).
		content, ok := captured[p.WindowID]
		if !ok {
			s.mu.Lock()
			cached, hit := s.byWindow[p.WindowID]
			s.mu.Unlock()
			switch {
			case hit && !force && now.Sub(cached.CapturedAt) < CaptureFreshnessTTL:
				// Coalesce: a still-fresh cached screen, served as it is.
				content = cached
			case hit && clean(cached, p, now):
				cached.CapturedAt, cached.Gen = asked, gen
				content = s.store(p.WindowID, cached)
			default:
				entry, err := s.captureOne(p)
				if err != nil {
					// Skip an unreadable window (e.g. it vanished mid-enumeration)
					// but still serve the rest — a partial mosaic beats a failure.
					continue
				}
				entry.CapturedAt, entry.capturedAt, entry.Gen = asked, asked, gen
				content = s.store(p.WindowID, entry)
			}
			captured[p.WindowID] = content
		}

		// Emit THIS placement: the shared screen + this session's name/index.
		out = append(out, CaptureEntry{
			WindowID:    p.WindowID,
			SessionName: p.SessionName,
			Index:       p.Index,
			Name:        p.Name,
			Cols:        content.Cols,
			Rows:        content.Rows,
			CapturedAt:  content.CapturedAt,
			ANSI:        content.ANSI,
			Gen:         content.Gen,
		})
	}
	return out, nil
}

// store records e as windowID's screen, unless a call that began later (a
// higher Gen) has stored one already: then that one is kept, and returned.
// Every stored entry is a true claim on its own ("this was the screen at
// CapturedAt"), so this only keeps the store from moving backwards. Gen, not
// CapturedAt, decides: a wall clock stepped back must not make the newest
// screen look like the oldest.
func (s *CaptureStore) store(windowID string, e CaptureEntry) CaptureEntry {
	s.mu.Lock()
	defer s.mu.Unlock()
	if cur, ok := s.byWindow[windowID]; ok && cur.Gen > e.Gen {
		return cur
	}
	s.byWindow[windowID] = e
	return e
}

// clean reports whether cached is still w's screen without capturing it: the
// same pane identity, no output since cached was known current, and a real
// capture within MaxCleanReuse. window_activity is whole seconds, so output
// in the second cached became current counts as after it (strict <). A tmux
// that gave no activity is never clean.
func clean(cached CaptureEntry, w WindowInfo, now time.Time) bool {
	return w.Activity > 0 &&
		cached.pane.id != "" && cached.pane == w.identity() &&
		w.Activity == cached.activity &&
		w.Activity < cached.CapturedAt.Unix() &&
		now.Sub(cached.capturedAt) < MaxCleanReuse
}

// captureOne snapshots a single window's active pane, colors preserved.
func (s *CaptureStore) captureOne(w WindowInfo) (CaptureEntry, error) {
	// Target the resolved active pane_id (%N) for determinism rather than the
	// window @id. -e emits SGR color escapes; -p prints to stdout. Read-only.
	target := w.PaneID
	if target == "" {
		target = w.WindowID
	}
	out, err := s.run("capture-pane", "-e", "-p", "-t", target)
	if err != nil {
		return CaptureEntry{}, err
	}
	// tmux prints one line per screen row separated by \n; xterm wants \r\n.
	ansi := strings.ReplaceAll(strings.TrimRight(out, "\n"), "\n", "\r\n")
	return CaptureEntry{
		WindowID:    w.WindowID,
		SessionName: w.SessionName,
		Index:       w.Index,
		Name:        w.Name,
		Cols:        w.Cols,
		Rows:        w.Rows,
		CapturedAt:  s.now(),
		ANSI:        []byte(ansi),
		pane:        w.identity(),
		activity:    w.Activity,
	}, nil
}

// CaptureScrollback returns a window's ENTIRE pane buffer — the whole tmux
// history plus the visible screen — as plain text, for "save the buffer".
//
// Deliberately NOT a CaptureEntry and deliberately NOT cached. Everything else
// in this store trades in screens: a fixed rows×cols snapshot, cheap enough to
// re-fetch on a 500ms poll and to hold one of per window. A scrollback is the
// other kind of object — bounded only by tmux's history-limit (100k lines is an
// ordinary setting), fetched only when a person clicks Save, and worth nothing
// afterwards. Caching it would put the biggest object in the process in a map
// that exists to serve thumbnails.
//
// Plain text, not SGR: unlike a thumbnail this is only ever written to a .txt.
// So no -e, and nothing downstream has to strip colors back out.
//
// Same pane as the screen capture, resolved the same way (EnumerateWindows ->
// active PaneID). That matters more here than it looks: the save dropdown offers
// "entire buffer" and "visible screen" as two views of ONE thing, and they stop
// being that the moment the two paths can pick different panes of a split window.
func (s *CaptureStore) CaptureScrollback(windowID string) (string, error) {
	_, text, err := s.captureBuffer(windowID)
	return text, err
}

// CaptureFindBuffer is CaptureScrollback for "find in scrollback": the same
// text, plus the pane it was read from. Find needs the pane because the line
// numbers it hands back are only meaningful in THAT pane's grid — the reveal
// that scrolls to a match (Controller.RevealLine) must target the pane the
// text came from, not whichever pane is active by the time the user clicks.
//
// The line numbers survive because nothing here re-flows the text: no -J, so
// each line is exactly one row of tmux's grid, oldest history row first — the
// same numbering `goto-line` scrolls by. Trimming the blank rows off the END
// shifts nothing above them.
func (s *CaptureStore) CaptureFindBuffer(windowID string) (paneID, text string, err error) {
	return s.captureBuffer(windowID)
}

// captureBuffer is the shared body of CaptureScrollback and CaptureFindBuffer.
// paneID is "" when the window's active pane could not be resolved and the
// capture fell back to the window target.
func (s *CaptureStore) captureBuffer(windowID string) (string, string, error) {
	target, paneID := windowID, ""
	if placements, err := s.EnumerateWindows(); err == nil {
		for _, p := range placements {
			if p.WindowID == windowID && p.PaneID != "" {
				target, paneID = p.PaneID, p.PaneID
				break
			}
		}
	}
	// -S - starts at the OLDEST line in the history (the whole point); -E defaults
	// to the bottom of the visible screen, so the range is history + screen. -p
	// prints to stdout. Read-only: capture-pane never moves the active pane or
	// disturbs a client, so this is safe against any window at any time.
	out, err := s.run("capture-pane", "-p", "-S", "-", "-t", target)
	if err != nil {
		return paneID, "", err
	}
	// A pane's screen is always full height, so the capture ends in one blank line
	// per unused row below the prompt. Harmless on a thumbnail; in a file they are
	// a screenful of nothing at the end. Trim, then end on exactly one newline.
	out = strings.TrimRight(out, "\n")
	if out == "" {
		return paneID, "", nil
	}
	return paneID, out + "\n", nil
}

// PaneCurrentPath returns the working directory of the given window's ACTIVE
// pane (#{pane_current_path}) — "where tmux is running" for that window, the
// base a relative save path resolves against (see webtty.handleSavePaneFile).
// Read-only. Returns "" (no error) when the path can't be determined; a genuine
// tmux failure is surfaced as an error. A pane_current_path may contain spaces,
// so we put the active flag FIRST and treat the rest of the line as the path.
func (s *CaptureStore) PaneCurrentPath(windowID string) (string, error) {
	out, err := s.run("list-panes", "-t", windowID, "-F", "#{pane_active} #{pane_current_path}")
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(strings.TrimRight(out, "\n"), "\n") {
		if strings.HasPrefix(line, "1 ") {
			return strings.TrimSpace(line[2:]), nil
		}
	}
	return "", nil
}

// PanePathMap returns the @ttg_path_map in force for the given window's ACTIVE
// pane — "host=pane[,host2=pane2]" prefix rewrites from the paths the tmux host
// sees to the paths the program in that pane sees (a pane running `docker exec`
// into a container that mounts ~/Projects at /workspace says
// "/home/you/Projects=/workspace"). Used by the image paste (server/
// handler_pasteimage.go): the path it types must name the file as the PROGRAM
// sees it, and only the pane knows which filesystem that is.
//
// Looked up level by level — pane, window, session, global — with
// show-options rather than one #{@ttg_path_map} format: in a format tmux finds a
// SESSION option before a window or pane one (verified on 3.3a), which would let
// a session-wide default override the one pane that stamped its own. Returns ""
// (no error) when no level sets it.
func (s *CaptureStore) PanePathMap(windowID string) (string, error) {
	pane, err := s.run("display-message", "-p", "-t", windowID, "#{pane_id}")
	if err != nil {
		return "", err
	}
	pane = strings.TrimSpace(pane)
	if pane == "" {
		return "", nil
	}
	for _, level := range []string{"-pqv", "-wqv", "-qv", "-gqv"} {
		out, err := s.run("show-options", level, "-t", pane, "@ttg_path_map")
		if err != nil {
			continue
		}
		if v := strings.TrimSpace(out); v != "" {
			return v, nil
		}
	}
	return "", nil
}
