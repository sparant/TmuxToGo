package tmux

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Find in scrollback: the browser does the MATCHING, tmux does the SCROLLING
// and the HIGHLIGHT.
//
// The browser holds no scrollback of its own (xterm runs with scrollback: 0;
// tmux owns history and shows it through copy mode), so the find bar reads the
// whole pane once (CaptureStore.CaptureFindBuffer) and matches it in JavaScript.
// That is where a real case toggle, a match count and a list of every match
// come from: tmux's own search has none of the three (it is smart-case only,
// and it only ever knows the NEXT match).
//
// Showing a match is then tmux's job. RevealLine scrolls copy mode so the
// match's row sits mid-screen, parks the copy cursor just BEFORE it, and runs a
// tmux copy-mode search from there. The search lands on our match — it is the
// first one after the cursor — and in doing so tmux draws its own highlight
// (copy-mode-current-match-style for this one, copy-mode-match-style for every
// other visible match), shows "(N results)" in its position indicator, and
// leaves tmux's n / N primed for anyone who carries on from the keyboard.
//
// Every behavior relied on here was measured against tmux 3.3a, not assumed:
//   - `goto-line N` sets the scroll offset (#{scroll_position}) to exactly N,
//     clamped to the history size.
//   - `top-line` puts the cursor at column 0 of the top row; `cursor-down`
//     keeps the column; `cursor-right` moves within the row. `-N 0` is an
//     ERROR ("repeat count too small"), so zero counts are left out.
//   - `start-of-line` / `end-of-line` are NOT usable: on a soft-wrapped line
//     they go to the start / end of the whole LOGICAL line, rows away from the
//     one we mean. One `cursor-left` from column 0, though, lands just past the
//     end of the row above — wrapped or not — which is exactly "the cell before
//     a match that starts a row".
//   - a forward search starts AFTER the cursor, which is why the cursor goes one
//     cell before the match rather than on it. It finds matches that start a
//     row from there, and tmux leaves the cursor at the match's END.
//   - a search text ending in ';' is silently truncated by tmux's argv parser
//     even though no shell is involved — see tmuxArg.

// FindSearch is the tmux copy-mode search RevealLine runs once the cursor is in
// place. Regex picks `search-forward` (POSIX extended regex) over
// `search-forward-text` (literal). The browser composes it — see
// tmuxSearchFor in resources/js/scrollback-find.js for how a case-sensitive
// lowercase query is expressed to a smart-case tmux.
type FindSearch struct {
	Regex bool   `json:"regex"`
	Text  string `json:"text"`
}

// MaxFindSearch caps the search text a browser can hand tmux. A find query is a
// word or a pattern someone typed; anything near this is not one.
const MaxFindSearch = 1024

// revealMove is where RevealLine puts copy mode: the scroll offset for
// `goto-line`, and the screen cell the cursor parks on. col -1 means "column 0,
// then one cursor-left": the match starts its row, so the cell before it is
// past the end of the row above.
type revealMove struct {
	scroll int
	row    int
	col    int
}

// planReveal works out the copy-mode position that shows grid line `line`
// (0 = the oldest history row, as CaptureFindBuffer numbers them) of a pane
// with `hist` history rows and `rows` screen rows, with the cursor one cell
// before column `col`.
//
// The line is centered when there is room, and pinned to the top or bottom of
// the buffer when there isn't.
func planReveal(hist, rows, line, col int) revealMove {
	if rows < 1 {
		rows = 1
	}
	if hist < 0 {
		hist = 0
	}
	if line > hist+rows-1 {
		line = hist + rows - 1
	}
	if line < 0 {
		line = 0
	}
	if col < 0 {
		col = 0
	}
	top := line - rows/2
	if top > hist {
		top = hist
	}
	if top < 0 {
		top = 0
	}
	row := line - top
	switch {
	case col > 0:
		return revealMove{scroll: hist - top, row: row, col: col - 1}
	case line > 0:
		// On the top row too: a cursor-left there scrolls up one row, which
		// is copy mode doing its job, not the view going wrong.
		return revealMove{scroll: hist - top, row: row, col: -1}
	default:
		// The first cell of the whole buffer: there is no cell before it, so
		// the search starts here and finds the NEXT match. Rare enough (it
		// needs a match at column 0 of the oldest line) to leave as is.
		return revealMove{scroll: hist - top, row: 0, col: 0}
	}
}

