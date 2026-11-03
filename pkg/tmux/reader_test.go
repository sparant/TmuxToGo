package tmux

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestParseReaderInfo(t *testing.T) {
	got, err := parseReaderInfo("%12 80 24 1500 2000 0\n")
	if err != nil {
		t.Fatal(err)
	}
	want := ReaderInfo{PaneID: "%12", Width: 80, Height: 24, HistSize: 1500, HistLimit: 2000}
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	for _, bad := range []string{"", "%1 80 24", "@1 80 24 0 2000 0", "%1 x 24 0 2000 0"} {
		if _, err := parseReaderInfo(bad); err == nil {
			t.Errorf("%q: expected an error", bad)
		}
	}
}

func TestTrimReaderTextDropsBlankScreenRows(t *testing.T) {
	in := "a\n\x1b[31mb\x1b[39m\n\x1b[0m   \n\n\n"
	if got, want := trimReaderText(in), "a\n\x1b[31mb\x1b[39m\n"; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	if got := trimReaderText("\n \n"); got != "" {
		t.Fatalf("all-blank: got %q", got)
	}
}

func TestTrimTrailingBlanksKeepsColours(t *testing.T) {
	cases := map[string]string{
		"line 998     ":                  "line 998",
		"\x1b[32mline 1\x1b[39m        ": "\x1b[32mline 1\x1b[39m",
		"a   \x1b[0m   \x1b[1;31m  ":     "a\x1b[0m\x1b[1;31m",
		"no trailing":                    "no trailing",
		"ends in m":                      "ends in m",
		"   ":                            "",
	}
	for in, want := range cases {
		if got := trimTrailingBlanks(in); got != want {
			t.Errorf("%q: got %q, want %q", in, got, want)
		}
	}
}

func TestReaderTargetRefusesNonPaneIDs(t *testing.T) {
	s := newCaptureStoreWithRunner(func(args ...string) (string, error) {
		t.Fatalf("tmux must not run for a refused target: %v", args)
		return "", nil
	}, time.Now)
	if _, _, err := s.ReaderStatus("", "=evil", ""); err == nil {
		t.Fatal("expected a refusal")
	}
	if _, err := s.ReaderSnapshot("", ""); err == nil {
		t.Fatal("expected a refusal with neither pane nor window")
	}
}

func TestAnchorCountsLinesAfterIt(t *testing.T) {
	snap := []string{"cut-off", "a", "b", "c", "d", "partial"}
	anchor := readerAnchor(snap) // a, b, c, d: every complete line, when fewer than readerAnchorLines
	if anchor == "" {
		t.Fatal("no anchor")
	}
	cases := []struct {
		name string
		tail []string
		want ReaderNews
	}{
		{"nothing new", []string{"x", "a", "b", "c", "d", "partial"}, ReaderNews{Lines: 0, Found: true}},
		{"the partial line completed, nothing else", []string{"a", "b", "c", "d", "partial-now-complete"}, ReaderNews{Lines: 0, Found: true}},
		{"two new", []string{"a", "b", "c", "d", "partial", "n1", "n2"}, ReaderNews{Lines: 2, Found: true}},
		// The anchor's lines repeated in older output: the LAST occurrence counts.
		{"repeat", []string{"a", "b", "c", "d", "partial", "a", "b", "c", "d", "p", "n1"}, ReaderNews{Lines: 1, Found: true}},
		{"gone", []string{"n1", "n2"}, ReaderNews{}},
		// Reprinted with one line changed (a redraw for a new width): not the same history.
		{"rewritten", []string{"a", "b", "C", "d", "partial"}, ReaderNews{}},
	}
	for _, tc := range cases {
		if got := countAfterAnchor(tc.tail, anchor); got != tc.want {
			t.Errorf("%s: got %+v, want %+v", tc.name, got, tc.want)
		}
	}
	// Too little history to anchor on: every line counts.
	if readerAnchor([]string{"a", "b"}) != "" {
		t.Fatal("expected no anchor")
	}
	if got := countAfterAnchor([]string{"a", "b", "c"}, ""); got != (ReaderNews{Lines: 3, Found: true}) {
		t.Fatalf("no anchor: %+v", got)
	}
	// Trailing spaces do not matter (a re-wrap can change them).
	if historyTail("a  \nb\n", 5)[0] != "a" || historyTail("x\n", 0) != nil {
		t.Fatal("historyTail")
	}
}

