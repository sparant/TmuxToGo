package webtty

import (
	"bytes"
	"encoding/json"
	"log"
	"strings"
	"testing"

	"tmuxtogo/pkg/tmux"
)

const traceSecret = "SECRET-MARKER-7d2e"

// traceCtrl answers a trace with a command line holding the marker, as the real
// controller would for `mysql -p<marker>` (pkg/tmux TestAppTraceSecretOnlyInReply).
type traceCtrl struct {
	failCtrl
	asked     int
	mine      []tmux.Application
	server    []tmux.Application
	hasServer bool
	err       error
	apps      [][]tmux.Application
	groups    []json.RawMessage
}

func (c *traceCtrl) AppTrace(mine, server []tmux.Application, hasServer bool) (tmux.AppTrace, error) {
	c.asked++
	c.mine, c.server, c.hasServer = mine, server, hasServer
	if c.err != nil {
		return tmux.AppTrace{}, c.err
	}
	return tmux.Trace([]string{"mysql", "-p" + traceSecret}, tmux.DraftRules(mine, "mine")), nil
}

func (c *traceCtrl) SetSequenceGroups(apps []tmux.Application, groups json.RawMessage) error {
	c.apps, c.groups = append(c.apps, apps), append(c.groups, groups)
	return nil
}

func captureLog(t *testing.T) *bytes.Buffer {
	var buf bytes.Buffer
	prev, flags := log.Writer(), log.Flags()
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(prev); log.SetFlags(flags) })
	return &buf
}

func traceReplies(m *recordMaster) []map[string]json.RawMessage {
	var out []map[string]json.RawMessage
	for _, f := range m.sent() {
		if len(f) > 0 && f[0] == TmuxAppTrace {
			var r map[string]json.RawMessage
			_ = json.Unmarshal(f[1:], &r)
			out = append(out, r)
		}
	}
	return out
}

func newTraceWebTTY(t *testing.T, write bool) (*WebTTY, *recordMaster, *traceCtrl) {
	m := &recordMaster{}
	wt, err := New(m, nil)
	if err != nil {
		t.Fatal(err)
	}
	wt.permitWrite = write
	c := &traceCtrl{failCtrl: failCtrl{layout: &tmux.Layout{}}}
	wt.SetTmuxController(c)
	return wt, m, c
}

// The command line reaches the connection only as the answer to its own request; no
// other frame and no log line carries it.
func TestAppTraceSecretOnlyInReply(t *testing.T) {
	logs := captureLog(t)
	wt, m, c := newTraceWebTTY(t, true)
	req := `{"id":"r1","mine":[{"key":"db","name":"DB","match":["^mysql"]},{"key":"x","match":["("]}]}`
	if err := wt.handleMasterReadEvent(append([]byte{TmuxAppTraceRequest}, req...)); err != nil {
		t.Fatal(err)
	}
	reps := traceReplies(m)
	if len(reps) != 1 || string(reps[0]["id"]) != `"r1"` {
		t.Fatalf("replies: %v", reps)
	}
	var tr tmux.AppTrace
	if err := json.Unmarshal(reps[0]["trace"], &tr); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(tr.Levels[0].Line, traceSecret) || tr.Result.Key != "db" || len(tr.Errors) != 1 {
		t.Errorf("trace: %+v", tr)
	}
	if c.hasServer || len(c.mine) != 2 {
		t.Errorf("request passed on: mine=%d hasServer=%v", len(c.mine), c.hasServer)
	}
	for _, f := range m.sent() {
		if f[0] != TmuxAppTrace && bytes.Contains(f, []byte(traceSecret)) {
			t.Errorf("frame %q carries the command line", f[0])
		}
	}
	if strings.Contains(logs.String(), traceSecret) || strings.Contains(logs.String(), "mysql") {
		t.Errorf("logged: %s", logs.String())
	}
	// server given: passed on as the server layer for this answer.
	_ = wt.handleMasterReadEvent(append([]byte{TmuxAppTraceRequest}, `{"id":2,"mine":[],"server":[{"key":"s","match":["a"]}]}`...))
	if !c.hasServer || len(c.server) != 1 {
		t.Errorf("server: %+v %v", c.server, c.hasServer)
	}
}

