package tmux

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestPlanRevealCentersAndClamps(t *testing.T) {
	cases := []struct {
		name                  string
		hist, rows, line, col int
		want                  revealMove
	}{
		// 100 history rows + 10 screen rows; line 50 is mid-history. Centered:
		// top row 45, so 55 rows scrolled up, and the match on row 5.
		{"centered, cursor one cell before", 100, 10, 50, 7, revealMove{scroll: 55, row: 5, col: 6}},
		// Column 0: the cursor stays on the match's row at column 0 and the
		// reveal steps one cell left from there (col -1).
		{"match starts its row", 100, 10, 50, 0, revealMove{scroll: 55, row: 5, col: -1}},
		// Near the oldest line: pinned to the top of the buffer, not centered.
		{"pinned to the oldest row", 100, 10, 2, 4, revealMove{scroll: 100, row: 2, col: 3}},
		// On the live screen: no scroll at all.
		{"on the live screen", 100, 10, 105, 4, revealMove{scroll: 0, row: 5, col: 3}},
		{"last row of the live screen", 100, 10, 109, 1, revealMove{scroll: 0, row: 9, col: 0}},
		// A column-0 match on the top row still steps left: copy mode scrolls
		// up the one row to get there.
		{"column 0 on the top row", 100, 10, 3, 0, revealMove{scroll: 100, row: 3, col: -1}},
		{"column 0 in a one-row pane", 100, 1, 50, 0, revealMove{scroll: 50, row: 0, col: -1}},
		// The very first cell of the buffer has no cell before it.
		{"first cell of the buffer", 100, 10, 0, 0, revealMove{scroll: 100, row: 0, col: 0}},
		// Out-of-range input (a capture taken before the history was trimmed)
		// is clamped, never handed to tmux as a negative or huge count.
		{"line past the end", 100, 10, 500, 2, revealMove{scroll: 0, row: 9, col: 1}},
		{"negative line", 100, 10, -4, 2, revealMove{scroll: 100, row: 0, col: 1}},
		{"no history", 0, 10, 3, 2, revealMove{scroll: 0, row: 3, col: 1}},
	}
	for _, tc := range cases {
		if got := planReveal(tc.hist, tc.rows, tc.line, tc.col); got != tc.want {
			t.Errorf("%s: planReveal(%d,%d,%d,%d) = %+v, want %+v",
				tc.name, tc.hist, tc.rows, tc.line, tc.col, got, tc.want)
		}
	}
}