// Against a real tmux: the snapshot joins wrapped rows, keeps colour, and a poll
// counts new lines through the two things that defeat counting rows — a full
// history trimming, and the pane being resized — happening together.
func TestLiveReaderSnapshotAndNews(t *testing.T) {
	run, _ := liveTmux(t)
	if _, err := run("set-option", "-g", "history-limit", "200"); err != nil {
		t.Fatal(err)
	}
	if _, err := run("new-window", "-d", "-t", "live", "-n", "rd"); err != nil {
		t.Fatal(err)
	}
	if _, err := run("resize-window", "-t", "live:rd", "-x", "40", "-y", "5"); err != nil {
		t.Fatal(err)
	}
	pane := liveField(t, run, "live:rd", "#{pane_id}")
	long := strings.Repeat("x", 60)
	if _, err := run("send-keys", "-t", pane,
		"clear; for i in $(seq 1 150); do printf '\\033[31mL%s\\033[0m-"+long+"\\n' $i; done", "Enter"); err != nil {
		t.Fatal(err)
	}
	s := newCaptureStoreWithRunner(run, time.Now)
	var shot ReaderShot
	waitFor(t, run, func() bool {
		var err error
		shot, err = s.ReaderSnapshot("", pane)
		return err == nil && strings.Contains(stripSGR(shot.Text), "L150-")
	})
	info, text, anchor := shot.Info, shot.Text, shot.Anchor
	if info.Width != 40 || info.Height != 5 || info.HistLimit != 200 {
		t.Fatalf("geometry: %+v", info)
	}
	plain := stripSGR(text)
	if !strings.Contains(plain, "L140-"+long+"\n") {
		t.Fatalf("wrapped rows were not joined:\n%s", plain)
	}
	if !strings.Contains(text, "\x1b[31m") {
		t.Fatalf("colour lost:\n%q", text)
	}
	if strings.HasSuffix(text, "\n\n") {
		t.Fatalf("blank screen rows not trimmed: %q", text[len(text)-20:])
	}
	if strings.Contains(plain, " \n") {
		t.Fatalf("trailing blanks kept:\n%q", plain)
	}
	if anchor == "" {
		t.Fatal("no anchor")
	}

	_, news, err := s.ReaderStatus("", pane, anchor)
	if err != nil || !news.Found || news.Lines > 1 || news.Screen == "" {
		t.Fatalf("idle poll: %+v %v", news, err)
	}
	// The screen hash is the snapshot's while the screen holds still.
	if news.Screen != shot.Screen {
		t.Fatalf("idle pane: status screen %q, snapshot screen %q", news.Screen, shot.Screen)
	}

	// 40 more lines (80 rows: past the 200-row limit, so tmux trims) and a resize.
	if _, err := run("send-keys", "-t", pane, "for i in $(seq 1 40); do echo M$i-"+long+"; done", "Enter"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, run, func() bool {
		out, _ := run("capture-pane", "-p", "-J", "-t", pane)
		return strings.Contains(out, "M40-")
	})
	if _, err := run("resize-window", "-t", "live:rd", "-x", "100"); err != nil {
		t.Fatal(err)
	}
	idleScreen := news.Screen
	st, news, err := s.ReaderStatus("", pane, anchor)
	if err != nil || st.Width != 100 || news.Screen == idleScreen {
		t.Fatalf("status: %+v %v", st, err)
	}
	// The command line itself, then M1..M40 — less whatever is still on the
	// 5-row screen rather than in the history.
	if !news.Found || news.Lines < 36 || news.Lines > 42 {
		t.Fatalf("after trim + resize: %+v", news)
	}

	// clear-history loses the anchor, and the poll says so.
	if _, err := run("clear-history", "-t", pane); err != nil {
		t.Fatal(err)
	}
	if _, news, _ = s.ReaderStatus("", pane, anchor); news.Found {
		t.Fatalf("after clear-history: %+v", news)
	}
}

