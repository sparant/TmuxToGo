package tmux

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
)

// The scrollback READER: a second, read-only view of one pane's history that
// sits beside the live pane, so you can read old output while typing at the
// prompt.
//
// tmux cannot do this itself. Copy mode belongs to the PANE, not the client:
// every client looking at a pane — through a grouped session, a linked window,
// another split region — sees the same mode and the same scroll position. So
// the reader is not tmux's copy mode at all; it is a capture drawn by the
// browser in its own terminal, and the live pane never leaves normal mode.
//
// Two reads, both read-only:
//
//   - a SNAPSHOT: the whole buffer (history + screen) with colours, plus the
//     pane's geometry and history counters taken in the same tmux command list;
//   - a STATUS: the counters, and how many lines have arrived since the
//     snapshot (see ReaderNews), polled cheaply so the reader can say so
//     without re-reading megabytes.
//
// The snapshot is captured with -J: lines tmux wrapped itself are JOINED back
// into the logical line they were printed as. The browser draws them into a
// terminal exactly as wide as the pane, which wraps them at the same columns
// tmux did — so the reader looks like the pane — and when the pane is resized
// the browser's terminal re-wraps them the way tmux re-wraps its own history
// (measured on tmux 3.3a: a 60-char line captured at 40 columns is two rows
// without -J and one line with it; after resize-window -x 100 tmux holds it as
// one row). No re-read is needed to follow a resize, and the reading position
// survives it.

