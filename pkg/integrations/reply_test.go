package integrations

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func decode(t *testing.T, s string) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal([]byte(s), &m); err != nil {
		t.Fatalf("not JSON: %q (%v)", s, err)
	}
	for _, k := range []string{"ok", "error", "results", "changes"} {
		if _, ok := m[k]; !ok {
			t.Fatalf("%q lacks %q", s, k)
		}
	}
	if m["results"] == nil {
		t.Fatalf("results is null in %q", s)
	}
	return m
}

// Every operation over the example integration, through Do, as the app's
// gomobile glue calls it.
func TestDoEveryOperation(t *testing.T) {
	sh := newShell(t)
	ctx := context.Background()
	s := Default

	m := decode(t, s.Do(ctx, sh, OpChanges, "example", "").JSON())
	if m["ok"] != true || !strings.Contains(m["changes"].(string), "+++") {
		t.Fatalf("changes: %v", m)
	}
	r := s.Do(ctx, sh, OpApply, "example", "the-test")
	if !r.OK || len(r.Results) != 1 || r.Results[0].State != string(Current) || r.Summary() != "example=current" {
		t.Fatalf("apply: %+v (%s)", r, r.Summary())
	}
	if st, err := s.State(ctx, sh); err != nil || st.Applied["example"].By != "the-test" {
		t.Fatalf("apply did not record its launcher: %+v %v", st, err)
	}
	if r := s.Do(ctx, sh, OpChangesRemove, "example", ""); !r.OK || !strings.Contains(r.Changes, "---") {
		t.Fatalf("show removal: %+v", r)
	}
	if r := s.Do(ctx, sh, OpRemove, "example", ""); !r.OK || r.Results[0].State != string(Missing) {
		t.Fatalf("remove: %+v", r)
	}
	if r := s.Do(ctx, sh, OpDecline, "example", ""); !r.OK || r.Summary() != "ok" {
		t.Fatalf("decline: %+v", r)
	}
	if r := s.Do(ctx, sh, OpUndecline, "example", ""); !r.OK {
		t.Fatalf("undecline: %+v", r)
	}
	m = decode(t, s.Do(ctx, sh, OpCheck, "", "").JSON())
	if m["ok"] != true || len(m["results"].([]any)) == 0 {
		t.Fatalf("check: %v", m)
	}
	for _, x := range m["results"].([]any) {
		if x.(map[string]any)["detail"] == nil {
			t.Fatalf("a result's detail is null: %v", x)
		}
	}
}

func TestDoFailures(t *testing.T) {
	sh := newShell(t)
	ctx := context.Background()
	for _, op := range []string{OpChanges, OpChangesRemove, OpApply, OpRemove, OpDecline} { // undecline of an unknown id is a no-op
		r := Default.Do(ctx, sh, op, "no-such", "")
		if r.OK || !strings.Contains(r.Error, "unknown integration") || !strings.HasPrefix(r.Summary(), "failed: ") {
			t.Fatalf("%s of an unknown id: %+v", op, r)
		}
		if m := decode(t, r.JSON()); m["ok"] != false {
			t.Fatalf("%s: %v", op, m)
		}
	}
	if r := Default.Do(ctx, sh, "format the disk", "example", ""); r.OK || !strings.Contains(r.Error, "unknown integrations operation") {
		t.Fatalf("unknown op: %+v", r)
	}
	f := &fakeTransport{block: true}
	s := New(Default.FS)
	s.Timeout = 50 * time.Millisecond
	r := s.Do(ctx, f, OpCheck, "", "")
	if len(r.Results) == 0 {
		t.Fatalf("a check that timed out has no results: %+v", r)
	}
	for _, x := range r.Results {
		if x.Error == "" || !strings.Contains(r.Summary(), "(") {
			t.Fatalf("a check that timed out reports no error: %+v (%s)", r, r.Summary())
		}
	}
	if m := decode(t, Failed(errors.New("no connection is up")).JSON()); m["ok"] != false || m["error"] != "no connection is up" {
		t.Fatalf("Failed: %v", m)
	}
}
