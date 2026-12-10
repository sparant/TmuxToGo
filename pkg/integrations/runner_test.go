package integrations

import (
	"archive/tar"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"tmuxtogo/pkg/launch"
)

// ---- transports -----------------------------------------------------------

// shellTransport runs commands with the real sh against a temp HOME: the same
// path an ssh transport takes, minus ssh.
type shellTransport struct {
	home string
	path string
}

func newShell(t *testing.T) *shellTransport {
	t.Helper()
	home := t.TempDir()
	stub := t.TempDir() // stub tmux and claude, so `requires` is met without them
	for _, n := range []string{"tmux", "claude"} {
		if _, err := exec.LookPath(n); err != nil {
			os.WriteFile(filepath.Join(stub, n), []byte("#!/bin/sh\nexit 0\n"), 0o755)
		}
	}
	return &shellTransport{home: home, path: stub + string(os.PathListSeparator) + os.Getenv("PATH")}
}

func (s *shellTransport) cmd(ctx context.Context, remote string) *exec.Cmd {
	c := exec.CommandContext(ctx, "sh", "-c", remote)
	c.Env = append(os.Environ(), "HOME="+s.home, "PATH="+s.path)
	c.Env = append(c.Env, "TTG_STOPLIGHT_SUPPRESS=")
	return c
}
func (s *shellTransport) Run(ctx context.Context, remote string) (string, string, error) {
	var out, errb strings.Builder
	c := s.cmd(ctx, remote)
	c.Stdout, c.Stderr = &out, &errb
	err := c.Run()
	return out.String(), errb.String(), err
}
func (s *shellTransport) RunWithStdin(ctx context.Context, remote string, in io.Reader) (string, error) {
	var errb strings.Builder
	c := s.cmd(ctx, remote)
	c.Stdin, c.Stderr = in, &errb
	err := c.Run()
	return errb.String(), err
}
func (s *shellTransport) Start(context.Context, launch.AttemptSpec) (launch.Attempt, error) {
	return nil, errors.New("not used")
}
func (s *shellTransport) Local() bool                               { return true }
func (s *shellTransport) Where() string                             { return "test" }
func (s *shellTransport) Target() string                            { return "test" }
func (*shellTransport) Connect(context.Context, launch.Grant) error { return nil }
func (s *shellTransport) Shutdown(context.Context)                  {}
func (s *shellTransport) file(rel string) string                    { return filepath.Join(s.home, rel) }
func (s *shellTransport) read(t *testing.T, rel string) string {
	t.Helper()
	b, err := os.ReadFile(s.file(rel))
	if err != nil {
		return ""
	}
	return string(b)
}

// fakeTransport records commands and answers from a script; it runs nothing.
type fakeTransport struct {
	mu     sync.Mutex
	runs   []string
	stdins [][]byte
	answer func(remote string) (string, string, error)
	block  bool // hang until the context ends
}

func (f *fakeTransport) Run(ctx context.Context, remote string) (string, string, error) {
	f.mu.Lock()
	f.runs = append(f.runs, remote)
	f.mu.Unlock()
	if f.block {
		<-ctx.Done()
		return "", "", ctx.Err()
	}
	if f.answer != nil {
		return f.answer(remote)
	}
	return "", "", nil
}
func (f *fakeTransport) RunWithStdin(ctx context.Context, remote string, in io.Reader) (string, error) {
	b, _ := io.ReadAll(in)
	f.mu.Lock()
	f.runs = append(f.runs, remote)
	f.stdins = append(f.stdins, b)
	f.mu.Unlock()
	return "", nil
}
func (f *fakeTransport) Start(context.Context, launch.AttemptSpec) (launch.Attempt, error) {
	return nil, errors.New("not used")
}
func (f *fakeTransport) Local() bool                               { return false }
func (f *fakeTransport) Where() string                             { return "fake" }
func (f *fakeTransport) Target() string                            { return "fake" }
func (*fakeTransport) Connect(context.Context, launch.Grant) error { return nil }
func (f *fakeTransport) Shutdown(context.Context)                  {}

func toy(files map[string]string) fstest.MapFS {
	m := fstest.MapFS{"gate.sh": {Data: mustRead("../../integrations/gate.sh")}}
	for k, v := range files {
		m[k] = &fstest.MapFile{Data: []byte(v)}
	}
	return m
}
func mustRead(p string) []byte {
	b, err := os.ReadFile(p)
	if err != nil {
		panic(err)
	}
	return b
}

