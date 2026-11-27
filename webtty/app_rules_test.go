package webtty

import (
	"strings"
	"testing"

	"webtmux/pkg/tmux"
)

type rulesCtrl struct {
	failCtrl
	server, layer [][]tmux.Rule
}

func (c *rulesCtrl) SetServerAppRules(r []tmux.Rule) error {
	_, err := tmux.CompileRules(r)
	if err == nil {
		c.server = append(c.server, r)
	}
	return err
}
func (c *rulesCtrl) SetAppLayerRules(r []tmux.Rule) error {
	_, err := tmux.CompileRules(r)
	if err == nil {
		c.layer = append(c.layer, r)
	}
	return err
}

func TestAppRulesMessages(t *testing.T) {
	m := &recordMaster{}
	wt, err := New(m, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &rulesCtrl{failCtrl: failCtrl{layout: &tmux.Layout{}}}
	wt.SetTmuxController(c)
	good := `[{"match":"^ssh .*prod","key":"ssh-prod","label":"PROD"}]`
	if err := wt.handleTmuxMessage(TmuxSetAppRules, []byte(good)); err != nil {
		t.Fatal(err)
	}
	if err := wt.handleTmuxMessage(TmuxSetAppLayerRules, []byte(good)); err != nil {
		t.Fatal(err)
	}
	if len(c.server) != 1 || len(c.layer) != 1 {
		t.Fatalf("server=%d layer=%d", len(c.server), len(c.layer))
	}
	// A bad rule is refused with the reason, as a TmuxError, and never errors the connection.
	for _, bad := range []string{`[{"match":"(","key":"k"}]`, `not json`, `{"match":"x"}`} {
		if err := wt.handleTmuxMessage(TmuxSetAppRules, []byte(bad)); err != nil {
			t.Fatalf("%s: returned %v", bad, err)
		}
	}
	var errs []string
	for _, f := range m.sent() {
		if len(f) > 0 && f[0] == TmuxError {
			errs = append(errs, string(f[1:]))
		}
	}
	if len(errs) != 3 || !strings.Contains(errs[0], "bad regular expression") {
		t.Errorf("errors: %q", errs)
	}
	if len(c.server) != 1 {
		t.Errorf("a bad rule set was stored")
	}
}

func TestAppRulesAuthority(t *testing.T) {
	if !requiresWrite(TmuxSetAppRules) {
		t.Error("server rules need -w")
	}
	if requiresWrite(TmuxSetAppLayerRules) {
		t.Error("connection rules write nothing shared")
	}
}