// A read-only connection is refused at the gate: nothing is traced or sent.
func TestAppTraceReadOnlyRefused(t *testing.T) {
	logs := captureLog(t)
	wt, m, c := newTraceWebTTY(t, false)
	if err := wt.handleMasterReadEvent(append([]byte{TmuxAppTraceRequest}, `{"id":"r1","mine":[]}`...)); err != nil {
		t.Fatal(err)
	}
	if c.asked != 0 || len(m.sent()) != 0 {
		t.Errorf("read-only: asked=%d frames=%d", c.asked, len(m.sent()))
	}
	if strings.Contains(logs.String(), traceSecret) {
		t.Errorf("logged: %s", logs.String())
	}
}

// Refusals are answered with the request's id and a reason, never traced.
func TestAppTraceRefusals(t *testing.T) {
	wt, m, c := newTraceWebTTY(t, true)
	big := `{"id":"big","mine":[{"key":"k","match":["` + strings.Repeat("a", 17*1024) + `"]}]}`
	for _, p := range []string{big, `not json`, `{"mine":[]}`, `{"id":{"x":1},"mine":[]}`} {
		_ = wt.handleMasterReadEvent(append([]byte{TmuxAppTraceRequest}, p...))
	}
	c.err = tmux.ErrNoActivePane
	_ = wt.handleMasterReadEvent(append([]byte{TmuxAppTraceRequest}, `{"id":"np","mine":[]}`...))
	reps := traceReplies(m)
	if len(reps) != 5 {
		t.Fatalf("replies: %d", len(reps))
	}
	want := []string{`"big"`, `null`, `null`, `null`, `"np"`}
	for i, r := range reps {
		if string(r["id"]) != want[i] || len(r["error"]) == 0 || r["trace"] != nil {
			t.Errorf("reply %d: %s", i, mustJSON(r))
		}
	}
	if !strings.Contains(string(reps[0]["error"]), "16 KB") || !strings.Contains(string(reps[4]["error"]), "no active pane") {
		t.Errorf("reasons: %s / %s", reps[0]["error"], reps[4]["error"])
	}
	if c.asked != 1 {
		t.Errorf("traced %d times, want only the no-pane one", c.asked)
	}
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func TestSequenceGroupsMessage(t *testing.T) {
	wt, m, c := newTraceWebTTY(t, true)
	good := `{"groups":[{"id":"g1","name":"tmux"}],"applications":[{"key":"vim","name":"Vim","match":["^vim"],"groups":["g1"]}]}`
	if err := wt.handleMasterReadEvent(append([]byte{TmuxSetSequenceGroups}, good...)); err != nil {
		t.Fatal(err)
	}
	if len(c.apps) != 1 || c.apps[0][0].Key != "vim" || string(c.groups[0]) != `[{"id":"g1","name":"tmux"}]` {
		t.Fatalf("stored %+v %s", c.apps, c.groups)
	}
	n := len(m.sent())
	for _, bad := range []string{`{"applications":[{"key":"v","match":["("]}]}`, `{"groups":5}`, `x`} {
		_ = wt.handleMasterReadEvent(append([]byte{TmuxSetSequenceGroups}, bad...))
	}
	errs := 0
	for _, f := range m.sent()[n:] {
		if f[0] == TmuxError {
			errs++
		}
	}
	if len(c.apps) != 1 || errs != 3 {
		t.Errorf("bad payloads: stored=%d errors=%d", len(c.apps), errs)
	}
	// read-only: dropped at the gate
	ro, _, rc := newTraceWebTTY(t, false)
	_ = ro.handleMasterReadEvent(append([]byte{TmuxSetSequenceGroups}, good...))
	if len(rc.apps) != 0 {
		t.Error("read-only stored groups")
	}
}
