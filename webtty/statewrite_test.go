package webtty

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
)

// casStore stands in for the tmux server's options; casCtrl for one connection's
// controller on it.
type casStore struct {
	mu   sync.Mutex
	opts map[string]string
	// interfere, when set, runs once just before the next swap: another tmuxtogo
	// process writing between this one's read and its swap.
	interfere func(*casStore)
}

type casCtrl struct {
	failCtrl
	s *casStore
}

func (c *casCtrl) StateOption() string { return "@ttg_state_desktop-default" }
func (c *casCtrl) ExactGlobalOption(name string) (string, error) {
	c.s.mu.Lock()
	defer c.s.mu.Unlock()
	return c.s.opts[name], nil
}
func (c *casCtrl) CompareAndSetGlobalOption(name, old, val string) (bool, error) {
	c.s.mu.Lock()
	defer c.s.mu.Unlock()
	if f := c.s.interfere; f != nil {
		c.s.interfere = nil
		f(c.s)
	}
	if c.s.opts[name] != old {
		return false, nil
	}
	c.s.opts[name] = val
	return true, nil
}

func casConn(t *testing.T, s *casStore) (*WebTTY, *recordMaster) {
	t.Helper()
	m := &recordMaster{}
	wt, err := New(m, nil)
	if err != nil {
		t.Fatal(err)
	}
	wt.SetTmuxController(&casCtrl{s: s})
	return wt, m
}

func put(t *testing.T, wt *WebTTY, typ byte, blob string) {
	t.Helper()
	if err := wt.handleTmuxMessage(typ, []byte(blob)); err != nil {
		t.Fatal(err)
	}
}

func answers(t *testing.T, m *recordMaster) []stateResult {
	t.Helper()
	var out []stateResult
	for _, f := range m.sent() {
		if f[0] != TmuxStateResult {
			continue
		}
		var r stateResult
		if err := json.Unmarshal(f[1:], &r); err != nil {
			t.Fatal(err)
		}
		out = append(out, r)
	}
	return out
}

const own = "@ttg_state_desktop-default"

func TestAStaleBasedWriteIsRefusedWithTheStoredBlob(t *testing.T) {
	s := &casStore{opts: map[string]string{}}
	a, am := casConn(t, s)
	b, bm := casConn(t, s)
	put(t, a, TmuxSetState, `{"v":1,"rev":1,"casBase":0,"casId":"a1","x":"a"}`)
	// B built on nothing too, and claims the same rev.
	put(t, b, TmuxSetState, `{"v":1,"rev":1,"casBase":0,"casId":"b1","y":"b"}`)
	if got := s.opts[own]; got != `{"rev":1,"v":1,"x":"a"}` {
		t.Fatalf("stored %s", got)
	}
	r := answers(t, bm)
	if len(r) != 1 || r[0].OK || r[0].ID != "b1" || r[0].Rev != 1 || string(r[0].State) != s.opts[own] || r[0].Option != "state" {
		t.Fatalf("answer to the stale write: %+v", r)
	}
	if r := answers(t, am); len(r) != 1 || !r[0].OK || r[0].Rev != 1 || r[0].State != nil {
		t.Fatalf("answer to the first write: %+v", r)
	}
	// Rebased, it is the next number; a number above the stored one is no better than below.
	put(t, b, TmuxSetState, `{"v":1,"rev":9,"casBase":8,"casId":"b2","y":"b"}`)
	put(t, b, TmuxSetState, `{"v":1,"rev":2,"casBase":1,"casId":"b3","x":"a","y":"b","h":"<&>"}`)
	if got := s.opts[own]; got != `{"h":"<&>","rev":2,"v":1,"x":"a","y":"b"}` {
		t.Fatalf("stored %s", got)
	}
	if r := answers(t, bm); r[1].OK || !r[2].OK || r[2].Rev != 2 {
		t.Fatalf("answers: %+v", r)
	}
}

func TestTheServerNumbersABasedWrite(t *testing.T) {
	for _, tc := range []struct{ cur, put, want string }{
		{`{"rev":5}`, `{"rev":99,"casBase":5,"casId":"i"}`, `{"rev":6}`},
		// Nothing stored: a seed keeps the rev the page had reached.
		{``, `{"rev":41,"casBase":0,"casId":"i"}`, `{"rev":41}`},
		{`{"v":1}`, `{"casBase":0,"casId":"i"}`, `{"rev":1}`},
	} {
		s := &casStore{opts: map[string]string{"@ttg_common_state": tc.cur}}
		wt, _ := casConn(t, s)
		put(t, wt, TmuxSetCommonState, tc.put)
		if got := s.opts["@ttg_common_state"]; got != tc.want {
			t.Fatalf("stored %q put %q: %q, want %q", tc.cur, tc.put, got, tc.want)
		}
	}
}

