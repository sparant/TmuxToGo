package tmux

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"tmuxtogo/pkg/tmuxtext"
)

// Values past the 16 KiB a tmux command holds (item 310), against a real tmux, in a
// POSIX locale.

func posixLocale(t *testing.T) {
	t.Setenv("LANG", "C")
	t.Setenv("LC_ALL", "C")
	t.Setenv("LC_CTYPE", "C")
}

// awkward is a JSON blob of about n bytes holding what a command or a format could
// mangle, spread so that pieces start and end on different parts of it.
func awkward(n int, tag string) string {
	const bit = "café ◍ \U0001F600 #{pane_id} #(date) ## %H , } $HOME ${X} ~ ; -x '\\\" "
	q, _ := json.Marshal(strings.Repeat(bit, n/len(bit)+1))
	s := string(q[1 : len(q)-1])
	for len(s) > n {
		_, w := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-w]
	}
	s = strings.TrimRight(s, `\`)
	return `{"tag":"` + tag + `","n":"` + s + `"}`
}

func TestPiecesJoinToTheValueAndFitACommand(t *testing.T) {
	for _, v := range []string{"", "a", strings.Repeat("x", argPiece), strings.Repeat("é◍\U0001F600", 9000), strings.Repeat("\x80", 30000)} {
		p := pieces(v)
		if strings.Join(p, "") != v {
			t.Fatalf("pieces of %d bytes do not join to it", len(v))
		}
		for _, s := range p {
			if len(s) > argPiece || (utf8.ValidString(v) && !utf8.ValidString(s)) {
				t.Fatalf("a piece of %d bytes, valid=%v", len(s), utf8.ValidString(s))
			}
		}
	}
}

func TestLiveLargeStateSwapKeepsValuesExact(t *testing.T) {
	posixLocale(t)
	socket, open := casServer(t)
	c := open()
	const opt = "@ttg_state_desktop-default"
	old := ""
	// A piece that ends in ';', one that is nothing but ';' and one that starts '-'.
	edges := strings.Repeat("a", argPiece-1) + ";" + "-b" + strings.Repeat("c", argPiece-3) + `\;` + ";"
	for _, v := range []string{awkward(17000, "a"), awkward(40000, "b"), edges, awkward(64*1024, "c"), `{"small":1}`, awkward(64*1024, "d")} {
		if won, err := c.CompareAndSetGlobalOption(opt, old+"x", v); err != nil || won {
			t.Fatalf("a wrong old value won (%v, %v) for %d bytes", won, err, len(v))
		}
		if won, err := c.CompareAndSetGlobalOption(opt, old, v); err != nil || !won {
			t.Fatalf("swap to %d bytes: %v, %v", len(v), won, err)
		}
		got, err := c.ExactGlobalOption(opt)
		if err != nil || got != v {
			t.Fatalf("stored %d bytes (%v), want %d; %s", len(got), err, len(v), firstDiff(got, v))
		}
		old = v
	}
	all, err := runTmuxOn(socket, "show-options", "-g")
	if err != nil || strings.Contains(all, scratchPrefix) {
		t.Fatalf("scratch options left behind (%v)", err)
	}
}

func firstDiff(a, b string) string {
	i := 0
	for i < len(a) && i < len(b) && a[i] == b[i] {
		i++
	}
	lo := max(i-20, 0)
	return fmt.Sprintf("differ at %d: %q / %q", i, a[lo:min(i+20, len(a))], b[lo:min(i+20, len(b))])
}

// A large value is compared whole: writers that differ only past the first piece
// still cannot both win.
func TestLiveLargeStateSwapIsAtomicAcrossClients(t *testing.T) {
	_, open := casServer(t)
	const writers, each = 5, 8
	const opt = "@ttg_common_state"
	head := strings.Repeat("h", 40000) + " "
	var wg sync.WaitGroup
	for w := 0; w < writers; w++ {
		c := open()
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := 0; n < each; {
				cur, err := c.ExactGlobalOption(opt)
				if err != nil {
					t.Error(err)
					return
				}
				var v int
				fmt.Sscan(strings.TrimPrefix(cur, head), &v)
				won, err := c.CompareAndSetGlobalOption(opt, cur, head+fmt.Sprint(v+1))
				if err != nil {
					t.Error(err)
					return
				}
				if won {
					n++
				}
			}
		}()
	}
	wg.Wait()
	got, _ := open().ExactGlobalOption(opt)
	if got != head+fmt.Sprint(writers*each) {
		t.Fatalf("stored …%s after %d won swaps", strings.TrimPrefix(got, head), writers*each)
	}
}

// The other options and the paste buffers that can grow past one command, and the
// layout that carries them to the page.
func TestLiveLargeValuesElsewhere(t *testing.T) {
	posixLocale(t)
	socket, open := casServer(t)
	c := open()
	defer func(s *ServicesStore) { ServerServices = s }(ServerServices)
	ServerServices = NewServicesStore(filepath.Join(t.TempDir(), "settings.json"))

	// @ttg_services: one line, readable by the launcher.
	var list []string
	for i := 0; i < 60; i++ {
		list = append(list, fmt.Sprintf(`{"name":"s%d","port":%d,"path":"/café/$v/%s"}`, i, 8000+i, strings.Repeat("p", 230)))
	}
	services := "[" + strings.Join(list, ",") + "]"
	if err := c.SetServices(services); err != nil {
		t.Fatalf("services of %d bytes: %v", len(services), err)
	}
	out, err := runTmuxOn(socket, "show-options", "-gqv", ServicesOption)
	if err != nil || tmuxtext.JSON(strings.TrimSuffix(out, "\n")) != services {
		t.Fatalf("services read back %d bytes (%v), want %d", len(out), err, len(services))
	}

	// The scrollback marks (a server option, read, patched and written back).
	var marks []json.RawMessage
	for i := 0; i < 60; i++ {
		marks = append(marks, json.RawMessage(fmt.Sprintf(`{"id":"m%d","text":"café ◍ $HOME %s"}`, i, strings.Repeat("m", 600))))
	}
	for _, m := range marks { // one patch each: every read must give back what was written
		if err := c.PatchMarks([]json.RawMessage{m}, nil); err != nil {
			t.Fatalf("marks patch: %v", err)
		}
	}
	wantMarks, _ := json.Marshal(marks)

	state, common := awkward(64*1024, "own"), awkward(16*1024, "common")
	if err := c.SetGlobalOption(c.StateOption(), state); err != nil {
		t.Fatalf("set a %d byte option: %v", len(state), err)
	}
	if err := c.SetGlobalOption(CommonStateOption, common); err != nil {
		t.Fatal(err)
	}
	if err := c.RefreshLayout(); err != nil {
		t.Fatal(err)
	}
	l := c.GetLayout()
	if string(l.State) != state {
		t.Fatalf("layout state: %s", firstDiff(string(l.State), state))
	}
	if string(l.Common) != common {
		t.Fatalf("layout common: %s", firstDiff(string(l.Common), common))
	}
	if string(l.Marks) != string(wantMarks) {
		t.Fatalf("layout marks (%d bytes): %s", len(l.Marks), firstDiff(string(l.Marks), string(wantMarks)))
	}

	// A session's new-window menu.
	var cmds []NewCmd
	for i := 0; i < 40; i++ {
		cmds = append(cmds, NewCmd{Label: fmt.Sprintf("café %d", i), Cmd: "echo $HOME | " + strings.Repeat("c", 500)})
	}
	if err := c.SetSessionNewCmds("cas", cmds); err != nil {
		t.Fatalf("a long new-window menu: %v", err)
	}
	enc, _ := encodeNewCmds(cmds)
	out, err = runTmuxOn(socket, "show-options", "-t", "cas:", "-qv", newCmdsOption)
	if got := decodeNewCmds(out); err != nil || len(got) != len(cmds) || got[39] != cmds[39] {
		t.Fatalf("menu of %d bytes read back as %d bytes (%v)", len(enc), len(out), err)
	}

	// Paste buffers: a new automatic one, and a ring slot.
	text := strings.Repeat("café ◍ #{x} $HOME ;\n", 4000) + "end;"
	ref, err := c.SetBuffer(text)
	if err != nil {
		t.Fatalf("a %d byte buffer: %v", len(text), err)
	}
	if got, err := c.ReadBuffer(ref.Name); err != nil || got != text {
		t.Fatalf("buffer: %v; %s", err, firstDiff(got, text))
	}
	slot, err := c.SetSlot(1, text+"2", 2)
	if err != nil {
		t.Fatalf("a long ring slot: %v", err)
	}
	if got, err := c.ReadBuffer(slot.Name); err != nil || got != text+"2" {
		t.Fatalf("slot: %v; %s", err, firstDiff(got, text+"2"))
	}
	// A short clip that ends in ';'.
	ref, err = c.SetBuffer("a;")
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := c.ReadBuffer(ref.Name); got != "a;" {
		t.Fatalf("short buffer: %q", got)
	}

	all, err := runTmuxOn(socket, "show-options", "-g")
	all2, err2 := runTmuxOn(socket, "show-options", "-s")
	all3, err3 := runTmuxOn(socket, "show-options", "-t", "cas:")
	if err != nil || err2 != nil || err3 != nil || strings.Contains(all+all2+all3, scratchPrefix) {
		t.Fatalf("scratch options left behind (%v %v %v)", err, err2, err3)
	}
}

// A large state written by another process reaches a connection's layout through the
// control client's subscription.
func TestLiveWatcherCarriesALargeState(t *testing.T) {
	posixLocale(t)
	r := startLiveRig(t, true, time.Hour)
	other := newControllerWithRunner("live", false, "", r.ext)
	for i, n := range []int{20000, 64 * 1024} {
		v := awkward(n, fmt.Sprintf("w%d", i))
		t0 := time.Now()
		if err := other.setUserOption([]string{"-g"}, StateOptionDefault, v); err != nil {
			t.Fatal(err)
		}
		r.await(t, "a large state", t0, func(l *Layout) bool { return string(l.State) == v })
	}
	if n := r.w.PollRefreshes.Load(); n != 0 {
		t.Fatalf("polled %d times with a control client attached", n)
	}
}