func TestMarkLinesKeepsTheCursorLineAndItsContext(t *testing.T) {
	var in []string
	for i := 0; i < 20; i++ {
		in = append(in, fmt.Sprintf("l%d  ", i))
	}
	got := markLines(strings.Join(in, "\n")+"\n", 100)
	if len(got) != ReaderMarkContext+1 || got[len(got)-1] != "l19" || got[0] != "l11" {
		t.Fatalf("got %q", got)
	}
	// A short history: everything, the first line included.
	got = markLines("a\nb\n$ \n", 0)
	if strings.Join(got, "|") != "a|b|$" {
		t.Fatalf("got %q", got)
	}
}

func TestLiveReaderMarkReadsTheCursorLine(t *testing.T) {
	run, _ := liveTmux(t)
	if _, err := run("new-window", "-d", "-t", "live", "-n", "mk"); err != nil {
		t.Fatal(err)
	}
	pane := liveField(t, run, "live:mk", "#{pane_id}")
	if _, err := run("send-keys", "-t", pane, "clear; for i in $(seq 1 30); do echo mk-$i; done; printf 'TAIL'", "Enter"); err != nil {
		t.Fatal(err)
	}
	s := newCaptureStoreWithRunner(run, time.Now)
	var lines []string
	waitFor(t, run, func() bool {
		var err error
		_, lines, err = s.ReaderMark("", pane)
		return err == nil && len(lines) > 0 && strings.HasPrefix(lines[len(lines)-1], "TAIL")
	})
	if len(lines) != ReaderMarkContext+1 || lines[len(lines)-2] != "mk-30" || lines[0] != "mk-23" {
		t.Fatalf("lines %q", lines)
	}
}

func TestMarkRowIsCopyModesCursorInCopyMode(t *testing.T) {
	for _, c := range []struct {
		cur, copyY, scroll string
		want               int
		ok                 bool
	}{
		{"12", "-", "-", 12, true},   // normal mode: the pane's cursor
		{"12", "5", "0", 5, true},    // copy mode at the bottom: its cursor row
		{"12", "5", "40", -35, true}, // scrolled 40 up: 35 lines into the history
		{"x", "-", "-", 0, false},
	} {
		got, ok := markRow(c.cur, c.copyY, c.scroll)
		if ok != c.ok || (ok && got != c.want) {
			t.Errorf("markRow(%q, %q, %q) = %d, %v; want %d, %v", c.cur, c.copyY, c.scroll, got, ok, c.want, c.ok)
		}
	}
}

func TestLiveReaderMarkInCopyModeReadsCopyModesLine(t *testing.T) {
	run, _ := liveTmux(t)
	if _, err := run("new-window", "-d", "-t", "live", "-n", "mkc"); err != nil {
		t.Fatal(err)
	}
	pane := liveField(t, run, "live:mkc", "#{pane_id}")
	if _, err := run("send-keys", "-t", pane, "clear; for i in $(seq 1 200); do echo cm-$i; done", "Enter"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, run, func() bool {
		out, _ := run("capture-pane", "-p", "-t", pane)
		return strings.Contains(out, "cm-200")
	})
	// Copy mode, scrolled up, the cursor on the top line of the screen.
	if _, err := run("copy-mode", "-t", pane); err != nil {
		t.Fatal(err)
	}
	if _, err := run("send-keys", "-t", pane, "-X", "scroll-up"); err != nil {
		t.Fatal(err)
	}
	if _, err := run("send-keys", "-t", pane, "-X", "top-line"); err != nil {
		t.Fatal(err)
	}
	top := liveField(t, run, pane, "#{scroll_position} #{copy_cursor_y}")
	s := newCaptureStoreWithRunner(run, time.Now)
	_, lines, err := s.ReaderMark("", pane)
	if err != nil {
		t.Fatal(err)
	}
	screen, _ := run("capture-pane", "-p", "-t", pane, "-S", "-1000")
	last := lines[len(lines)-1]
	if !strings.HasPrefix(last, "cm-") || strings.Contains(last, "cm-200") {
		t.Fatalf("copy mode at %q: marked %q (lines %q)\n%s", top, last, lines, screen[len(screen)-200:])
	}
}