var paneIDPattern = regexp.MustCompile(`^%[0-9]+$`)

// tmuxArg protects one argument from tmux's command parser. tmux splits its
// argv into commands at any argument that ENDS in ';' — even an argument that
// arrived through exec with no shell anywhere — so a search for "a;" is run as
// a search for "a" followed by an empty command. tmux keeps the ';' when it is
// written "\;" (and strips exactly that one backslash), so that is what an
// argument ending in ';' becomes. Measured on tmux 3.3a.
func tmuxArg(s string) string {
	if strings.HasSuffix(s, ";") {
		return s[:len(s)-1] + `\;`
	}
	return s
}

// RevealLine scrolls paneID's copy mode to grid line `line` (see planReveal),
// parks the cursor just before column `col` and runs `search` from there, so
// tmux lands on — and highlights — the match the browser found. It enters copy
// mode first if the pane is not already in it.
//
// paneID must be a pane id ("%N") — the one CaptureFindBuffer named, because
// the line numbers are that pane's. "" falls back to this controller's active
// pane.
func (c *Controller) RevealLine(paneID string, line, col int, search FindSearch) error {
	target := exactPaneOf(c.session())
	if paneID != "" {
		if !paneIDPattern.MatchString(paneID) {
			return fmt.Errorf("refused: %q is not a pane id", paneID)
		}
		target = paneID
	}
	if len(search.Text) > MaxFindSearch {
		return fmt.Errorf("refused: search text is %d bytes (cap %d)", len(search.Text), MaxFindSearch)
	}

	// One fork: enter copy mode (idempotent), re-copy the pane into it, and read
	// the geometry. refresh-from-pane matters when the pane was ALREADY in copy
	// mode: copy mode works on a snapshot taken when it was entered, and the
	// browser's line numbers come from a capture of the live pane — output since
	// the snapshot would put every number past its end. Re-copying lines the two
	// up. (tmux runs a `;` list in order, and an unknown copy-mode command is
	// not an error, so an older tmux without refresh-from-pane still answers.)
	out, err := c.runTmux(
		"copy-mode", "-t", target, ";",
		"send-keys", "-t", target, "-X", "refresh-from-pane", ";",
		"display-message", "-p", "-t", target, "#{history_size} #{pane_height}")
	if err != nil {
		return err
	}
	fields := strings.Fields(out)
	if len(fields) != 2 {
		return fmt.Errorf("reveal: unexpected geometry %q", strings.TrimSpace(out))
	}
	hist, err1 := strconv.Atoi(fields[0])
	rows, err2 := strconv.Atoi(fields[1])
	if err1 != nil || err2 != nil {
		return fmt.Errorf("reveal: unexpected geometry %q", strings.TrimSpace(out))
	}

	// Second fork: the scroll and the cursor, as one `;` list. None of these
	// arguments is user text, so none of them can end in ';'.
	m := planReveal(hist, rows, line, col)
	keys := func(cmd ...string) []string {
		return append([]string{"send-keys", "-t", target}, cmd...)
	}
	args := keys("-X", "goto-line", strconv.Itoa(m.scroll))
	args = append(args, ";")
	args = append(args, keys("-X", "top-line")...)
	if m.row > 0 {
		args = append(args, ";")
		args = append(args, keys("-N", strconv.Itoa(m.row), "-X", "cursor-down")...)
	}
	if m.col > 0 {
		args = append(args, ";")
		args = append(args, keys("-N", strconv.Itoa(m.col), "-X", "cursor-right")...)
	} else if m.col < 0 {
		args = append(args, ";")
		args = append(args, keys("-X", "cursor-left")...)
	}
	if _, err := c.runTmux(args...); err != nil {
		return err
	}

	// Third fork, on its own because it carries user text: the search that
	// lands on the match and draws the highlight. Without one the view is still
	// in the right place, just unhighlighted.
	if search.Text == "" {
		return nil
	}
	cmd := "search-forward-text"
	if search.Regex {
		cmd = "search-forward"
	}
	_, err = c.runTmux("send-keys", "-t", target, "-X", cmd, tmuxArg(search.Text))
	return err
}