const toyManifest = "id: toy\nname: Toy\nversion: 1\nsummary: a toy\n"

// ---- manifest -------------------------------------------------------------

func TestManifest(t *testing.T) {
	m, err := ParseManifest([]byte("# c\nid: a-b\nname: A B\nversion: 1.2\nsummary: s\nrequires: jq tmux\napplies: [ -d / ]\n"))
	if err != nil {
		t.Fatal(err)
	}
	if m.ID != "a-b" || m.Version != "1.2" || len(m.Requires) != 2 || m.Applies != "[ -d / ]" {
		t.Fatalf("%+v", m)
	}
	m, _ = ParseManifest([]byte(toyManifest))
	if m.Applies != "true" || len(m.Requires) != 0 {
		t.Fatalf("defaults: %+v", m)
	}
	for name, in := range map[string]string{
		"unknown key": toyManifest + "colour: red\n",
		"duplicate":   toyManifest + "name: again\n",
		"no id":       "name: x\nversion: 1\nsummary: s\n",
		"no colon":    toyManifest + "garbage\n",
		"bad version": "id: x\nname: x\nversion: one\nsummary: s\n",
		"bad id":      "id: X_Y\nname: x\nversion: 1\nsummary: s\n",
		"empty value": "id: x\nname:\nversion: 1\nsummary: s\n",
		"bad require": toyManifest + "requires: a;b\n",
	} {
		if _, err := ParseManifest([]byte(in)); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
	if _, err := ParseManifest([]byte(toyManifest + "colour: red\n")); err == nil || !strings.Contains(err.Error(), "colour") {
		t.Errorf("the unknown key should be named, got %v", err)
	}
}

func TestSupportedHidesExample(t *testing.T) {
	ms, err := Supported()
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, m := range ms {
		ids = append(ids, m.ID)
	}
	if strings.Join(ids, ",") != "bash,claude" {
		t.Fatalf("supported = %v, want bash,claude (and never example)", ids)
	}
	if _, err := Default.Load("example"); err != nil {
		t.Fatalf("example must still load for tests: %v", err)
	}
	if _, err := Default.Load("../x"); !errors.Is(err, ErrUnknown) {
		t.Fatalf("a path-like id must be refused, got %v", err)
	}
}

func TestEveryEmbeddedManifestLoads(t *testing.T) {
	for _, id := range []string{"bash", "claude", "example"} {
		in, err := Default.Load(id)
		if err != nil {
			t.Errorf("%s: %v", id, err)
			continue
		}
		if _, n, err := Default.payload(in); err != nil || n < 2 {
			t.Errorf("%s payload: %d files, %v", id, n, err)
		}
	}
}

// ---- over a fake transport ------------------------------------------------

func TestCheckCommandsAndPayload(t *testing.T) {
	fsys := toy(map[string]string{"toy/manifest": toyManifest + "requires: jq\n", "toy/detect.sh": "echo missing", "toy/apply.sh": "true", "toy/remove.sh": "true", "toy/files/a.txt": "A", "toy/files/sub/b.sh": "B"})
	ft := &fakeTransport{answer: func(remote string) (string, string, error) {
		if strings.Contains(remote, "TTG_INT_DIR") {
			return "missing\ninstalled: 0.9\nsome detail\n", "", nil
		}
		return "", "", nil
	}}
	s := New(fsys)
	var logs []string
	s.Log = func(l string) { logs = append(logs, l) }
	res := s.Check(context.Background(), ft, "toy")
	if len(res) != 1 || res[0].Err != nil || res[0].State != Missing || res[0].Installed != "0.9" || len(res[0].Detail) != 1 || res[0].Detail[0] != "some detail" || res[0].Carried != "1" {
		t.Fatalf("%+v", res)
	}
	if len(ft.stdins) != 1 {
		t.Fatalf("one payload shipped, got %d", len(ft.stdins))
	}
	tr := tar.NewReader(strings.NewReader(string(ft.stdins[0])))
	got := map[string]string{}
	for {
		h, err := tr.Next()
		if err != nil {
			break
		}
		b, _ := io.ReadAll(tr)
		got[h.Name] = string(b)
		if h.Name == "sub/b.sh" && h.Mode != 0o755 {
			t.Errorf("scripts must be executable, mode %o", h.Mode)
		}
	}
	if got["a.txt"] != "A" || got["sub/b.sh"] != "B" || got["VERSION"] != "1\n" {
		t.Fatalf("payload = %v", got)
	}
	var detect string
	for _, r := range ft.runs {
		if strings.Contains(r, "TTG_INT_REQUIRES") {
			detect = r
		}
	}
	for _, want := range []string{"TTG_INT_VERSION", "TTG_INT_DRYRUN=0", "TTG_INT_BACKUP", "'jq'", "echo missing", "stage"} {
		if !strings.Contains(detect, want) {
			t.Errorf("detect command lacks %q:\n%s", want, detect)
		}
	}
	if last := ft.runs[len(ft.runs)-1]; !strings.Contains(last, "rm -rf") || !strings.Contains(last, "stage") {
		t.Errorf("the staged payload must be removed after a check, last command: %s", last)
	}
	var steps int
	for _, l := range logs {
		if strings.Contains(l, "toy:") {
			steps++
		}
	}
	if steps < 3 {
		t.Errorf("one log line per step, got %v", logs)
	}
}

func TestBadAnswerAndTimeout(t *testing.T) {
	fsys := toy(map[string]string{"toy/manifest": toyManifest, "toy/detect.sh": "echo", "toy/apply.sh": "true", "toy/remove.sh": "true"})
	s := New(fsys)
	bad := &fakeTransport{answer: func(string) (string, string, error) { return "maybe\n", "", nil }}
	if r := s.Check(context.Background(), bad, "toy"); r[0].Err == nil || !strings.Contains(r[0].Err.Error(), "maybe") {
		t.Fatalf("a non-state answer is an error, got %+v", r[0])
	}
	empty := &fakeTransport{answer: func(string) (string, string, error) { return "\n", "", nil }}
	if r := s.Check(context.Background(), empty, "toy"); r[0].Err == nil {
		t.Fatal("an empty answer is an error")
	}
	s.Timeout = 50 * time.Millisecond
	hang := &fakeTransport{block: true}
	start := time.Now()
	r := s.Check(context.Background(), hang, "toy")
	if r[0].Err == nil || !strings.Contains(r[0].Err.Error(), "timed out") {
		t.Fatalf("want a timeout error, got %+v", r[0].Err)
	}
	if time.Since(start) > 3*time.Second {
		t.Fatal("the per-call timeout did not bound the check")
	}
	if r := s.Check(context.Background(), hang, "nope"); !errors.Is(r[0].Err, ErrUnknown) {
		t.Fatalf("unknown id: %v", r[0].Err)
	}
}

// ---- over a real sh, temp HOME --------------------------------------------

func TestToyEndToEnd(t *testing.T) {
	sh := newShell(t)
	s := Default
	ctx := context.Background()
	ex := ".tmuxtogo-example"

	r := s.Check(ctx, sh, "example")[0]
	if r.Err != nil || r.State != Missing {
		t.Fatalf("fresh: %+v", r)
	}
	if _, err := os.Stat(sh.file(".local/state/tmuxtogo/stage/example")); err == nil {
		t.Fatal("the staged payload must not linger after Check")
	}
	diff, err := s.Changes(ctx, sh, "example")
	if err != nil || !strings.Contains(diff, "hello from the tmuxtogo example") || !strings.Contains(diff, "+++") {
		t.Fatalf("changes: %q %v", diff, err)
	}
	if sh.read(t, ex) != "" || sh.read(t, ".local/share/tmuxtogo/integrations/example/VERSION") != "" {
		t.Fatal("Changes must not change the machine")
	}

	r, err = s.Apply(ctx, sh, "example", "desktop")
	if err != nil || r.State != Current {
		t.Fatalf("apply: %+v %v", r, err)
	}
	if !strings.Contains(sh.read(t, ex), "hello from") || sh.read(t, ".local/share/tmuxtogo/integrations/example/VERSION") != "1\n" {
		t.Fatal("apply did not install")
	}
	st, err := s.State(ctx, sh)
	if err != nil || st.Applied["example"].By != "desktop" || st.Applied["example"].Version != "1" {
		t.Fatalf("state: %+v %v", st, err)
	}

	// apply twice is a no-op, and says so without running anything
	r, err = s.Apply(ctx, sh, "example", "desktop")
	if err != nil || r.Skipped != "already current" {
		t.Fatalf("second apply: %+v %v", r, err)
	}

	// a user edit is modified, and Apply repairs it with a backup
	os.WriteFile(sh.file(ex), []byte("mine\n"), 0o644)
	if r := s.Check(ctx, sh, "example")[0]; r.State != Modified {
		t.Fatalf("edited: %+v", r)
	}
	if r, err = s.Apply(ctx, sh, "example", "phone"); err != nil || r.State != Current {
		t.Fatalf("re-apply: %+v %v", r, err)
	}
	bk, _ := filepath.Glob(sh.file(".local/state/tmuxtogo/backups/example/*/tmuxtogo-example"))
	if len(bk) != 1 {
		t.Fatalf("the edited file should be backed up once, got %v", bk)
	}

	// an older payload on the machine is outdated; newer is left alone
	os.WriteFile(sh.file(".local/share/tmuxtogo/integrations/example/VERSION"), []byte("0.5\n"), 0o644)
	os.WriteFile(sh.file(ex), []byte("old\n"), 0o644)
	if r := s.Check(ctx, sh, "example")[0]; r.State != Outdated {
		t.Fatalf("old payload: %+v", r)
	}
	os.WriteFile(sh.file(".local/share/tmuxtogo/integrations/example/VERSION"), []byte("7\n"), 0o644)
	r, err = s.Apply(ctx, sh, "example", "desktop")
	if err != nil || r.State != Newer || r.Skipped == "" {
		t.Fatalf("newer: %+v %v", r, err)
	}
	if sh.read(t, ex) != "old\n" || sh.read(t, ".local/share/tmuxtogo/integrations/example/VERSION") != "7\n" {
		t.Fatal("a newer machine must be left untouched")
	}
	if _, err := s.Changes(ctx, sh, "example"); !errors.Is(err, ErrNewer) {
		t.Fatalf("changes on newer: %v", err)
	}

	// remove
	rm, err := s.ChangesRemove(ctx, sh, "example")
	if err != nil || !strings.Contains(rm, "old") {
		t.Fatalf("remove diff: %q %v", rm, err)
	}
	if r, err = s.Remove(ctx, sh, "example"); err != nil || r.State != Missing {
		t.Fatalf("remove: %+v %v", r, err)
	}
	if _, err := os.Stat(sh.file(ex)); err == nil {
		t.Fatal("remove left the file")
	}
	if _, err := os.Stat(sh.file(".local/share/tmuxtogo/integrations/example")); err == nil {
		t.Fatal("remove left the payload")
	}
	if st, _ := s.State(ctx, sh); len(st.Applied) != 0 {
		t.Fatalf("remove should clear the record: %+v", st)
	}
	if _, err := s.Verify(ctx, sh, "example"); !errors.Is(err, ErrNoVerify) {
		t.Fatalf("verify without verify.sh: %v", err)
	}
}

func TestDecline(t *testing.T) {
	sh := newShell(t)
	ctx := context.Background()
	if err := Decline(ctx, sh, "bash"); err != nil {
		t.Fatal(err)
	}
	Decline(ctx, sh, "bash")
	if err := Decline(ctx, sh, "nope"); !errors.Is(err, ErrUnknown) {
		t.Fatalf("decline unknown: %v", err)
	}
	st, _ := Default.State(ctx, sh)
	if len(st.Declined) != 1 || !st.IsDeclined("bash") {
		t.Fatalf("%+v", st)
	}
	if r := Check(ctx, sh, "bash")[0]; !r.Declined {
		t.Fatalf("check should say declined: %+v", r)
	}
	if err := Undecline(ctx, sh, "bash"); err != nil {
		t.Fatal(err)
	}
	if st, _ := Default.State(ctx, sh); st.IsDeclined("bash") {
		t.Fatal("still declined")
	}
	os.WriteFile(sh.file(".local/state/tmuxtogo/integrations.json"), []byte("{nope"), 0o644)
	if _, err := Default.State(ctx, sh); err == nil {
		t.Fatal("a garbled state file is an error")
	}
	if r := Check(ctx, sh, "example"); r[0].Err != nil {
		t.Fatalf("a garbled state file must not fail a check: %v", r[0].Err)
	}
}

func TestFailingScriptKeepsStderrTail(t *testing.T) {
	var many strings.Builder
	for i := 0; i < 40; i++ {
		many.WriteString("echo noise-" + string(rune('a'+i%26)) + " >&2\n")
	}
	fsys := toy(map[string]string{
		"toy/manifest": toyManifest, "toy/detect.sh": "echo missing", "toy/remove.sh": "true",
		"toy/apply.sh": many.String() + "echo 'the real reason' >&2\nexit 3\n",
	})
	sh := newShell(t)
	_, err := New(fsys).Apply(context.Background(), sh, "toy", "t")
	var se *StepError
	if !errors.As(err, &se) || se.Step != "apply" {
		t.Fatalf("want a StepError for apply, got %v", err)
	}
	if !strings.Contains(se.Stderr, "the real reason") || strings.Count(se.Stderr, "\n") > 14 {
		t.Fatalf("stderr tail wrong (%d lines): %q", strings.Count(se.Stderr, "\n"), se.Stderr)
	}
	if !strings.Contains(err.Error(), "the real reason") {
		t.Fatalf("the message should carry it: %v", err)
	}
	if st, _ := New(fsys).State(context.Background(), sh); len(st.Applied) != 0 {
		t.Fatal("a failed apply must not be recorded")
	}
}

func TestNewerSkipsApplyScript(t *testing.T) {
	fsys := toy(map[string]string{
		"toy/manifest": toyManifest, "toy/detect.sh": "echo newer", "toy/remove.sh": "true",
		"toy/apply.sh": "touch \"$HOME/apply-ran\"",
	})
	sh := newShell(t)
	r, err := New(fsys).Apply(context.Background(), sh, "toy", "t")
	if err != nil || r.State != Newer || r.Skipped == "" {
		t.Fatalf("%+v %v", r, err)
	}
	if _, err := os.Stat(sh.file("apply-ran")); err == nil {
		t.Fatal("apply.sh must not run when the machine is newer")
	}
}

func TestNotApplicable(t *testing.T) {
	fsys := toy(map[string]string{
		"toy/manifest": toyManifest + "requires: definitely-not-a-tool-xyz\n", "toy/detect.sh": "echo current", "toy/remove.sh": "true",
		"toy/apply.sh": "touch \"$HOME/apply-ran\"",
		"tw/manifest":  "id: tw\nname: T\nversion: 1\nsummary: s\napplies: [ -e \"$HOME/never\" ]\n", "tw/detect.sh": "echo current", "tw/remove.sh": "true", "tw/apply.sh": "true",
	})
	sh := newShell(t)
	s := New(fsys)
	for _, id := range []string{"toy", "tw"} {
		r := s.Check(context.Background(), sh, id)[0]
		if r.Err != nil || r.State != NotApplicable || len(r.Detail) == 0 {
			t.Fatalf("%s: %+v", id, r)
		}
		if _, err := s.Apply(context.Background(), sh, id, "t"); !errors.Is(err, ErrNotApplicable) {
			t.Fatalf("%s apply: %v", id, err)
		}
		if _, err := s.Changes(context.Background(), sh, id); !errors.Is(err, ErrNotApplicable) {
			t.Fatalf("%s changes: %v", id, err)
		}
	}
	if !strings.Contains(s.Check(context.Background(), sh, "toy")[0].Detail[0], "definitely-not-a-tool-xyz") {
		t.Fatal("the missing tool should be named")
	}
	if _, err := os.Stat(sh.file("apply-ran")); err == nil {
		t.Fatal("apply.sh ran on a machine it does not apply to")
	}
}

func TestCheckAllListsSupported(t *testing.T) {
	sh := newShell(t)
	res := Check(context.Background(), sh)
	if len(res) != 2 || res[0].ID != "bash" || res[1].ID != "claude" {
		t.Fatalf("%+v", res)
	}
	for _, r := range res {
		if r.Err != nil {
			t.Errorf("%s: %v", r.ID, r.Err)
		}
	}
}

// The shipped integrations through the runner, on a temp HOME.
func TestBashThroughRunner(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("no bash")
	}
	sh := newShell(t)
	ctx := context.Background()
	orig := "export A=1\n"
	os.WriteFile(sh.file(".bashrc"), []byte(orig), 0o644)
	os.WriteFile(sh.file(".bash_profile"), []byte("export P=1\n"), 0o644)

	if r := Check(ctx, sh, "bash")[0]; r.Err != nil || r.State != Missing {
		t.Fatalf("%+v", r)
	}
	r, err := Apply(ctx, sh, "bash", "desktop")
	if err != nil || r.State != Current {
		t.Fatalf("apply: %+v %v", r, err)
	}
	for _, f := range []string{".bashrc", ".bash_profile"} {
		if !strings.Contains(sh.read(t, f), "# >>> tmuxtogo stoplights >>>") {
			t.Errorf("%s has no block", f)
		}
	}
	if _, err := os.Stat(sh.file(".local/share/tmuxtogo/integrations/bash/hooks.sh")); err != nil {
		t.Fatal("payload not installed")
	}
	d1 := sh.read(t, ".bashrc")
	if r, _ := Apply(ctx, sh, "bash", "desktop"); r.Skipped != "already current" || sh.read(t, ".bashrc") != d1 {
		t.Fatalf("apply twice: %+v", r)
	}
	// user edit inside the block -> modified, and Changes shows the repair
	os.WriteFile(sh.file(".bashrc"), []byte(strings.Replace(d1, "[ -n", "# x [ -n", 1)), 0o644)
	if r := Check(ctx, sh, "bash")[0]; r.State != Modified {
		t.Fatalf("%+v", r)
	}
	diff, err := Changes(ctx, sh, "bash")
	if err != nil || !strings.Contains(diff, "-# x [ -n") {
		t.Fatalf("diff %q %v", diff, err)
	}
	if _, err := Apply(ctx, sh, "bash", "desktop"); err != nil {
		t.Fatal(err)
	}
	if r := Check(ctx, sh, "bash")[0]; r.State != Current {
		t.Fatalf("%+v", r)
	}
	if _, err := Remove(ctx, sh, "bash"); err != nil {
		t.Fatal(err)
	}
	if sh.read(t, ".bashrc") != orig || sh.read(t, ".bash_profile") != "export P=1\n" {
		t.Fatalf("remove did not restore: %q %q", sh.read(t, ".bashrc"), sh.read(t, ".bash_profile"))
	}
	if r := Check(ctx, sh, "bash")[0]; r.State != Missing {
		t.Fatalf("%+v", r)
	}
}

