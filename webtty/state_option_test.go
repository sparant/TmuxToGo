package webtty

import "testing"

// optCtrl records which option a TmuxSetState write lands in. StateOption is the
// optional method a view-profiled tmux.Controller has; a controller without it
// (every older fake) keeps writing the literal @wt_state.
type optCtrl struct {
	failCtrl
	opt   string
	wrote []string
}

func (c *optCtrl) StateOption() string { return c.opt }
func (c *optCtrl) SetGlobalOption(k, v string) error {
	c.wrote = append(c.wrote, k)
	return nil
}

type plainCtrl struct {
	failCtrl
	wrote []string
}

func (c *plainCtrl) SetGlobalOption(k, v string) error {
	c.wrote = append(c.wrote, k)
	return nil
}

func TestSetStateWritesTheConnectionsOwnOption(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &optCtrl{opt: "@wt_state_iphone-default"}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxSetState, []byte(`{"v":1}`)); err != nil {
		t.Fatal(err)
	}
	if len(c.wrote) != 1 || c.wrote[0] != "@wt_state_iphone-default" {
		t.Fatalf("profiled write went to %v, want only @wt_state_iphone-default", c.wrote)
	}
}

func TestSetStateWithoutAProfileStillWritesWtState(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &plainCtrl{}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxSetState, []byte(`{"v":1}`)); err != nil {
		t.Fatal(err)
	}
	if len(c.wrote) != 1 || c.wrote[0] != "@wt_state" {
		t.Fatalf("unprofiled write went to %v, want @wt_state", c.wrote)
	}
}