func TestAChainedWriteFallsWithTheOneBeforeIt(t *testing.T) {
	s := &casStore{opts: map[string]string{own: `{"rev":4,"x":"other"}`}}
	wt, m := casConn(t, s)
	put(t, wt, TmuxSetState, `{"rev":4,"casBase":3,"casId":"1","x":"a"}`) // stale
	// Sent before that answer came: its base is the stored rev, but not our blob.
	put(t, wt, TmuxSetState, `{"rev":5,"casBase":4,"casId":"2","casAfter":"1","x":"a2"}`)
	if got := s.opts[own]; got != `{"rev":4,"x":"other"}` {
		t.Fatalf("the chained write landed: %s", got)
	}
	put(t, wt, TmuxSetState, `{"rev":5,"casBase":4,"casId":"3","x":"b"}`)
	put(t, wt, TmuxSetState, `{"rev":6,"casBase":5,"casId":"4","casAfter":"3","x":"c"}`)
	if got := s.opts[own]; got != `{"rev":6,"x":"c"}` {
		t.Fatalf("an accepted chain did not land: %s", got)
	}
	var ok []bool
	for _, r := range answers(t, m) {
		ok = append(ok, r.OK)
	}
	if fmt.Sprint(ok) != "[false false true true]" {
		t.Fatalf("answers %v", ok)
	}
}

func TestAWriteLosingTheSwapToAnotherProcessIsJudgedAgain(t *testing.T) {
	other := func(s *casStore) { s.opts[own] = `{"rev":2,"x":"other process"}` }
	for _, p := range []string{`{"rev":2,"casBase":1,"casId":"i","x":"mine"}`, `{"rev":2,"x":"mine, an old page"}`} {
		s := &casStore{opts: map[string]string{own: `{"rev":1}`}, interfere: other}
		wt, _ := casConn(t, s)
		put(t, wt, TmuxSetState, p)
		if got := s.opts[own]; got != `{"rev":2,"x":"other process"}` {
			t.Fatalf("put %s clobbered the other process: %s", p, got)
		}
	}
}

func TestAnOldPagesWriteKeepsItsRuleOnBothBlobs(t *testing.T) {
	for typ, opt := range map[byte]string{TmuxSetState: own, TmuxSetCommonState: "@ttg_common_state"} {
		s := &casStore{opts: map[string]string{opt: `{"rev":7,"x":"kept"}`}}
		wt, m := casConn(t, s)
		put(t, wt, typ, `{"rev":7,"x":"same rev"}`)
		put(t, wt, typ, `{"rev":3,"x":"older"}`)
		if s.opts[opt] != `{"rev":7,"x":"kept"}` {
			t.Fatalf("%s clobbered: %s", opt, s.opts[opt])
		}
		put(t, wt, typ, `{"rev":8,"x":"newer"}`)
		if s.opts[opt] != `{"rev":8,"x":"newer"}` {
			t.Fatalf("%s not written: %s", opt, s.opts[opt])
		}
		if len(answers(t, m)) != 0 {
			t.Fatalf("an old page was answered")
		}
	}
}

func TestARefusalForAnyReasonIsAnswered(t *testing.T) {
	s := &casStore{opts: map[string]string{}}
	wt, m := casConn(t, s)
	put(t, wt, TmuxSetCommonState, `{"casBase":0,"casId":"big","x":"`+strings.Repeat("x", 17*1024)+`"}`)
	r := answers(t, m)
	if len(r) != 1 || r[0].OK || r[0].Error == "" || r[0].ID != "big" {
		t.Fatalf("answers: %+v", r)
	}
}

// Every writer reads, adds its own key to what it read, and writes on that base,
// again when refused: no key may be lost and the rev counts the accepted writes.
func TestConcurrentConnectionsLoseNothing(t *testing.T) {
	s := &casStore{opts: map[string]string{}}
	const writers, each = 8, 20
	var wg sync.WaitGroup
	for w := 0; w < writers; w++ {
		wt, m := casConn(t, s)
		wg.Add(1)
		go func(w int) {
			defer wg.Done()
			c := &casCtrl{s: s}
			for n, tries := 0, 0; n < each; tries++ {
				cur, _ := c.ExactGlobalOption(own)
				blob := map[string]any{}
				if cur != "" {
					if err := json.Unmarshal([]byte(cur), &blob); err != nil {
						t.Error(err)
						return
					}
				}
				base := stateRev(cur)
				blob[fmt.Sprintf("k%d-%d", w, n)] = 1
				blob["casBase"], blob["casId"] = base, fmt.Sprint(tries)
				b, _ := json.Marshal(blob)
				if err := wt.handleTmuxMessage(TmuxSetState, b); err != nil {
					t.Error(err)
					return
				}
				f := m.sent()
				var r stateResult
				json.Unmarshal(f[len(f)-1][1:], &r)
				if r.OK {
					n++
				}
			}
		}(w)
	}
	wg.Wait()
	blob := map[string]any{}
	json.Unmarshal([]byte(s.opts[own]), &blob)
	if len(blob) != writers*each+1 || stateRev(s.opts[own]) != writers*each {
		t.Fatalf("%d keys, rev %d; want %d keys, rev %d", len(blob)-1, stateRev(s.opts[own]), writers*each, writers*each)
	}
}
