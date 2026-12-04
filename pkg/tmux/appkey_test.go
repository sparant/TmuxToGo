package tmux

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func argv(s string) []string { return shellSplit(s) }

// appKeyCases is the recognition table (TestAppKeyTable; TestAppKeyIsTraceResult runs it
// through the trace too).
var appKeyCases = []struct{ cmd, key, label string }{
	{"vim x.txt", "vim", "vim"},
	{"nvim", "nvim", "nvim"},
	{"vi", "vi", "vi"},
	{"-zsh", "shell", "shell"},
	{"/bin/bash", "shell", "shell"},
	{"/usr/bin/htop", "htop", "htop"},
	{"2.1.3", "claude", "claude"},
	{"claude --resume", "claude", "claude"},
	{"docker run -it --rm -e TOKEN=secret -v /a:/b --name x img vim f", "vim", "vim"},
	{"docker run -e X=secret ghcr.io/x/postgres:16", "postgres", "postgres"},
	{"docker run --entrypoint claude img --foo", "claude", "claude"},
	{"docker run --entrypoint=claude img", "claude", "claude"},
	{"docker run localhost:5000/org/repo:1.2@sha256:abcd", "repo", "repo"},
	{"docker exec -it web htop", "htop", "htop"},
	{"docker exec -it web", "docker", "docker"},
	{"docker compose exec -u root app nvim", "nvim", "nvim"},
	{"docker compose run --rm app claude", "claude", "claude"},
	{"docker compose run --rm app", "app", "app"},
	{"docker ps", "docker", "docker"},
	{"podman run -it alpine sh", "shell", "shell"},
	{"docker --context c run -it ubuntu bash", "shell", "shell"},
	{"kubectl exec -it pod -n ns -- vim x", "vim", "vim"},
	{"kubectl get pods", "kubectl", "kubectl"},
	{"ssh -p 22 -i k user@host vim f", "vim", "vim"},
	{"ssh -p 22 user@box1", "ssh", "ssh box1"},
	{"ssh host", "ssh", "ssh host"},
	{"mosh host", "ssh", "mosh host"},
	{"sudo -u x -E vim f", "vim", "vim"},
	{"sudo -i", "shell", "shell"},
	{"sudo -s", "shell", "shell"},
	{"sudo apt update", "apt", "apt"},
	{"env A=1 nice -n 5 htop", "htop", "htop"},
	{"A=1 B=2 vim", "vim", "vim"},
	{"timeout 10s tail -f x", "tail", "tail"},
	{"nohup stdbuf -oL top", "top", "top"},
	{"caffeinate -t 5 less x", "less", "less"},
	{"sh -c 'vim x'", "vim", "vim"},
	{"bash -lc 'cd /a && nvim b'", "nvim", "nvim"},
	{"bash -c", "shell", "shell"},
	{"npx @scope/pkg@1.2 --x", "pkg", "pkg"},
	{"npx -y @anthropic-ai/claude-code@1.2", "claude", "claude"},
	{"bunx cowsay hi", "cowsay", "cowsay"},
	{"pnpm dlx create-vite", "create-vite", "create-vite"},
	{"uvx ruff check", "ruff", "ruff"},
	{"uvx --from httpie http", "http", "http"},
	{"pipx run black .", "black", "black"},
	{"uv run python manage.py", "manage", "manage"},
	{"uv run vim", "vim", "vim"},
	{"poetry run pytest", "pytest", "pytest"},
	{"bundle exec rails c", "rails", "rails"},
	{"python -m http.server 8000", "http.server", "http.server"},
	{"python3.11 manage.py runserver", "manage", "manage"},
	{"python", "python", "python"},
	{"node", "node", "node"},
	{"node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js", "claude", "claude"},
	{"node --inspect server.js", "server", "server"},
	{"node -e 'x'", "node", "node"},
	{"ruby script.rb", "script", "script"},
	{"docker run -e X=1 img ssh host", "ssh", "ssh host"},
}

func TestAppKeyTable(t *testing.T) {
	for _, c := range appKeyCases {
		got := AppKey(argv(c.cmd), nil)
		if got.Key != c.key || got.Label != c.label {
			t.Errorf("%q -> %+v, want %s/%s", c.cmd, got, c.key, c.label)
		}
	}
}

