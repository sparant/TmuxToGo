package tmux

import (
	"bytes"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func jsonEq(t *testing.T, a, b json.RawMessage) bool {
	t.Helper()
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal(b, &y) != nil {
		return false
	}
	return reflect.DeepEqual(x, y)
}

func readDoc(t *testing.T, path string) map[string]json.RawMessage {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	doc := map[string]json.RawMessage{}
	if err := json.Unmarshal(b, &doc); err != nil {
		t.Fatal(err)
	}
	return doc
}

// Applications and groups are written beside the old keys, which stay as they were;
// appRules becomes their mirror; another process reads the same.
func TestApplicationsFileKeepsOtherKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sequences.json")
	os.WriteFile(path, []byte(`{"sequences":[{"id":"s1"}],"groups":[{"id":"old"}],"other":{"x":1}}`), 0o600)
	s := NewRulesStore(path)
	groups := json.RawMessage(`[{"id":"g1","name":"tmux","allApps":true,"sequences":[{"id":"s9"}]}]`)
	apps := []Application{
		{Key: "vim", Name: "Vim", Match: []string{`^n?vim\b`, `^vi$`}, Groups: json.RawMessage(`["g1"]`)},
		{Key: "claude", Match: []string{}, Groups: json.RawMessage(`["g1"]`), Suggestions: boolPtr(true)},
	}
	blob, err := s.SetApplications(apps, groups)
	if err != nil {
		t.Fatal(err)
	}
	doc := readDoc(t, path)
	for _, k := range []string{"sequences", "groups", "other"} {
		if doc[k] == nil {
			t.Errorf("lost key %s", k)
		}
	}
	if !jsonEq(t, doc["sequences"], json.RawMessage(`[{"id":"s1"}]`)) || !jsonEq(t, doc["groups"], json.RawMessage(`[{"id":"old"}]`)) {
		t.Errorf("old keys changed: %s %s", doc["sequences"], doc["groups"])
	}
	if !jsonEq(t, doc["seqGroups"], groups) {
		t.Errorf("seqGroups not kept as written: %s", doc["seqGroups"])
	}
	wantRules := `[{"match":"^n?vim\\b","key":"vim","label":"Vim"},{"match":"^vi$","key":"vim","label":"Vim"}]`
	if !jsonEq(t, doc["appRules"], json.RawMessage(wantRules)) || !jsonEq(t, json.RawMessage(blob), json.RawMessage(wantRules)) {
		t.Errorf("mirror: %s / live %s", doc["appRules"], blob)
	}
	// Another process reads it: the rules, the applications (groups kept) and the layer.
	s2 := NewRulesStore(path)
	rules, _ := s2.Current()
	if len(rules) != 2 || rules[1].Ref == nil || *rules[1].Ref != (RuleRef{"server", "vim", 1}) {
		t.Fatalf("rules: %+v", rules)
	}
	got, g := s2.Applications()
	if len(got) != 2 || !jsonEq(t, got[1].Groups, json.RawMessage(`["g1"]`)) || !jsonEq(t, g, groups) {
		t.Errorf("apps: %+v %s", got, g)
	}
	var layer struct {
		Applications []Application   `json:"applications"`
		Groups       json.RawMessage `json:"groups"`
	}
	json.Unmarshal(s2.SequenceGroupsLayer(), &layer)
	if len(layer.Applications) != 2 || !jsonEq(t, layer.Groups, groups) {
		t.Errorf("layer: %s", s2.SequenceGroupsLayer())
	}
	if AppKey(argv("vim x"), rules).Label != "Vim" {
		t.Error("recognition from applications")
	}
}

func mustMarshal(v any) []byte { b, _ := json.Marshal(v); return b }

