package tmux

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestCaptureNameRoundTrip(t *testing.T) {
	name, ok := CaptureName("@12", 1731942000123, "build logs/α")
	if !ok || name != "tmuxtogo-cap-w12-1731942000123-build-logs" {
		t.Fatalf("name = %q %v", name, ok)
	}
	win, ms, slug, ok := ParseCaptureName(name)
	if !ok || win != "@12" || ms != 1731942000123 || slug != "build-logs" {
		t.Fatalf("parse = %q %d %q %v", win, ms, slug, ok)
	}
	if _, ok := CaptureName("%3", 1731942000123, "x"); ok {
		t.Fatal("a pane id is not a window id")
	}
	for _, bad := range []string{"buffer0", "tmuxtogo-cap-", "tmuxtogo-cap-w1-12-x", "tmuxtogo-cap-wx-1731942000123-a", "tmuxtogo-cap-w1-1731942000123-a b"} {
		if _, _, _, ok := ParseCaptureName(bad); ok {
			t.Errorf("%q must not parse", bad)
		}
	}
	if !IsCaptureName("tmuxtogo-cap-anything") || IsCaptureName("buffer3") {
		t.Fatal("IsCaptureName")
	}
	if s := CaptureSlug(strings.Repeat("ab ", 40)); len(s) > 40 || strings.HasSuffix(s, "-") {
		t.Fatalf("slug %q", s)
	}
}

// fakeCaptures is a tiny tmux behind the runner seam for the stored reader reads.
type fakeCaptures struct {
	calls   [][]string
	bufs    map[string]string
	paneOut string
}

func (f *fakeCaptures) run(args ...string) (string, error) {
	f.calls = append(f.calls, args)
	if f.bufs == nil {
		f.bufs = map[string]string{}
	}
	switch args[0] {
	case "list-panes", "list-windows":
		return "", fmt.Errorf("none")
	case "show-buffer":
		t, ok := f.bufs[args[2]]
		if !ok {
			return "", fmt.Errorf("no buffer")
		}
		return t, nil
	case "display-message":
		if len(args) < 8 { // a lone pane-info read, not the snapshot's command list
			return "%7 100 30 5 2000 0\n", nil
		}
	}
	// The snapshot list: display-message ; capture ; marker ; capture ; marker ; capture [-b] ; show-buffer
	var mark string
	for i, a := range args {
		if a == "display-message" && i+3 < len(args) && strings.HasPrefix(args[i+2], "tmuxtogo-reader-") {
			mark = args[i+2]
		}
	}
	var b strings.Builder
	b.WriteString("%7 100 30 5 2000 0\n")
	b.WriteString("h1\nh2\nh3\n" + mark + "\nscreen\n" + mark + "\n")
	body := "\x1b[31mred\x1b[39m  \nplain   \n\n\n"
	for i, a := range args {
		if a == "-b" && i+1 < len(args) {
			f.bufs[args[i+1]] = body
		}
	}
	b.WriteString(body)
	return b.String(), nil
}

func TestReaderSnapshotStoredKeepsTheBufferAndReadsItBack(t *testing.T) {
	f := &fakeCaptures{}
	s := newCaptureStoreWithRunner(f.run, time.Now)
	name := "tmuxtogo-cap-w4-1731942000123-build"
	shot, err := s.ReaderSnapshotStored("@4", "%7", name)
	if err != nil {
		t.Fatal(err)
	}
	if shot.Text != "\x1b[31mred\x1b[39m\nplain\n" {
		t.Fatalf("text %q", shot.Text)
	}
	if f.bufs[name] == "" {
		t.Fatal("capture-pane -b never named the buffer")
	}
	// -b and show-buffer, in one command list, and no -p on the stored capture.
	joined := strings.Join(f.calls[0], " ")
	if !strings.Contains(joined, "-J -S - -b "+name) || !strings.Contains(joined, "capture-pane -p -e -J -S -") {
		t.Fatalf("snapshot list must store and print: %s", joined)
	}
	if strings.Contains(joined, "show-buffer") {
		t.Fatalf("tmux 3.2 cannot show-buffer after display-message in a list: %s", joined)
	}
	if _, err := s.ReaderSnapshotStored("@4", "%7", "buffer0"); err == nil {
		t.Fatal("a non-capture name must be refused")
	}
	back, err := s.ReaderRestore(name)
	if err != nil || back.Text != shot.Text || back.Info.Width != 100 || back.Anchor != "" {
		t.Fatalf("restore %v %#v", err, back)
	}
	if _, err := s.ReaderRestore("tmuxtogo-cap-w4-1731942000999-gone"); err == nil {
		t.Fatal("a missing buffer must be an error")
	}
	if _, err := s.ReaderRestore("buffer0"); err == nil {
		t.Fatal("restore must refuse other buffers")
	}
}

