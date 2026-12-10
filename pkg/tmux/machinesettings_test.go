package tmux

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func svcController(f *fakeServer) *Controller {
	return newControllerWithRunner("s", false, "", f.run)
}

func globalOpt(f *fakeServer, name string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.options["global/"+name]
}

const svcJSON = `[{"name":"web","port":8080}]`

func TestSettingsFileEnv(t *testing.T) {
	t.Setenv("TMUXTOGO_SEQUENCES_FILE", "/x/seq.json")
	t.Setenv("TMUXTOGO_SETTINGS_FILE", "")
	if got := SettingsFile(); got != "/x/seq.json" {
		t.Errorf("alias: %q", got)
	}
	t.Setenv("TMUXTOGO_SETTINGS_FILE", "/x/set.json")
	if got := SettingsFile(); got != "/x/set.json" {
		t.Errorf("override: %q", got)
	}
}

// settings.json absent, sequences.json present: read it, write settings.json at the next
// write with every key (unknown ones too); sequences.json stays.
func TestSettingsMigrateFromSequences(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "sequences.json")
	oldText := `{"appRules":[{"match":"^ssh","key":"ssh","label":"ssh"}],"sequences":[{"id":"s1"}],"other":{"x":1}}`
	os.WriteFile(old, []byte(oldText), 0o600)
	path := filepath.Join(dir, "settings.json")
	r := NewRulesStore(path)
	rules, _ := r.Current()
	if len(rules) != 1 || rules[0].Key != "ssh" {
		t.Fatalf("legacy file not read: %+v", rules)
	}
	if !r.HasFile() {
		t.Error("legacy file should count as the file")
	}
	if _, err := os.Stat(path); err == nil {
		t.Fatal("settings.json written before any write")
	}
	sv := NewServicesStore(path)
	if err := sv.Set(svcJSON); err != nil {
		t.Fatal(err)
	}
	doc := readDoc(t, path)
	if !jsonEq(t, doc["services"], json.RawMessage(svcJSON)) || doc["other"] == nil || doc["sequences"] == nil || doc["appRules"] == nil {
		t.Errorf("settings.json lacks migrated keys: %v", doc)
	}
	if b, _ := os.ReadFile(old); string(b) != oldText {
		t.Error("sequences.json changed")
	}
	sq := NewSequencesStore(path)
	if sq.Current() == nil {
		t.Error("sequences not read from settings.json")
	}
}

// (The fake reads the combined -gqv flags as no scope, hence the "/" key.)
func TestServicesAdoptFromLiveOption(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	ServerServices = NewServicesStore(path)
	f := &fakeServer{options: map[string]string{"/" + ServicesOption: svcJSON}}
	c := svcController(f)
	c.mirrorServices()
	doc := readDoc(t, path)
	if !jsonEq(t, doc["services"], json.RawMessage(svcJSON)) {
		t.Errorf("live services not adopted: %s", doc["services"])
	}
}

func TestServicesWriteThroughAndRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	os.WriteFile(path, []byte(`{"custom":{"keep":true},"applications":[{"key":"vim","match":[],"prose":{"font":"serif"}}]}`), 0o600)
	ServerServices = NewServicesStore(path)
	f := &fakeServer{}
	c := svcController(f)
	if err := c.SetServices(svcJSON); err != nil {
		t.Fatal(err)
	}
	if got := globalOpt(f, ServicesOption); got != svcJSON {
		t.Errorf("option %q", got)
	}
	doc := readDoc(t, path)
	if !jsonEq(t, doc["services"], json.RawMessage(svcJSON)) {
		t.Errorf("file services %s", doc["services"])
	}
	if doc["custom"] == nil {
		t.Error("unknown key lost")
	}

	// tmux restarted (option gone) and the server restarted (new store, new controller).
	ServerServices = NewServicesStore(path)
	f2 := &fakeServer{}
	c2 := svcController(f2)
	c2.mirrorServices()
	if got := globalOpt(f2, ServicesOption); !jsonEq(t, json.RawMessage(got), json.RawMessage(svcJSON)) {
		t.Errorf("restart did not restore the option: %q", got)
	}
	// An empty list written later also reaches the option (file wins over a stale option).
	if err := c2.SetServices("[]"); err != nil {
		t.Fatal(err)
	}
	if got := globalOpt(f2, ServicesOption); got != "[]" {
		t.Errorf("option %q", got)
	}
}

// The live copy is one line: the file holds the list indented, and tmux prints a newline in an option's
// value as "_" (show-options -gqv, as the launcher reads it over SSH), which does not parse (UI run w18c).
func TestServicesOptionIsOneLine(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	os.WriteFile(path, []byte("{\n  \"services\": [\n    {\n      \"name\": \"web\",\n      \"port\": 18765\n    }\n  ]\n}\n"), 0o600)
	ServerServices = NewServicesStore(path)
	f := &fakeServer{}
	c := svcController(f)
	c.mirrorServices()
	got := globalOpt(f, ServicesOption)
	if got == "" || strings.ContainsAny(got, "\n\r\t") || got != `[{"name":"web","port":18765}]` {
		t.Errorf("mirrored option %q", got)
	}
	if err := c.SetServices("[\n  {\"name\": \"a\", \"port\": 1}\n]"); err != nil {
		t.Fatal(err)
	}
	if got := globalOpt(f, ServicesOption); got != `[{"name":"a","port":1}]` {
		t.Errorf("written option %q", got)
	}
	// Item 298: the Fix links answer goes to the file and the one-line copy.
	if err := c.SetServices(`[{"name":"a","port":1,"fixLinks":true}]`); err != nil {
		t.Fatal(err)
	}
	if l, has, _ := NewServicesStore(path).Current(); !has || compactList(l) != `[{"name":"a","port":1,"fixLinks":true}]` || globalOpt(f, ServicesOption) != compactList(l) {
		t.Errorf("fixLinks: file %q option %q", l, globalOpt(f, ServicesOption))
	}
	if got := compactList("not json\n"); got != "not json\n" {
		t.Errorf("non-JSON changed: %q", got)
	}
}

func TestProseAndUnknownKeysRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	os.WriteFile(path, []byte(`{"custom":[1,2],"services":[]}`), 0o600)
	r := NewRulesStore(path)
	apps := []Application{{Key: "vim", Match: []string{}, Prose: json.RawMessage(`{"font":"serif","on":true}`)}}
	if _, err := r.SetApplications(apps, nil); err != nil {
		t.Fatal(err)
	}
	r2 := NewRulesStore(path)
	got, _ := r2.Applications()
	if len(got) != 1 || !jsonEq(t, got[0].Prose, json.RawMessage(`{"font":"serif","on":true}`)) {
		t.Errorf("prose lost: %+v", got)
	}
	doc := readDoc(t, path)
	if doc["custom"] == nil || doc["services"] == nil {
		t.Errorf("keys lost: %v", doc)
	}
}