func TestClaudeThroughRunner(t *testing.T) {
	if _, err := exec.LookPath("jq"); err != nil {
		t.Skip("no jq")
	}
	sh := newShell(t)
	ctx := context.Background()
	user := `{"model":"opus","hooks":{"Stop":[{"hooks":[{"type":"command","command":"mine"}]}]},"zed":1}`
	os.MkdirAll(sh.file(".claude"), 0o755)
	os.WriteFile(sh.file(".claude/settings.json"), []byte(user), 0o644)
	r, err := Apply(ctx, sh, "claude", "phone")
	if err != nil || r.State != Current {
		t.Fatalf("%+v %v", r, err)
	}
	got := sh.read(t, ".claude/settings.json")
	if !strings.Contains(got, `"mine"`) || !strings.Contains(got, `"zed": 1`) || !strings.Contains(got, "@ttg_working") {
		t.Fatal(got)
	}
	if v, err := Verify(ctx, sh, "claude"); err != nil || !v.OK {
		t.Fatalf("verify: %+v %v", v, err)
	}
	// unparsable: broken, untouched, apply fails with its message
	os.WriteFile(sh.file(".claude/settings.json"), []byte("{ nope"), 0o644)
	if r := Check(ctx, sh, "claude")[0]; r.State != Broken {
		t.Fatalf("%+v", r)
	}
	if _, err := Apply(ctx, sh, "claude", "phone"); err == nil || !strings.Contains(err.Error(), "not") {
		t.Fatalf("apply on a broken file: %v", err)
	}
	if sh.read(t, ".claude/settings.json") != "{ nope" {
		t.Fatal("a broken file must not be rewritten")
	}
	if v, _ := Verify(ctx, sh, "claude"); v.OK || v.Output == "" {
		t.Fatalf("verify should fail with a reason: %+v", v)
	}
}
