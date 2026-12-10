package webtty

import "testing"

// optCtrl records which option a TmuxSetState write lands in. StateOption is the
// optional method a view-profiled tmux.Controller has; a controller without it
// (every older fake) keeps writing the literal @ttg_state.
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
	c := &optCtrl{opt: "@ttg_state_iphone-default"}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxSetState, []byte(`{"v":1}`)); err != nil {
		t.Fatal(err)
	}
	if len(c.wrote) != 1 || c.wrote[0] != "@ttg_state_iphone-default" {
		t.Fatalf("profiled write went to %v, want only @ttg_state_iphone-default", c.wrote)
	}
}

func TestSetStateWithoutAProfileStillWritesTtgState(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &plainCtrl{}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxSetState, []byte(`{"v":1}`)); err != nil {
		t.Fatal(err)
	}
	if len(c.wrote) != 1 || c.wrote[0] != "@ttg_state" {
		t.Fatalf("unprofiled write went to %v, want @ttg_state", c.wrote)
	}
}

type revCtrl struct {
	plainCtrl
	cur string
}

func (c *revCtrl) GlobalOption(string) (string, error) { return c.cur, nil }

func TestSetStateKeepsTheStoredBlobOfTheSameOrNewerRev(t *testing.T) {
	for _, tc := range []struct {
		cur, put string
		want     int
	}{
		{`{"v":1,"rev":23}`, `{"v":1,"rev":23}`, 0},
		{`{"v":1,"rev":23}`, `{"v":1,"rev":22}`, 0},
		{`{"v":1,"rev":23}`, `{"v":1,"rev":24}`, 1},
		{``, `{"v":1,"rev":1}`, 1},
		{`{"v":1}`, `{"v":1,"rev":1}`, 1},
	} {
		wt, err := New(&recordMaster{}, nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &revCtrl{cur: tc.cur}
		wt.SetTmuxController(c)
		if err := wt.handleTmuxMessage(TmuxSetState, []byte(tc.put)); err != nil {
			t.Fatal(err)
		}
		if len(c.wrote) != tc.want {
			t.Fatalf("stored %s, put %s: %d writes, want %d", tc.cur, tc.put, len(c.wrote), tc.want)
		}
	}
}