func TestReaderRestoreOfAClosedWindowUsesTheDefaultWidth(t *testing.T) {
	f := &fakeCaptures{bufs: map[string]string{"tmuxtogo-cap-w9-1731942000123-x": "a\n"}}
	s := newCaptureStoreWithRunner(func(args ...string) (string, error) {
		if args[0] == "display-message" {
			return "", fmt.Errorf("can't find window")
		}
		return f.run(args...)
	}, time.Now)
	got, err := s.ReaderRestore("tmuxtogo-cap-w9-1731942000123-x")
	if err != nil || got.Info.Width != defaultCaptureWidth || got.Text != "a\n" {
		t.Fatalf("%v %#v", err, got)
	}
}

func raw(s ...string) []json.RawMessage {
	var out []json.RawMessage
	for _, x := range s {
		out = append(out, json.RawMessage(x))
	}
	return out
}

func TestApplyMarksPatch(t *testing.T) {
	cur := applyMarksPatch("", raw(`{"id":"a","t":1}`, `{"id":"b","t":2}`), nil)
	if cur != `[{"id":"a","t":1},{"id":"b","t":2}]` {
		t.Fatalf("add: %s", cur)
	}
	// replace by id keeps the place; remove drops; junk is ignored.
	cur = applyMarksPatch(cur, raw(`{"id":"a","t":9}`, `{"nope":1}`, `7`), []string{"b"})
	if cur != `[{"id":"a","t":9}]` {
		t.Fatalf("patch: %s", cur)
	}
	if got := applyMarksPatch(cur, nil, []string{"a"}); got != "" {
		t.Fatalf("empty: %q", got)
	}
	// A put of an id removed in the same patch is dropped (the removal wins).
	if got := applyMarksPatch("", raw(`{"id":"z"}`), []string{"z"}); got != "" {
		t.Fatalf("remove wins: %q", got)
	}
	// The oldest marks go first past MaxMarks.
	var many []json.RawMessage
	for i := 0; i < MaxMarks+5; i++ {
		many = append(many, json.RawMessage(fmt.Sprintf(`{"id":"m%d"}`, i)))
	}
	var list []map[string]string
	if err := json.Unmarshal([]byte(applyMarksPatch("", many, nil)), &list); err != nil || len(list) != MaxMarks || list[0]["id"] != "m5" {
		t.Fatalf("cap: %d %v", len(list), err)
	}
	// And past the byte budget.
	fat := strings.Repeat("x", 40*1024)
	got := applyMarksPatch("", raw(fmt.Sprintf(`{"id":"p","x":"%s"}`, fat), fmt.Sprintf(`{"id":"q","x":"%s"}`, fat), fmt.Sprintf(`{"id":"r","x":"%s"}`, fat)), nil)
	if len(got) > MaxMarksBytes || !strings.Contains(got, `"id":"r"`) || strings.Contains(got, `"id":"p"`) {
		t.Fatalf("bytes: %d", len(got))
	}
}

func TestPatchMarksWritesTheServerOption(t *testing.T) {
	opt := ""
	var calls [][]string
	c := newControllerWithRunner("s", false, "", func(args ...string) (string, error) {
		calls = append(calls, args)
		switch args[0] {
		case "show-options":
			if opt == "" {
				return "", nil
			}
			return opt + "\n", nil
		case "set-option":
			if args[1] == "-su" {
				opt = ""
			} else {
				opt = args[3]
			}
		}
		return "", nil
	})
	if err := c.PatchMarks(raw(`{"id":"a"}`), nil); err != nil || opt != `[{"id":"a"}]` {
		t.Fatalf("%v %q", err, opt)
	}
	if err := c.PatchMarks(raw(`{"id":"b"}`), nil); err != nil || opt != `[{"id":"a"},{"id":"b"}]` {
		t.Fatalf("second client's patch must keep the first's: %v %q", err, opt)
	}
	if err := c.PatchMarks(nil, []string{"a", "b"}); err != nil || opt != "" {
		t.Fatalf("clear: %v %q", err, opt)
	}
	for _, call := range calls {
		if call[0] == "set-option" && call[1] != "-s" && call[1] != "-su" {
			t.Fatalf("marks are server-scoped: %v", call)
		}
	}
}
