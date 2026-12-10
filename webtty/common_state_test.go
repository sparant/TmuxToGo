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
	c := &optCtrl{opt: "@ttg_state_iphone-default"}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxSetCommonState, []byte(`{"save":{"dir":"/x"}}`)); err != nil {
		t.Fatal(err)
	}
	if len(c.wrote) != 1 || c.wrote[0] != "@ttg_common_state" {
		t.Fatalf("common write went to %v, want only @ttg_common_state", c.wrote)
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

func TestSetServicesWritesItsOptionCanonically(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &plainCtrl{}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxSetServices, []byte(` [ {"name":"nb","port":8888,"path":"lab"} ] `)); err != nil {
		t.Fatal(err)
	}
	if len(c.wrote) != 1 || c.wrote[0] != "@ttg_services" {
		t.Fatalf("wrote %v", c.wrote)
	}
}

func TestSetServicesDropsBadLists(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &plainCtrl{}
	wt.SetTmuxController(c)
	for name, p := range map[string]string{
		"not json": `{nope`, "bad name": `[{"name":"a b","port":1}]`, "port 0": `[{"name":"a","port":0}]`,
		"duplicate": `[{"name":"a","port":1},{"name":"a","port":2}]`, "path with space": `[{"name":"a","port":1,"path":"/x y"}]`,
		"over the cap": `[{"name":"a","port":1,"path":"/` + strings.Repeat("a", 16*1024) + `"}]`,
	} {
		if err := wt.handleTmuxMessage(TmuxSetServices, []byte(p)); err != nil {
			t.Fatalf("%s: must log and drop: %v", name, err)
		}
	}
	if len(c.wrote) != 0 {
		t.Fatalf("bad payloads were written: %v", c.wrote)
	}
	if got, err := validServices([]byte(`[]`)); err != nil || got != "[]" {
		t.Fatalf("empty list: %q %v", got, err)
	}
	if got, _ := validServices([]byte(`[{"name":"nb","port":8888,"path":"lab"}]`)); got != `[{"name":"nb","port":8888,"path":"/lab"}]` {
		t.Fatalf("canonical form: %q", got)
	}
	// Item 106 security: the public flag is kept; false or absent is private
	// and written without it, so older entries stay private.
	if got, _ := validServices([]byte(`[{"name":"a","port":1,"public":true},{"name":"b","port":2,"public":false},{"name":"c","port":3}]`)); got != `[{"name":"a","port":1,"public":true},{"name":"b","port":2},{"name":"c","port":3}]` {
		t.Fatalf("public flag: %q", got)
	}
	// Item 298: the Fix links answer is kept, yes or no; unasked stays absent.
	if got, _ := validServices([]byte(`[{"name":"a","port":1,"fixLinks":true},{"name":"b","port":2,"fixLinks":false},{"name":"c","port":3}]`)); got != `[{"name":"a","port":1,"fixLinks":true},{"name":"b","port":2,"fixLinks":false},{"name":"c","port":3}]` {
		t.Fatalf("fixLinks: %q", got)
	}
}