func TestAppKeyDepthLimit(t *testing.T) {
	// five wrappers: the leftover (sudo) is the default, not unwrapped further.
	got := AppKey(argv("nohup nice env time exec vim"), nil)
	if got.Key == "vim" {
		t.Errorf("unwrapped past the limit: %+v", got)
	}
	if got := AppKey(argv("nohup nice env vim"), nil); got.Key != "vim" {
		t.Errorf("three wrappers: %+v", got)
	}
}

func TestUserRulesBeforeBuiltIns(t *testing.T) {
	rules, err := CompileRules([]Rule{
		{Match: `^ssh .*prod`, Key: "ssh-prod", Label: "PROD"},
		{Match: `^vim\b`, Key: "editor"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := AppKey(argv("ssh -p 22 me@prod.example"), rules); got.Key != "ssh-prod" || got.Label != "PROD" {
		t.Errorf("ssh prod: %+v", got)
	}
	if got := AppKey(argv("ssh dev"), rules); got.Key != "ssh" {
		t.Errorf("ssh dev: %+v", got)
	}
	if got := AppKey(argv("vim x"), rules); got.Key != "editor" || got.Label != "editor" {
		t.Errorf("vim: %+v", got)
	}
	// a rule applies at every unwrapping level
	if got := AppKey(argv("docker run img vim x"), rules); got.Key != "editor" {
		t.Errorf("rule after unwrap: %+v", got)
	}
	// order: first rule wins
	two, _ := CompileRules([]Rule{{Match: "vim", Key: "a"}, {Match: "vim", Key: "b"}})
	if got := AppKey(argv("vim"), two); got.Key != "a" {
		t.Errorf("order: %+v", got)
	}
}

func TestCompileRulesRefuses(t *testing.T) {
	bad := []Rule{
		{Match: "(", Key: "k"},
		{Match: "x", Key: ""},
		{Match: "x", Key: "has space"},
		{Match: "", Key: "k"},
		{Match: "x", Key: "k", Label: strings.Repeat("l", 41)},
		{Match: "x", Key: "k", Label: "a\nb"},
	}
	for _, r := range bad {
		if _, err := CompileRules([]Rule{r}); err == nil {
			t.Errorf("accepted %+v", r)
		}
	}
	_, err := CompileRules([]Rule{{Match: "(", Key: "k"}})
	if err == nil || !strings.Contains(err.Error(), "rule 1") {
		t.Errorf("reason: %v", err)
	}
}

func TestRulesStoreFileAndParse(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "sub", "sequences.json")
	s := NewRulesStore(path)
	if r, g := s.Current(); len(r) != 0 {
		t.Fatalf("absent file: %v %d", r, g)
	}
	// Setting writes the file, keeping foreign keys.
	os.MkdirAll(filepath.Dir(path), 0o755)
	os.WriteFile(path, []byte(`{"sequences":[{"id":"a"}]}`), 0o600)
	blob, err := s.Set([]Rule{{Match: "^foo", Key: "foo", Label: "Foo"}})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	var doc map[string]json.RawMessage
	json.Unmarshal(raw, &doc)
	if _, ok := doc["sequences"]; !ok || doc["appRules"] == nil {
		t.Errorf("file keys: %s", raw)
	}
	if !strings.Contains(blob, `"key":"foo"`) {
		t.Errorf("live copy: %s", blob)
	}
	// A second store (another process) reads the file.
	s2 := NewRulesStore(path)
	if r, _ := s2.Current(); len(r) != 1 || r[0].Key != "foo" {
		t.Errorf("reload: %+v", r)
	}
	// An edited file is picked up; a bad edit keeps the old rules.
	_, g1 := s2.Current()
	time.Sleep(10 * time.Millisecond)
	os.WriteFile(path, []byte(`{"appRules":[{"match":"x","key":"y"},{"match":"z","key":"w"}]}`), 0o600)
	if r, g := s2.Current(); len(r) != 2 || g == g1 {
		t.Errorf("edit not seen: %+v %d %d", r, g, g1)
	}
	time.Sleep(10 * time.Millisecond)
	os.WriteFile(path, []byte(`{"appRules":[{"match":"(","key":"y"}]}`), 0o600)
	if r, _ := s2.Current(); len(r) != 2 {
		t.Errorf("bad file replaced rules: %+v", r)
	}
	// Set refuses a bad regex and leaves the file alone.
	before, _ := os.ReadFile(path)
	if _, err := s2.Set([]Rule{{Match: "(", Key: "k"}}); err == nil {
		t.Error("bad regex accepted")
	}
	after, _ := os.ReadFile(path)
	if string(before) != string(after) {
		t.Error("file changed on refused set")
	}
}

func TestRulesStoreLiveCopyOnlyWithoutFile(t *testing.T) {
	s := NewRulesStore(filepath.Join(t.TempDir(), "none.json"))
	s.Current()
	s.AdoptLive(`[{"match":"a","key":"b"}]`)
	if r, _ := s.Current(); len(r) != 1 {
		t.Errorf("live: %+v", r)
	}
	s.AdoptLive(`not json`)
	if r, _ := s.Current(); len(r) != 1 {
		t.Errorf("bad live replaced: %+v", r)
	}
}

// --- probe ---

func TestParseStatAndCmdline(t *testing.T) {
	// comm holds spaces and a ')' — fields are counted from the last ')'.
	stat := "123 (a b) c) S 1 123 123 34816 456 4194560 1 0 0 0"
	pg, tp, err := parseStatTpgid(stat)
	if err != nil || pg != 123 || tp != 456 {
		t.Errorf("stat: %d %d %v", pg, tp, err)
	}
	if _, _, err := parseStatTpgid("garbage"); err == nil {
		t.Error("garbage parsed")
	}
	got := parseCmdline([]byte("docker\x00run\x00-e\x00A=b c\x00"))
	if len(got) != 4 || got[3] != "A=b c" {
		t.Errorf("cmdline: %q", got)
	}
}

func TestParsePSFixtures(t *testing.T) {
	procps := "  100   100   300 -bash\n  300   300   300 vim notes.txt\n"
	a, tp := parsePS(procps)
	if tp != 300 || strings.Join(a, " ") != "vim notes.txt" {
		t.Errorf("procps: %q %d", a, tp)
	}
	// a pipeline: two members in the foreground group, leader first wins even when listed second
	bsd := "  200   200   410 -zsh\n  412   410   410 grep x\n  410   410   410 cat file\n"
	a, tp = parsePS(bsd)
	if tp != 410 || a[0] != "cat" {
		t.Errorf("pipeline: %q %d", a, tp)
	}
	// leader gone: first row in the group
	a, _ = parsePS("  9   9   77 -bash\n 79   77   77 less x\n")
	if len(a) == 0 || a[0] != "less" {
		t.Errorf("leader gone: %q", a)
	}
	if a, _ := parsePS(""); a != nil {
		t.Errorf("empty: %q", a)
	}
	if ttyArg("/dev/pts/3") != "pts/3" || ttyArg("/dev/ttys003") != "ttys003" {
		t.Error("ttyArg")
	}
}

func writeProc(t *testing.T, root string, pid, pgrp, tpgid int, comm string, argv ...string) {
	d := filepath.Join(root, fmt.Sprint(pid))
	os.MkdirAll(d, 0o755)
	os.WriteFile(filepath.Join(d, "stat"), []byte(fmt.Sprintf("%d (%s) S 1 %d %d 34816 %d 0 1", pid, comm, pgrp, pgrp, tpgid)), 0o644)
	if argv != nil {
		os.WriteFile(filepath.Join(d, "cmdline"), []byte(strings.Join(argv, "\x00")+"\x00"), 0o644)
	}
}

func TestProbeProcLeaderAndLeaderGone(t *testing.T) {
	root := t.TempDir()
	writeProc(t, root, 100, 100, 300, "bash", "-bash")
	writeProc(t, root, 300, 300, 300, "vim", "vim", "a b")
	p := fgProbe{procRoot: root}
	tp, err := p.tpgid(100)
	if err != nil || tp != 300 {
		t.Fatalf("tpgid %d %v", tp, err)
	}
	a, err := p.leaderArgv(300)
	if err != nil || len(a) != 2 || a[1] != "a b" {
		t.Errorf("argv %q %v", a, err)
	}
	// the leader exited; the lowest pid in the group stands in
	os.RemoveAll(filepath.Join(root, "300"))
	writeProc(t, root, 305, 300, 300, "less", "less", "f")
	writeProc(t, root, 303, 300, 300, "grep", "grep", "x")
	a, err = p.leaderArgv(300)
	if err != nil || a[0] != "grep" {
		t.Errorf("leader gone %q %v", a, err)
	}
	// the shell with no tty
	writeProc(t, root, 400, 400, -1, "bash", "bash")
	if _, err := p.tpgid(400); err == nil {
		t.Error("tpgid -1 accepted")
	}
}

func TestAppProbeCache(t *testing.T) {
	root := t.TempDir()
	writeProc(t, root, 100, 100, 300, "zsh", "-zsh")
	writeProc(t, root, 300, 300, 300, "vim", "vim", "x")
	ap := &AppProbe{probe: fgProbe{procRoot: root}, now: time.Now, recheck: time.Hour}
	pane := Pane{ID: "%1", PID: 100, TTY: "/dev/pts/3", Command: "vim"}
	for i := 0; i < 5; i++ {
		if got := ap.Recognise(pane, nil, 1); got.Key != "vim" {
			t.Fatalf("got %+v", got)
		}
	}
	if ap.probes != 1 {
		t.Errorf("probed %d times, want 1", ap.probes)
	}
	// the foreground group changes (docker run b): re-probe even with the same command name
	writeProc(t, root, 100, 100, 310, "zsh", "-zsh")
	writeProc(t, root, 310, 310, 310, "docker", "docker", "run", "img", "claude")
	pane.Command = "docker"
	if got := ap.Recognise(pane, nil, 1); got.Key != "claude" || ap.probes != 2 {
		t.Errorf("after change: %+v probes=%d", got, ap.probes)
	}
	// new rules generation re-probes
	ap.Recognise(pane, nil, 2)
	if ap.probes != 3 {
		t.Errorf("rules gen: %d", ap.probes)
	}
	// failed probe: the command name
	ap2 := &AppProbe{probe: fgProbe{procRoot: t.TempDir()}, now: time.Now, recheck: time.Hour}
	if got := ap2.Recognise(Pane{ID: "%2", PID: 5, Command: "htop"}, nil, 1); got.Key != "htop" {
		t.Errorf("fallback: %+v", got)
	}
}

func TestAppProbePSRecheck(t *testing.T) {
	calls := 0
	now := time.Unix(1000, 0)
	ap := &AppProbe{
		probe: fgProbe{ps: func(tty string) (string, error) {
			calls++
			return " 1 1 9 -zsh\n 9 9 9 docker run img claude\n", nil
		}},
		now: func() time.Time { return now }, recheck: 5 * time.Second,
	}
	pane := Pane{ID: "%1", PID: 1, TTY: "/dev/ttys003", Command: "docker"}
	ap.Recognise(pane, nil, 1)
	ap.Recognise(pane, nil, 1)
	if calls != 1 {
		t.Errorf("ps calls %d", calls)
	}
	now = now.Add(6 * time.Second)
	ap.Recognise(pane, nil, 1)
	if calls != 2 {
		t.Errorf("no recheck after 5s: %d", calls)
	}
	// at a shell prompt there is no periodic re-run
	shell := Pane{ID: "%1", PID: 1, TTY: "/dev/ttys003", Command: "zsh"}
	ap.Recognise(shell, nil, 1)
	n := calls
	now = now.Add(time.Minute)
	ap.Recognise(shell, nil, 1)
	if calls != n {
		t.Errorf("rechecked at a shell prompt")
	}
}

// --- privacy ---

const secretMarker = "SECRET-MARKER-9c1f"

func TestLayoutNeverCarriesArgv(t *testing.T) {
	root := t.TempDir()
	writeProc(t, root, 100, 100, 300, "zsh", "-zsh")
	writeProc(t, root, 300, 300, 300, "mysql", "mysql", "-p"+secretMarker, "--host", "db")
	f := oneSessionServer()
	f.panes[0]["pane_pid"] = "100"
	f.panes[0]["pane_tty"] = "/dev/pts/3"
	f.panes[0]["pane_current_command"] = "mysql"
	c := newControllerWithRunner("services", false, "", f.run)
	c.appProbe = &AppProbe{probe: fgProbe{procRoot: root}, now: time.Now, recheck: time.Hour}
	if err := c.RefreshLayout(); err != nil {
		t.Fatal(err)
	}
	l := c.GetLayout()
	if l.ActivePaneApp == nil || l.ActivePaneApp.Key != "mysql" {
		t.Fatalf("app: %+v", l.ActivePaneApp)
	}
	blob, _ := json.Marshal(l)
	if strings.Contains(string(blob), secretMarker) {
		t.Errorf("layout JSON holds the secret: %s", blob)
	}
	if !strings.Contains(string(blob), `"activePaneApp":{"key":"mysql","label":"mysql","gen":1,"source":"proc"}`) {
		t.Errorf("no activePaneApp in %s", blob)
	}
	if strings.Contains(string(blob), "pane_pid") || strings.Contains(string(blob), "/dev/pts") {
		t.Errorf("machine fields leaked: %s", blob)
	}
}