// A file with appRules and no applications is migrated in memory, written in the new
// shape only at the next write; the layer then has no "groups" (the app migrates them).
func TestMigrationFromAppRules(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sequences.json")
	before := `{"appRules":[{"match":"^ssh .*prod","key":"ssh-prod","label":"PROD"},{"match":"^ssh .*live","key":"ssh-prod"},{"match":"^htop","key":"top"}],"sequences":[{"id":"a"}]}`
	os.WriteFile(path, []byte(before), 0o600)
	s := NewRulesStore(path)
	apps, groups := s.Applications()
	want := []Application{{Key: "ssh-prod", Name: "PROD", Match: []string{"^ssh .*prod", "^ssh .*live"}}, {Key: "top", Match: []string{"^htop"}}}
	if !reflect.DeepEqual(apps, want) || groups != nil {
		t.Fatalf("migrated: %+v %s", apps, groups)
	}
	if b, _ := os.ReadFile(path); string(b) != before {
		t.Error("the file was written on read")
	}
	if l := string(s.SequenceGroupsLayer()); strings.Contains(l, `"groups"`) || !strings.Contains(l, `"ssh-prod"`) {
		t.Errorf("layer: %s", l)
	}
	// No rule lost: every old rule still recognises what it did.
	rules, _ := s.Current()
	for _, c := range []struct{ cmd, key string }{{"ssh me@prod1", "ssh-prod"}, {"ssh me@live2", "ssh-prod"}, {"htop", "top"}} {
		if got := AppKey(argv(c.cmd), rules); got.Key != c.key {
			t.Errorf("%s -> %+v", c.cmd, got)
		}
	}
	// The next write (here the old setAppRules) writes the new shape.
	if _, err := s.Set([]Rule{{Match: "^htop", Key: "top"}}); err != nil {
		t.Fatal(err)
	}
	doc := readDoc(t, path)
	if doc["applications"] == nil || doc["sequences"] == nil || doc["seqGroups"] != nil {
		t.Errorf("after write: %v", doc)
	}
}

// Interleaved keys (A, B, A) are the one case migration reorders: B's rule is no longer
// tried before A's second one. Named here so the change is deliberate.
func TestMigrationInterleavedABA(t *testing.T) {
	old, _ := CompileRules([]Rule{{Match: "^foo", Key: "a"}, {Match: "bar", Key: "b"}, {Match: "baz", Key: "a"}})
	if !RulesInterleave(old) {
		t.Fatal("A-B-A not seen as interleaved")
	}
	if RulesInterleave(old[:2]) || RulesInterleave([]Rule{{Key: "a"}, {Key: "a"}, {Key: "b"}}) {
		t.Error("no interleave reported as one")
	}
	migrated := RulesFromApplications(ApplicationsFromRules(old), "server")
	if AppKey(argv("bar baz"), old).Key != "b" || AppKey(argv("bar baz"), migrated).Key != "a" {
		t.Errorf("A-B-A: before %s, after %s", AppKey(argv("bar baz"), old).Key, AppKey(argv("bar baz"), migrated).Key)
	}
}

// The old setAppRules writes through to applications: groups kept, an application the
// rules no longer name kept (without patterns) when it holds groups.
func TestOldSetAppRulesWritesThrough(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sequences.json")
	s := NewRulesStore(path)
	groups := json.RawMessage(`[{"id":"g"}]`)
	if _, err := s.SetApplications([]Application{
		{Key: "vim", Name: "Vim", Match: []string{"^vim"}, Groups: json.RawMessage(`["g"]`)},
		{Key: "gone", Match: []string{"^gone"}, Groups: json.RawMessage(`["g"]`)},
		{Key: "plain", Match: []string{"^plain"}},
		{Key: "claude", Match: []string{}, Groups: json.RawMessage(`[]`)},
	}, groups); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Set([]Rule{{Match: "^n?vim", Key: "vim"}, {Match: "^new", Key: "new", Label: "New"}}); err != nil {
		t.Fatal(err)
	}
	apps, g := s.Applications()
	keys := []string{}
	for _, a := range apps {
		keys = append(keys, a.Key)
	}
	if strings.Join(keys, ",") != "vim,new,gone,claude" {
		t.Fatalf("keys %v", keys)
	}
	if apps[0].Name != "Vim" || !jsonEq(t, apps[0].Groups, json.RawMessage(`["g"]`)) || apps[0].Match[0] != "^n?vim" {
		t.Errorf("vim: %+v", apps[0])
	}
	if len(apps[2].Match) != 0 || !jsonEq(t, apps[2].Groups, json.RawMessage(`["g"]`)) {
		t.Errorf("gone: %+v", apps[2])
	}
	if !jsonEq(t, g, groups) {
		t.Errorf("groups dropped: %s", g)
	}
	doc := readDoc(t, path)
	if !jsonEq(t, doc["seqGroups"], groups) {
		t.Errorf("file groups: %s", doc["seqGroups"])
	}
}

