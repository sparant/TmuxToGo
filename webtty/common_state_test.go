package webtty

import (
	"strings"
	"testing"
)

func TestSetCommonStateWritesItsOption(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &optCtrl{opt: "@wt_state_iphone-default"}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxSetCommonState, []byte(`{"save":{"dir":"/x"}}`)); err != nil {
		t.Fatal(err)
	}
	if len(c.wrote) != 1 || c.wrote[0] != "@wt_common_state" {
		t.Fatalf("common write went to %v, want only @wt_common_state", c.wrote)
	}
}

func TestSetCommonStateDropsOversizeAndInvalid(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &plainCtrl{}
	wt.SetTmuxController(c)
	big := `{"x":"` + strings.Repeat("a", 16*1024) + `"}`
	for name, p := range map[string]string{"over the cap": big, "not json": `{nope`} {
		if err := wt.handleTmuxMessage(TmuxSetCommonState, []byte(p)); err != nil {
			t.Fatalf("%s: must log and drop, not error: %v", name, err)
		}
	}
	if len(c.wrote) != 0 {
		t.Fatalf("dropped payloads were written: %v", c.wrote)
	}
	edge := `{"x":"` + strings.Repeat("a", 16*1024-8) + `"}`
	if len(edge) != 16*1024 {
		t.Fatalf("edge case is %d bytes", len(edge))
	}
	if err := wt.handleTmuxMessage(TmuxSetCommonState, []byte(edge)); err != nil || len(c.wrote) != 1 {
		t.Fatalf("a blob exactly at the cap must be written: %v %v", err, c.wrote)
	}
}
