package tmux

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func edits(t *testing.T, payload string) []AppEdit {
	t.Helper()
	e, err := ParseAppEdits([]byte(payload))
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func appsJSON(t *testing.T, apps []Application) string {
	t.Helper()
	b, err := json.Marshal(apps)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// Two edits made on the same, older view of the layer both hold: the item 302 lost edit.
func TestEditsDoNotReplaceEachOther(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	// Two stores on one file: two tmuxtogo processes.
	a, b := NewRulesStore(path), NewRulesStore(path)
	a.Applications()
	b.Applications()
	if _, err := a.Edit(edits(t, `{"edits":[{"op":"prose","key":"claude","prose":"mono","create":true}]}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Edit(edits(t, `{"edits":[{"op":"suggestions","key":"claude","on":false,"create":true}]}`)); err != nil {
		t.Fatal(err)
	}
	apps, groups := NewRulesStore(path).Applications()
	want := `[{"key":"claude","match":[],"suggestions":false,"prose":"mono"}]`
	if got := appsJSON(t, apps); got != want || groups != nil {
		t.Fatalf("got %s groups %s", got, groups)
	}
}

func TestEditsAtTheSameInstant(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	stores := []*RulesStore{NewRulesStore(path), NewRulesStore(path), NewRulesStore(path), NewRulesStore(path)}
	var wg sync.WaitGroup
	for i := 0; i < 40; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			e := []AppEdit{{Op: "add", Key: fmt.Sprintf("app%d", i)}}
			if _, err := stores[i%len(stores)].Edit(e); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if apps, _ := NewRulesStore(path).Applications(); len(apps) != 40 {
		t.Fatalf("%d of 40 additions kept", len(apps))
	}
}

func TestApplyAppEdits(t *testing.T) {
	held := []Application{{Key: "logs", Name: "Logs", Match: []string{"^tail"}, Groups: json.RawMessage(`["a","gone","b"]`)}}
	groups := json.RawMessage(`[{"id":"a"},{"id":"b"},{"id":"c"}]`)
	run := func(payload, want string) {
		t.Helper()
		if got := appsJSON(t, ApplyAppEdits(held, groups, edits(t, payload))); got != want {
			t.Errorf("%s:\n got %s\nwant %s", payload, got, want)
		}
	}
	same := `[{"key":"logs","name":"Logs","match":["^tail"],"groups":["a","gone","b"]}]`
	run(`{"edits":[{"op":"move","key":"logs","id":"b","by":-1}]}`, `[{"key":"logs","name":"Logs","match":["^tail"],"groups":["b","gone","a"]}]`)
	run(`{"edits":[{"op":"move","key":"logs","id":"a","by":-1}]}`, same)
	run(`{"edits":[{"op":"order","key":"logs","ids":["b","a"]}]}`, `[{"key":"logs","name":"Logs","match":["^tail"],"groups":["b","gone","a"]}]`)
	run(`{"edits":[{"op":"group","key":"logs","id":"c","on":true},{"op":"group","key":"logs","id":"a","on":false}]}`,
		`[{"key":"logs","name":"Logs","match":["^tail"],"groups":["gone","b","c"]}]`)
	run(`{"edits":[{"op":"name","key":"logs","name":""},{"op":"match","key":"logs","match":[]}]}`, `[{"key":"logs","match":[],"groups":["a","gone","b"]}]`)
	// A change of a deleted application does not bring it back; with create (a built-in) it makes the entry.
	run(`{"edits":[{"op":"delete","key":"logs"},{"op":"name","key":"logs","name":"X"}]}`, `[]`)
	run(`{"edits":[{"op":"delete","key":"logs"},{"op":"prose","key":"vim","prose":"follow","create":true}]}`, `[{"key":"vim","match":[]}]`)
	run(`{"edits":[{"op":"add","key":"logs","name":"Other"}]}`, same)
	if appsJSON(t, held) != same {
		t.Error("the held applications were changed")
	}
	for _, bad := range []string{`{}`, `{"edits":[{"op":"nope","key":"a"}]}`, `{"edits":[{"op":"prose","key":"a","prose":"smart"}]}`,
		`{"edits":[{"op":"group","key":"a","id":"x"}]}`, `{"edits":[{"op":"add","key":"a b"}]}`} {
		if _, err := ParseAppEdits([]byte(bad)); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}

func TestARefusedEditChangesNothing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	s := NewRulesStore(path)
	if _, err := s.Edit(edits(t, `{"edits":[{"op":"add","key":"a"}]}`)); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(path)
	if _, err := s.Edit(edits(t, `{"edits":[{"op":"match","key":"a","match":["("]}]}`)); err == nil {
		t.Fatal("a bad pattern was stored")
	}
	if after, _ := os.ReadFile(path); string(after) != string(before) {
		t.Fatalf("the file changed: %s", after)
	}
}