func TestApplicationsCapsAndRefusals(t *testing.T) {
	many := func(n int, pats int) []Application {
		out := make([]Application, n)
		for i := range out {
			out[i] = Application{Key: "k" + strings.Repeat("x", i%30) + string(rune('a'+i%26)) + itoa(i), Match: make([]string, pats)}
			for j := range out[i].Match {
				out[i].Match[j] = "a"
			}
		}
		return out
	}
	bad := map[string][]Application{
		"201 applications": many(201, 0),
		"501 patterns":     many(167, 3),
		"duplicate key":    {{Key: "a", Match: []string{}}, {Key: "a", Match: []string{}}},
		"bad key":          {{Key: "has space", Match: []string{}}},
		"long name":        {{Key: "a", Name: strings.Repeat("n", 41), Match: []string{}}},
		"two-line name":    {{Key: "a", Name: "x\ny", Match: []string{}}},
		"bad pattern":      {{Key: "a", Match: []string{"("}}},
		"empty pattern":    {{Key: "a", Match: []string{""}}},
		"groups not array": {{Key: "a", Match: []string{}, Groups: json.RawMessage(`{"x":1}`)}},
	}
	for name, apps := range bad {
		if err := ValidateApplications(apps); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
	if err := ValidateApplications(many(200, 2)); err != nil {
		t.Errorf("200 applications, 400 patterns refused: %v", err)
	}
	// The payload: 64 KB, 200 groups, an object.
	if _, _, err := ParseSequenceGroups(bytes.Repeat([]byte(" "), 64*1024+1)); err == nil {
		t.Error("over 64 KB accepted")
	}
	g201 := `{"groups":[` + strings.TrimSuffix(strings.Repeat(`{},`, 201), ",") + `],"applications":[]}`
	if _, _, err := ParseSequenceGroups([]byte(g201)); err == nil {
		t.Error("201 groups accepted")
	}
	for _, p := range []string{`[]`, `{"groups":[1]}`, `{"applications":{}}`} {
		if _, _, err := ParseSequenceGroups([]byte(p)); err == nil {
			t.Errorf("%s accepted", p)
		}
	}
	apps, groups, err := ParseSequenceGroups([]byte(`{"applications":[{"key":"a"}]}`))
	if err != nil || groups != nil || apps[0].Match == nil { // no "groups": the held ones stay (item 302)
		t.Errorf("defaults: %+v %s %v", apps, groups, err)
	}
	// A refused set leaves the file alone.
	path := filepath.Join(t.TempDir(), "s.json")
	os.WriteFile(path, []byte(`{"x":1}`), 0o600)
	s := NewRulesStore(path)
	if _, err := s.SetApplications(bad["bad pattern"], nil); err == nil {
		t.Error("store accepted a bad pattern")
	}
	if b, _ := os.ReadFile(path); string(b) != `{"x":1}` {
		t.Errorf("file changed: %s", b)
	}
}

// A file edited by hand with a bad application keeps the previous ones in force.
func TestApplicationsBadFileKeepsPrevious(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.json")
	os.WriteFile(path, []byte(`{"applications":[{"key":"a","match":["^a"]}]}`), 0o600)
	s := NewRulesStore(path)
	if r, _ := s.Current(); len(r) != 1 {
		t.Fatalf("rules %+v", r)
	}
	time.Sleep(10 * time.Millisecond)
	os.WriteFile(path, []byte(`{"applications":[{"key":"a","match":["("]}]}`), 0o600)
	if r, _ := s.Current(); len(r) != 1 || r[0].Match != "^a" {
		t.Errorf("bad file replaced: %+v", r)
	}
}

// The end-to-end privacy check on a real controller: a marker in the argv is absent from
// the layout JSON and from every log line, and present only in the trace.
func TestAppTraceSecretOnlyInReply(t *testing.T) {
	var logs bytes.Buffer
	prev := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(prev)
	root := t.TempDir()
	writeProc(t, root, 100, 100, 300, "zsh", "-zsh")
	writeProc(t, root, 300, 300, 300, "sudo", "sudo", "mysql", "-p"+secretMarker, "--host", "db")
	f := oneSessionServer()
	f.panes[0]["pane_pid"] = "100"
	f.panes[0]["pane_tty"] = "/dev/pts/3"
	f.panes[0]["pane_current_command"] = "sudo"
	c := newControllerWithRunner("services", false, "", f.run)
	c.appProbe = &AppProbe{probe: fgProbe{procRoot: root}, now: time.Now, recheck: time.Hour}
	if err := c.RefreshLayout(); err != nil {
		t.Fatal(err)
	}
	blob, _ := json.Marshal(c.GetLayout())
	if strings.Contains(string(blob), secretMarker) {
		t.Errorf("layout holds the secret")
	}
	tr, err := c.AppTrace([]Application{{Key: "db", Match: []string{"^mysql -p"}}}, nil, false)
	if err != nil {
		t.Fatal(err)
	}
	if tr.Source != "proc" || len(tr.Levels) != 2 || !strings.Contains(tr.Levels[0].Line, secretMarker) || tr.Levels[1].Peeled != "sudo" {
		t.Errorf("trace: %+v", tr)
	}
	if tr.Result.Key != "db" || tr.Result.Level != 1 || tr.Result.Ref == nil || tr.Result.Ref.Layer != "mine" {
		t.Errorf("result: %+v", tr.Result)
	}
	// The trace changed nothing the layout carries.
	if err := c.RefreshLayout(); err != nil {
		t.Fatal(err)
	}
	after, _ := json.Marshal(c.GetLayout())
	if strings.Contains(string(after), secretMarker) || !strings.Contains(string(after), `"activePaneApp":{"key":"mysql","label":"mysql","gen":1,"source":"proc"}`) {
		t.Errorf("layout after a trace: %s", after)
	}
	if strings.Contains(logs.String(), secretMarker) {
		t.Errorf("logged: %s", logs.String())
	}
	// No active pane: refused.
	empty := newControllerWithRunner("services", false, "", f.run)
	if _, err := empty.AppTrace(nil, nil, false); err != ErrNoActivePane {
		t.Errorf("no layout: %v", err)
	}
}

func boolPtr(b bool) *bool { return &b }

// Item 236: "Suggestions in compose" is the app's per-application setting; the server keeps it
// as written (true, false, or absent) and hands it back with the layer.
func TestApplicationsKeepSuggestions(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sequences.json")
	s := NewRulesStore(path)
	apps := []Application{
		{Key: "claude", Match: []string{}, Suggestions: boolPtr(true)},
		{Key: "vim", Match: []string{`^vim`}, Suggestions: boolPtr(false)},
		{Key: "ssh", Match: []string{}},
	}
	if _, err := s.SetApplications(apps, json.RawMessage(`[]`)); err != nil {
		t.Fatal(err)
	}
	s2 := NewRulesStore(path)
	var layer struct {
		Applications []map[string]any `json:"applications"`
	}
	if err := json.Unmarshal(s2.SequenceGroupsLayer(), &layer); err != nil {
		t.Fatal(err)
	}
	if len(layer.Applications) != 3 {
		t.Fatalf("applications: %s", s2.SequenceGroupsLayer())
	}
	if v, ok := layer.Applications[0]["suggestions"].(bool); !ok || !v {
		t.Errorf("claude: %v", layer.Applications[0])
	}
	if v, ok := layer.Applications[1]["suggestions"].(bool); !ok || v {
		t.Errorf("vim: %v", layer.Applications[1])
	}
	if _, ok := layer.Applications[2]["suggestions"]; ok {
		t.Errorf("ssh never had it, none is written: %v", layer.Applications[2])
	}
	// The old rule-only write (setAppRules) keeps it on an application it rewrites.
	rules := RulesFromApplications(apps, "server")
	got := mergeRules(apps, rules)
	for _, a := range got {
		if a.Key == "vim" && (a.Suggestions == nil || *a.Suggestions) {
			t.Errorf("vim lost it through mergeRules: %+v", a)
		}
	}
}