// ReaderInfo is one pane's geometry and history counters.
type ReaderInfo struct {
	PaneID string `json:"paneId"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	// HistSize is #{history_size} (rows scrolled off the screen and kept);
	// HistLimit is #{history_limit}, the pane's capacity.
	HistSize  int  `json:"histSize"`
	HistLimit int  `json:"histLimit"`
	Dead      bool `json:"dead"`
}

const readerFormat = "#{pane_id} #{pane_width} #{pane_height} #{history_size} #{history_limit} #{pane_dead}"

func parseReaderInfo(line string) (ReaderInfo, error) {
	f := strings.Fields(line)
	if len(f) != 6 || !paneIDPattern.MatchString(f[0]) {
		return ReaderInfo{}, fmt.Errorf("reader: unexpected pane info %q", strings.TrimSpace(line))
	}
	var n [4]int
	for i := range n {
		v, err := strconv.Atoi(f[i+1])
		if err != nil {
			return ReaderInfo{}, fmt.Errorf("reader: unexpected pane info %q", strings.TrimSpace(line))
		}
		n[i] = v
	}
	return ReaderInfo{
		PaneID: f[0], Width: n[0], Height: n[1], HistSize: n[2], HistLimit: n[3],
		Dead: f[5] == "1",
	}, nil
}

// readerTarget picks the pane to read: paneID when the browser already has one
// (a reader stays on the pane it opened on, whichever pane is active later),
// else the active pane of windowID.
func (s *CaptureStore) readerTarget(windowID, paneID string) (string, error) {
	if paneID != "" {
		if !paneIDPattern.MatchString(paneID) {
			return "", fmt.Errorf("refused: %q is not a pane id", paneID)
		}
		return paneID, nil
	}
	if windowID == "" {
		return "", fmt.Errorf("refused: no pane or window named")
	}
	if placements, err := s.EnumerateWindows(); err == nil {
		for _, p := range placements {
			if p.WindowID == windowID && p.PaneID != "" {
				return p.PaneID, nil
			}
		}
	}
	return windowID, nil
}

// What a poll needs to say "N new lines": not row counts. #{history_size} is
// useless for it once a history is full (tmux drops the oldest tenth at a time,
// so the size goes DOWN as output arrives) and whenever the pane is resized
// (tmux re-wraps every row). Both happen in ordinary use, often together: a
// reader opening beside a pane narrows it.
//
// So the snapshot carries an ANCHOR — a hash of the last complete logical
// lines of its history — and a poll looks for that anchor in the pane's recent
// history (-J, so re-wrapping cannot change a line) and counts what follows it.
// Trims and resizes leave the anchor's lines alone; a clear-history, or more
// output than the poll looks back through, loses it, and the poll says so
// rather than guessing.
//
// A lost anchor is also how the reader learns that its copy of the history is
// WRONG, not merely behind: a program that clears its history and prints it
// again (a TUI redrawing for a new width) leaves different lines where the
// anchor was. So the anchor is long — readerAnchorLines lines, not a few. A
// short one is found again by coincidence: three blank lines are anywhere, and
// a redraw that reprints most lines unchanged would hide the one that moved.
// Found, the anchor means the snapshot's last readerAnchorLines lines are still
// the pane's, exactly.
const (
	// History rows a poll looks back through for the anchor.
	readerPollRows = 1000
	// History rows a snapshot takes its anchor from, and the lines it hashes.
	readerAnchorRows  = 120
	readerAnchorLines = 40
)

// ReaderNews is what has scrolled into the history since a snapshot: Lines
// logical lines, when Found; when not, the anchor is gone (cleared, or more
// than readerPollRows rows of output) and the count is unknown.
//
// Screen is a hash of what the pane shows right now. The reader uses it to
// wait for a pane to SETTLE before it reads one: the pane is resized when the
// reader's split takes its room, and a full-screen program (a TUI) redraws
// itself for the new size some time after that — often clearing and
// reprinting — so a snapshot taken before the screen stops changing is of a
// layout that is about to go away.
type ReaderNews struct {
	Lines  int    `json:"lines"`
	Found  bool   `json:"found"`
	Screen string `json:"screen,omitempty"`
}

// historyTail splits a joined capture of history rows into lines. tmux clamps a
// history range to the screen when the history is EMPTY (-E -1 with no history
// is screen row 0), so an empty history is no lines, whatever was captured.
func historyTail(text string, histSize int) []string {
	text = strings.TrimSuffix(text, "\n")
	if histSize == 0 || text == "" {
		return nil
	}
	lines := strings.Split(text, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimRight(l, " ")
	}
	return lines
}

func hashLines(lines []string) string {
	sum := sha256.Sum256([]byte(strings.Join(lines, "\n")))
	return hex.EncodeToString(sum[:12])
}

// readerAnchor names the end of a snapshot's history: "<n>:<hash>" of its last n
// COMPLETE lines. The first line of the tail may be cut by the range and the
// last may continue onto the screen, so neither is used. "" when there is too
// little history to anchor on — a poll then counts every history line.
func readerAnchor(tail []string) string {
	if len(tail) < 3 {
		return ""
	}
	inner := tail[1 : len(tail)-1]
	n := readerAnchorLines
	if len(inner) < n {
		n = len(inner)
	}
	return strconv.Itoa(n) + ":" + hashLines(inner[len(inner)-n:])
}

// countAfterAnchor finds the anchor's lines in a poll's tail (the LAST
// occurrence, so a repeat in old output is never preferred) and counts the lines
// after them — less one: the line that followed the anchor in the snapshot was
// that snapshot's own last history line, already on screen in the reader.
func countAfterAnchor(tail []string, anchor string) ReaderNews {
	if anchor == "" {
		return ReaderNews{Lines: len(tail), Found: true}
	}
	ns, hash, ok := strings.Cut(anchor, ":")
	n, err := strconv.Atoi(ns)
	if !ok || err != nil || n < 1 {
		return ReaderNews{}
	}
	for end := len(tail) - 1; end >= n-1; end-- {
		if hashLines(tail[end-n+1:end+1]) == hash {
			after := len(tail) - 1 - end - 1
			if after < 0 {
				after = 0
			}
			return ReaderNews{Lines: after, Found: true}
		}
	}
	return ReaderNews{}
}

// ReaderStatus reads the pane's counters, how many lines have arrived since a
// snapshot's anchor, and a hash of the screen. One tmux command list; a marker
// line separates the history's capture from the screen's.
func (s *CaptureStore) ReaderStatus(windowID, paneID, anchor string) (ReaderInfo, ReaderNews, error) {
	target, err := s.readerTarget(windowID, paneID)
	if err != nil {
		return ReaderInfo{}, ReaderNews{}, err
	}
	mark, err := readerMarker()
	if err != nil {
		return ReaderInfo{}, ReaderNews{}, err
	}
	out, err := s.run(
		"display-message", "-p", "-t", target, readerFormat, ";",
		"capture-pane", "-p", "-J", "-S", "-"+strconv.Itoa(readerPollRows), "-E", "-1", "-t", target, ";",
		"display-message", "-p", mark, ";",
		"capture-pane", "-p", "-t", target)
	if err != nil {
		return ReaderInfo{}, ReaderNews{}, err
	}
	head, rest, _ := strings.Cut(out, "\n")
	info, err := parseReaderInfo(head)
	if err != nil {
		return ReaderInfo{}, ReaderNews{}, err
	}
	text, screen, ok := strings.Cut(rest, mark+"\n")
	if !ok {
		return ReaderInfo{}, ReaderNews{}, fmt.Errorf("reader: status marker missing")
	}
	news := countAfterAnchor(historyTail(text, info.HistSize), anchor)
	news.Screen = hashLines([]string{screen})
	return info, news, nil
}

// readerMarker is a line no pane prints, to split one command list's output.
func readerMarker() (string, error) {
	var nonce [8]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return "", err
	}
	return "tmuxtogo-reader-" + hex.EncodeToString(nonce[:]), nil
}

// ReaderShot is one snapshot: the pane's counters, its whole buffer, the
// anchor that names the end of its history, and the hash of its screen (the
// same hash a status poll reports as ReaderNews.Screen, so the reader can tell
// when what the pane shows is no longer what it read).
type ReaderShot struct {
	Info   ReaderInfo
	Text   string
	Anchor string
	Screen string
}

// ReaderSnapshot reads the counters, the anchor, the screen and the whole
// buffer in ONE tmux command list, so all of them describe the same moment
// (tmux runs a `;` list without reading pane output in between). The buffer is
// -e (colours), -J (logical lines; see above), -S - (from the oldest history
// row), with the screen's unused rows trimmed off the end. A marker line, unique
// to the call, separates the captures.
func (s *CaptureStore) ReaderSnapshot(windowID, paneID string) (ReaderShot, error) {
	return s.readerSnapshot(windowID, paneID, "")
}

// ReaderSnapshotStored is ReaderSnapshot that also keeps the buffer in tmux, as
// the paste buffer `name` (a capture name, see capnames.go): the same -e -J
// capture-pane, aimed at the buffer with -b instead of at stdout with -p, then
// taken again to stdout in the SAME command list, so the buffer and what the
// reader draws cannot differ. This path has no argv cap, so a whole scrollback fits. An existing buffer of
// that name is replaced (a re-read).
func (s *CaptureStore) ReaderSnapshotStored(windowID, paneID, name string) (ReaderShot, error) {
	if _, _, _, ok := ParseCaptureName(name); !ok {
		return ReaderShot{}, fmt.Errorf("refused: %q is not a capture name", name)
	}
	return s.readerSnapshot(windowID, paneID, name)
}

func (s *CaptureStore) readerSnapshot(windowID, paneID, name string) (ReaderShot, error) {
	target, err := s.readerTarget(windowID, paneID)
	if err != nil {
		return ReaderShot{}, err
	}
	mark, err := readerMarker()
	if err != nil {
		return ReaderShot{}, err
	}
	last := []string{"capture-pane", "-p", "-e", "-J", "-S", "-", "-t", target}
	if name != "" {
		// The same capture twice in one list, once to stdout and once into the
		// buffer. Not capture-pane -b then show-buffer: tmux 3.2 fails a
		// show-buffer that follows a display-message in a list ("Bad file
		// descriptor"), and a list is what keeps the read to one moment.
		last = append([]string{"capture-pane", "-e", "-J", "-S", "-", "-b", name, "-t", target, ";"}, last...)
	}
	args := []string{
		"display-message", "-p", "-t", target, readerFormat, ";",
		"capture-pane", "-p", "-J", "-S", "-" + strconv.Itoa(readerAnchorRows), "-E", "-1", "-t", target, ";",
		"display-message", "-p", mark, ";",
		"capture-pane", "-p", "-t", target, ";",
		"display-message", "-p", mark, ";",
	}
	out, err := s.run(append(args, last...)...)
	if err != nil {
		return ReaderShot{}, err
	}
	head, rest, _ := strings.Cut(out, "\n")
	info, err := parseReaderInfo(head)
	if err != nil {
		return ReaderShot{}, err
	}
	parts := strings.SplitN(rest, mark+"\n", 3)
	if len(parts) != 3 {
		return ReaderShot{}, fmt.Errorf("reader: capture marker missing")
	}
	return ReaderShot{
		Info:   info,
		Text:   trimReaderText(parts[2]),
		Anchor: readerAnchor(historyTail(parts[0], info.HistSize)),
		Screen: hashLines([]string{parts[1]}),
	}, nil
}

// defaultCaptureWidth is the width a restored capture is drawn at when its
// window is gone and there is no pane to ask.
const defaultCaptureWidth = 80

// ReaderRestore reads a stored capture back (after a page refresh, or in another
// browser): the buffer's text, and the geometry of the window it was taken of as
// it is NOW. The reader draws at the pane's width and re-wraps like tmux, so the
// live pane's width is the best the buffer alone can say; a window that has gone
// leaves defaultCaptureWidth. No anchor: a restored copy is not polled for news
// until it is read again (the reader's refresh). The buffer is read verbatim
// whatever its size: the copy-buffer panel's MaxReadBuffer does not apply to
// captures, which travel in the reader's own frame like any snapshot.
func (s *CaptureStore) ReaderRestore(name string) (ReaderShot, error) {
	windowID, _, _, ok := ParseCaptureName(name)
	if !ok {
		return ReaderShot{}, fmt.Errorf("refused: %q is not a capture name", name)
	}
	text, err := s.run("show-buffer", "-b", name)
	if err != nil {
		return ReaderShot{}, err
	}
	info := ReaderInfo{Width: defaultCaptureWidth}
	// -t @N: tmux resolves a window to its active pane for pane formats.
	if out, err := s.run("display-message", "-p", "-t", windowID, readerFormat); err == nil {
		if got, err := parseReaderInfo(strings.TrimSpace(out)); err == nil {
			info = got
		}
	}
	return ReaderShot{Info: info, Text: trimReaderText(text)}, nil
}

// trimReaderText drops the blank rows below the last line of output, and the
// blanks at the end of every line. With -e a "blank" row can still carry an
// attribute reset, so a row counts as blank when nothing but escape sequences
// and spaces is left on it.
func trimReaderText(text string) string {
	lines := strings.Split(strings.TrimRight(text, "\n"), "\n")
	end := len(lines)
	for end > 0 && strings.TrimSpace(stripSGR(lines[end-1])) == "" {
		end--
	}
	if end == 0 {
		return ""
	}
	lines = lines[:end]
	for i, l := range lines {
		lines[i] = trimTrailingBlanks(l)
	}
	return strings.Join(lines, "\n") + "\n"
}

// trimTrailingBlanks drops the spaces at the end of a line, keeping any SGR
// sequences among them. -J keeps trailing spaces, so every line of a pane is
// padded to the width it was printed at; once the reader re-wraps to a NARROWER
// pane those spaces would wrap onto rows of their own, a blank row under every
// line. The escapes stay because the next line's colours are written relative
// to this line's last ones (capture-pane -e emits changes, not full states).
func trimTrailingBlanks(line string) string {
	var keep []string
	for {
		switch {
		case strings.HasSuffix(line, " "):
			line = strings.TrimRight(line, " ")
		case strings.HasSuffix(line, "m"):
			i := strings.LastIndex(line, "\x1b[")
			if i < 0 || strings.TrimLeft(line[i+2:len(line)-1], "0123456789;:") != "" {
				return line + strings.Join(keep, "")
			}
			keep = append([]string{line[i:]}, keep...)
			line = line[:i]
		default:
			return line + strings.Join(keep, "")
		}
	}
}

// stripSGR removes CSI sequences (capture-pane -e emits only SGR ones).
func stripSGR(s string) string {
	if !strings.Contains(s, "\x1b") {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == 0x1b && i+1 < len(s) && s[i+1] == '[' {
			j := i + 2
			for j < len(s) && (s[j] < 0x40 || s[j] > 0x7e) {
				j++
			}
			i = j
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// ReaderMarkContext is how many logical lines above a marked line a mark keeps
// (as hashes, in the browser) to find that line again among identical ones.
const ReaderMarkContext = 8

// ReaderMark reads what a mark set on the LIVE pane needs: the logical line the
// pane's cursor is on and the ReaderMarkContext lines above it, oldest first —
// the same -J lines a snapshot holds, so the browser finds the mark again in
// any reader of this pane (scrollback-marks.js). In copy mode the cursor is
// copy mode's own, wherever it is in the history (a drag-select puts it there).
// The cursor's row is only known after one tmux call, so this is two; a line
// arriving in between moves the mark by that line at most.
func (s *CaptureStore) ReaderMark(windowID, paneID string) (ReaderInfo, []string, error) {
	target, err := s.readerTarget(windowID, paneID)
	if err != nil {
		return ReaderInfo{}, nil, err
	}
	out, err := s.run("display-message", "-p", "-t", target, readerFormat+
		" #{cursor_y} #{?pane_in_mode,#{copy_cursor_y},-} #{?pane_in_mode,#{scroll_position},-}")
	if err != nil {
		return ReaderInfo{}, nil, err
	}
	f := strings.Fields(strings.TrimSpace(out))
	if len(f) < 4 {
		return ReaderInfo{}, nil, fmt.Errorf("reader: unexpected pane info %q", out)
	}
	info, err := parseReaderInfo(strings.Join(f[:len(f)-3], " "))
	if err != nil {
		return ReaderInfo{}, nil, err
	}
	row, ok := markRow(f[len(f)-3], f[len(f)-2], f[len(f)-1])
	if !ok {
		return ReaderInfo{}, nil, fmt.Errorf("reader: unexpected cursor row %q", strings.Join(f[len(f)-3:], " "))
	}
	// Plenty of rows back, so wrapped lines cannot leave the context short; the
	// first line may be cut by the range, so it is dropped when not needed.
	text, err := s.run("capture-pane", "-p", "-J",
		"-S", strconv.Itoa(row-4*(ReaderMarkContext+1)), "-E", strconv.Itoa(row), "-t", target)
	if err != nil {
		return ReaderInfo{}, nil, err
	}
	return info, markLines(text, info.HistSize), nil
}

// markRow is the capture-pane line (0 = the top of the screen, negative = the
// history) a mark goes on: copy mode's cursor when the pane is in copy mode —
// its screen row, scrolled scrollPos lines up into the history — else the
// pane's cursor row. copyY and scrollPos are "-" outside copy mode.
func markRow(cursorY, copyY, scrollPos string) (int, bool) {
	if cy, err := strconv.Atoi(copyY); err == nil && cy >= 0 {
		if sp, err := strconv.Atoi(scrollPos); err == nil && sp >= 0 {
			return cy - sp, true
		}
	}
	cy, err := strconv.Atoi(cursorY)
	return cy, err == nil && cy >= 0
}

// markLines is the last ReaderMarkContext+1 lines of a mark's capture, with the
// blanks at their ends dropped as the snapshot drops them.
func markLines(text string, histSize int) []string {
	lines := strings.Split(strings.TrimSuffix(text, "\n"), "\n")
	for i, l := range lines {
		lines[i] = strings.TrimRight(l, " ")
	}
	// The range's first line may start part-way through a wrapped line — unless
	// it is the start of the history (or there is none).
	if histSize > 0 && len(lines) > ReaderMarkContext+1 {
		lines = lines[1:]
	}
	if len(lines) > ReaderMarkContext+1 {
		lines = lines[len(lines)-(ReaderMarkContext+1):]
	}
	return lines
}