func TestTmuxArgKeepsATrailingSemicolon(t *testing.T) {
	for in, want := range map[string]string{
		"foo": "foo",
		"a;":  `a\;`,
		`a\;`: `a\\;`,
		"a;b": "a;b",
		";":   `\;`,
		"":    "",
	} {
		if got := tmuxArg(in); got != want {
			t.Errorf("tmuxArg(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRevealLineRefusesAnythingButAPaneID(t *testing.T) {
	c := &Controller{}
	for _, bad := range []string{"@3", "=main:", "%1 ; kill-server", "%"} {
		if err := c.RevealLine(bad, 1, 1, FindSearch{}); err == nil {
			t.Errorf("RevealLine(%q) was accepted", bad)
		}
	}
}

// --- live tmux -------------------------------------------------------------

// revealFixture is a 40x12 pane whose history holds, in order: 60 numbered
// lines, a 100-character line that wraps over three rows, and a row that
// starts with the word it is searched for. The capture is what the browser
// would have matched against.
func revealFixture(t *testing.T) (*Controller, string, []string) {
	t.Helper()
	c := ctrlOnTmux(t)
	if _, err := c.runTmux("resize-window", "-t", "t", "-x", "40", "-y", "12"); err != nil {
		t.Fatalf("resize-window: %v", err)
	}
	script := `clear; for i in $(seq 1 60); do echo "row $i Foo foo"; done; ` +
		`printf 'W%097dZ\n' 0 | tr 0 w; echo "needle at the start"; echo tail`
	if _, err := c.runTmux("send-keys", "-t", "t", script, "Enter"); err != nil {
		t.Fatal(err)
	}
	pane := strings.TrimSpace(mustTmux(t, c, "display-message", "-p", "-t", "t", "#{pane_id}"))
	var lines []string
	for i := 0; i < 50; i++ {
		text := mustTmux(t, c, "capture-pane", "-p", "-S", "-", "-t", pane)
		if strings.Contains(text, "\ntail") {
			lines = strings.Split(strings.TrimRight(text, "\n"), "\n")
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if lines == nil {
		t.Fatal("fixture output never appeared")
	}
	return c, pane, lines
}

func mustTmux(t *testing.T, c *Controller, args ...string) string {
	t.Helper()
	out, err := c.runTmux(args...)
	if err != nil {
		t.Fatalf("tmux %v: %v", args, err)
	}
	return out
}

// cursorAt is the copy-mode cursor as a capture line number and column.
func cursorAt(t *testing.T, c *Controller, pane string) (line, col int, match string) {
	t.Helper()
	out := mustTmux(t, c, "display-message", "-p", "-t", pane,
		"#{history_size} #{scroll_position} #{copy_cursor_y} #{copy_cursor_x} #{search_match}")
	f := strings.SplitN(strings.TrimRight(out, "\n"), " ", 5)
	if len(f) < 4 {
		t.Fatalf("copy-mode position %q", out)
	}
	n := make([]int, 4)
	for i := range n {
		v, err := strconv.Atoi(f[i])
		if err != nil {
			t.Fatalf("copy-mode position %q: %v", out, err)
		}
		n[i] = v
	}
	if len(f) == 5 {
		match = f[4]
	}
	return n[0] - n[1] + n[2], n[3], match
}

// find is what the browser does: the n-th occurrence of needle in the capture.
func find(t *testing.T, lines []string, needle string, nth int) (int, int) {
	t.Helper()
	for i, l := range lines {
		for from := 0; ; {
			j := strings.Index(l[from:], needle)
			if j < 0 {
				break
			}
			if nth == 0 {
				return i, from + j
			}
			nth--
			from += j + 1
		}
	}
	t.Fatalf("%q not in the capture", needle)
	return 0, 0
}

func TestRevealLineLandsOnTheMatch(t *testing.T) {
	c, pane, lines := revealFixture(t)
	type tc struct {
		name   string
		needle string
		nth    int
		search FindSearch
	}
	cases := []tc{
		{"mid-history, mid-row", "row 23 Foo", 0, FindSearch{Text: "row 23 foo"}},
		// The cursor parks one cell before the match, so an EARLIER occurrence
		// on the same row is skipped: "foo" (smart-case insensitive) would also
		// match "Foo" four cells to the left.
		{"second occurrence on its row", "foo", 30, FindSearch{Text: "foo"}},
		// Case-sensitive lowercase, the way the browser expresses it to a
		// smart-case tmux: an escaped regex with an uppercase no-op.
		{"case-sensitive lowercase via regex", "foo", 10, FindSearch{Regex: true, Text: "foo(A){0}"}},
		// A match starting a row: the cursor steps left onto the row above.
		{"column 0", "needle", 0, FindSearch{Text: "needle"}},
		// Inside a soft-wrapped line — the case start-of-line/end-of-line got
		// wrong. "Z" ends the third row of the wrapped line.
		{"end of a wrapped line", "Z", 0, FindSearch{Text: "Z"}},
		{"oldest rows", "row 1 Foo", 0, FindSearch{Text: "row 1 Foo"}},
	}
	for _, k := range cases {
		line, col := find(t, lines, k.needle, k.nth)
		if err := c.RevealLine(pane, line, col, k.search); err != nil {
			t.Fatalf("%s: RevealLine: %v", k.name, err)
		}
		gotLine, gotCol, match := cursorAt(t, c, pane)
		// tmux leaves the cursor somewhere INSIDE or at the end of the match
		// (3.3a: one past its end), never on another one. The row is exact
		// for every match here, since none of them spans a row boundary.
		end := col + len(match)
		if gotLine != line || gotCol < col || gotCol > end {
			t.Errorf("%s: cursor at line %d col %d (match %q), want line %d cols %d..%d\n  %q",
				k.name, gotLine, gotCol, match, line, col, end, lines[line])
		}
	}
}

func TestRevealLineAfterOutputArrivedInCopyMode(t *testing.T) {
	c, pane, _ := revealFixture(t)
	// Copy mode works on a snapshot taken when it was entered. Enter it, THEN
	// print more lines, THEN capture the way the browser does: the match is in
	// the capture but not in copy mode's snapshot, so only a reveal that
	// re-copies the pane (refresh-from-pane) can reach it.
	mustTmux(t, c, "copy-mode", "-t", pane)
	tty := strings.TrimSpace(mustTmux(t, c, "display-message", "-p", "-t", pane, "#{pane_tty}"))
	var late strings.Builder
	for i := 0; i < 30; i++ {
		fmt.Fprintf(&late, "late %d\r\n", i)
	}
	if err := os.WriteFile(tty, []byte(late.String()), 0); err != nil {
		t.Skipf("cannot write the pane's tty %s: %v", tty, err)
	}
	var lines []string
	for i := 0; i < 50 && lines == nil; i++ {
		text := mustTmux(t, c, "capture-pane", "-p", "-S", "-", "-t", pane)
		if strings.Contains(text, "late 29") {
			lines = strings.Split(strings.TrimRight(text, "\n"), "\n")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if lines == nil {
		t.Fatal("late output never appeared")
	}
	line, col := find(t, lines, "late 27", 0)
	if err := c.RevealLine(pane, line, col, FindSearch{Text: "late 27"}); err != nil {
		t.Fatal(err)
	}
	if got := inMode(t, c); got != "1" {
		t.Fatalf("pane_in_mode = %q after a reveal, want 1", got)
	}
	if gotLine, _, match := cursorAt(t, c, pane); gotLine != line || match != "late 27" {
		t.Errorf("cursor on line %d (match %q), want line %d", gotLine, match, line)
	}
}

func TestRevealLineEntersCopyMode(t *testing.T) {
	c, pane, lines := revealFixture(t)
	if got := inMode(t, c); got != "0" {
		t.Fatalf("fixture starts in a mode (%q)", got)
	}
	line, col := find(t, lines, "row 40 ", 0)
	if err := c.RevealLine(pane, line, col, FindSearch{Text: "row 40 "}); err != nil {
		t.Fatal(err)
	}
	if got := inMode(t, c); got != "1" {
		t.Fatalf("pane_in_mode = %q after a reveal, want 1", got)
	}
	if gotLine, _, _ := cursorAt(t, c, pane); gotLine != line {
		t.Errorf("cursor on line %d, want %d", gotLine, line)
	}
}
