package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"tmuxtogo/pkg/integrations"
	"tmuxtogo/pkg/launch"
)

// shTransport runs commands with the real sh against a temp HOME.
type shTransport struct{ home string }

func (s *shTransport) cmd(ctx context.Context, remote string) *exec.Cmd {
	c := exec.CommandContext(ctx, "sh", "-c", remote)
	c.Env = append(os.Environ(), "HOME="+s.home)
	return c
}
func (s *shTransport) Run(ctx context.Context, remote string) (string, string, error) {
	var o, e bytes.Buffer
	c := s.cmd(ctx, remote)
	c.Stdout, c.Stderr = &o, &e
	err := c.Run()
	return o.String(), e.String(), err
}
func (s *shTransport) RunWithStdin(ctx context.Context, remote string, in io.Reader) (string, error) {
	var e bytes.Buffer
	c := s.cmd(ctx, remote)
	c.Stdin, c.Stderr = in, &e
	err := c.Run()
	return e.String(), err
}
func (s *shTransport) Start(context.Context, launch.AttemptSpec) (launch.Attempt, error) {
	return nil, errors.New("unused")
}
func (s *shTransport) Local() bool                               { return true }
func (s *shTransport) Where() string                             { return "test" }
func (s *shTransport) Target() string                            { return "test" }
func (*shTransport) Connect(context.Context, launch.Grant) error { return nil }
func (s *shTransport) Shutdown(context.Context)                  {}

// toySet is the repo's example integration under the visible id "ex1".
func toySet(t *testing.T) *integrations.Set {
	t.Helper()
	root := "../integrations"
	m := fstest.MapFS{}
	read := func(rel string) []byte {
		b, err := os.ReadFile(filepath.Join(root, rel))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	m["gate.sh"] = &fstest.MapFile{Data: read("gate.sh")}
	err := fs.WalkDir(os.DirFS(root+"/example"), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b := read("example/" + p)
		if p == "manifest" {
			b = bytes.Replace(b, []byte("id: example"), []byte("id: ex1"), 1)
		}
		m["ex1/"+p] = &fstest.MapFile{Data: b, Mode: 0o755}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return integrations.New(m)
}

func newUI(in string, interactive bool) (integrationsUI, *bytes.Buffer, *bytes.Buffer) {
	var out, errb bytes.Buffer
	return integrationsUI{Out: &out, Err: &errb, In: bufio.NewReader(strings.NewReader(in)), Interactive: interactive}, &out, &errb
}

func TestParseIntegrationsArgs(t *testing.T) {
	cases := []struct {
		argv   []string
		action string
		ids    []string
		host   string
		yes    bool
		dry    bool
		bad    bool
	}{
		{argv: []string{"status"}, action: "status"},
		{argv: []string{"status", "--host", "box"}, action: "status", host: "box"},
		{argv: []string{"apply", "bash", "claude", "--yes"}, action: "apply", ids: []string{"bash", "claude"}, yes: true},
		{argv: []string{"--yes", "update", "bash", "--host=h"}, action: "apply", ids: []string{"bash"}, yes: true, host: "h"},
		{argv: []string{"remove", "--dry-run", "bash"}, action: "remove", ids: []string{"bash"}, dry: true},
		{argv: []string{}, bad: true},
		{argv: []string{"frobnicate"}, bad: true},
		{argv: []string{"status", "--yes"}, bad: true},
	}
	for _, c := range cases {
		a, err := parseIntegrationsArgs(c.argv, io.Discard)
		if c.bad {
			if err == nil {
				t.Errorf("%v: want an error", c.argv)
			}
			continue
		}
		if err != nil {
			t.Errorf("%v: %v", c.argv, err)
			continue
		}
		if a.Action != c.action || strings.Join(a.IDs, ",") != strings.Join(c.ids, ",") || a.Host != c.host || a.Yes != c.yes || a.DryRun != c.dry {
			t.Errorf("%v: got %+v", c.argv, a)
		}
	}
}

func TestStatusTable(t *testing.T) {
	rs := []integrations.Result{
		{ID: "bash", State: integrations.Missing, Carried: "1"},
		{ID: "claude", State: integrations.Outdated, Installed: "1", Carried: "2", Detail: []string{"old hooks"}, Declined: true},
		{ID: "x", Err: errors.New("boom")},
	}
	got := statusTable(rs, map[string]string{"claude": "no"})
	for _, want := range []string{"INTEGRATION", "VERIFIED", "bash", "missing", "outdated (declined)", "old hooks", "error", "boom"} {
		if !strings.Contains(got, want) {
			t.Errorf("table lacks %q:\n%s", want, got)
		}
	}
	if strings.Contains(got, "\x1b[") {
		t.Error("no colour codes in a table")
	}
	if n := len(strings.Split(strings.TrimSpace(got), "\n")); n != 4 {
		t.Errorf("want header + 3 rows, got %d lines", n)
	}
}

func TestStoplightPhrase(t *testing.T) {
	got := stoplightPhrase([]integrations.Result{
		{ID: "bash", State: integrations.Missing}, {ID: "claude", State: integrations.Outdated}, {ID: "z", State: integrations.Current}})
	if got != "bash is missing, claude is out of date" {
		t.Fatal(got)
	}
}

func TestIntegrationsCommandFlow(t *testing.T) {
	sh := &shTransport{home: t.TempDir()}
	set := toySet(t)
	ctx := context.Background()
	run := func(in string, interactive bool, argv ...string) (string, error) {
		a, err := parseIntegrationsArgs(argv, io.Discard)
		if err != nil {
			t.Fatal(err)
		}
		ui, out, _ := newUI(in, interactive)
		err = runIntegrations(ctx, set, sh, ui, a)
		return out.String(), err
	}
	out, err := run("", false, "status")
	if err != nil || !strings.Contains(out, "ex1") || !strings.Contains(out, "missing") {
		t.Fatalf("status: %q %v", out, err)
	}
	// dry run changes nothing
	out, err = run("", false, "apply", "--dry-run")
	if err != nil || !strings.Contains(out, "dry run") || !strings.Contains(out, "+++") {
		t.Fatalf("dry run: %q %v", out, err)
	}
	if _, e := os.Stat(filepath.Join(sh.home, ".tmuxtogo-example")); e == nil {
		t.Fatal("dry run applied")
	}
	// no terminal and no --yes: refuses
	if _, err = run("", false, "apply"); err == nil || !strings.Contains(err.Error(), "--yes") {
		t.Fatalf("want a --yes hint: %v", err)
	}
	// answer n: nothing changes
	out, err = run("n\n", true, "apply")
	if err != nil || !strings.Contains(out, "Apply these changes? [y/N]") || !strings.Contains(out, "nothing changed") {
		t.Fatalf("decline: %q %v", out, err)
	}
	// answer y
	out, err = run("y\n", true, "apply")
	if err != nil || !strings.Contains(out, "ex1: applied") {
		t.Fatalf("apply: %q %v", out, err)
	}
	if !strings.Contains(out, "new tmux windows only") || !strings.Contains(out, manualSetupURL) {
		t.Fatalf("apply does not say new windows only and link the manual setup: %q", out)
	}
	out, _ = run("", false, "status")
	if !strings.Contains(out, "current") {
		t.Fatalf("after apply: %q", out)
	}
	// apply again: nothing to do
	if out, err = run("", false, "apply", "--yes"); err != nil || !strings.Contains(out, "left alone") && !strings.Contains(out, "nothing to do") {
		t.Fatalf("second apply: %q %v", out, err)
	}
	// remove
	out, err = run("", false, "remove", "--yes")
	if err != nil || !strings.Contains(out, "ex1: removed") {
		t.Fatalf("remove: %q %v", out, err)
	}
	if out, _ = run("", false, "status"); !strings.Contains(out, "missing") {
		t.Fatalf("after remove: %q", out)
	}
}

func TestLaunchPromptAnswers(t *testing.T) {
	ctx := context.Background()
	for _, c := range []struct {
		name, in, mode string
		interactive    bool
		wantPrompt     bool
		wantApplied    bool
		wantDeclined   bool
	}{
		{"apply", "a\n", "ask", true, true, true, false},
		{"skip", "s\n", "ask", true, true, false, false},
		{"never", "n\n", "ask", true, true, false, true},
		{"off", "a\n", "off", true, false, false, false},
		{"no terminal", "a\n", "ask", false, false, false, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			sh := &shTransport{home: t.TempDir()}
			set := toySet(t)
			ui, out, _ := newUI(c.in, c.interactive)
			launchPrompt(ctx, set, sh, ui, c.mode, "test")
			got := out.String()
			if c.wantPrompt != strings.Contains(got, "Stoplights: ex1 is missing. [a]pply  [s]kip  [n]ever on this machine") {
				t.Errorf("prompt shown = %v, output %q", !c.wantPrompt, got)
			}
			_, e := os.Stat(filepath.Join(sh.home, ".tmuxtogo-example"))
			if (e == nil) != c.wantApplied {
				t.Errorf("applied = %v", e == nil)
			}
			if strings.Contains(got, "new tmux windows only") != c.wantApplied || strings.Contains(got, manualSetupURL) != c.wantApplied {
				t.Errorf("takes-effect note shown = %v, want %v: %q", !c.wantApplied, c.wantApplied, got)
			}
			st, _ := set.State(ctx, sh)
			if st.IsDeclined("ex1") != c.wantDeclined {
				t.Errorf("declined = %v", st.IsDeclined("ex1"))
			}
		})
	}
}

// After "never", the next launch does not ask; after the machine is current it does not either.
func TestLaunchPromptOnceAfterNever(t *testing.T) {
	ctx := context.Background()
	sh := &shTransport{home: t.TempDir()}
	set := toySet(t)
	ui, _, _ := newUI("n\n", true)
	launchPrompt(ctx, set, sh, ui, "ask", "test")
	ui, out, _ := newUI("a\n", true)
	launchPrompt(ctx, set, sh, ui, "ask", "test")
	if out.Len() != 0 {
		t.Fatalf("asked again after never: %q", out.String())
	}
	// naming it by hand takes the decline back
	a, _ := parseIntegrationsArgs([]string{"apply", "ex1", "--yes"}, io.Discard)
	ui, _, _ = newUI("", false)
	if err := runIntegrations(ctx, set, sh, ui, a); err != nil {
		t.Fatal(err)
	}
	if st, _ := set.State(ctx, sh); st.IsDeclined("ex1") {
		t.Fatal("apply should lift the decline")
	}
}

func TestIntegrationsModeFlagAndConfig(t *testing.T) {
	dir := t.TempDir()
	if m := integrationsMode("", dir); m != "ask" {
		t.Fatal(m)
	}
	os.WriteFile(filepath.Join(dir, "launcher.json"), []byte(`{"integrations":"off"}`), 0o600)
	if m := integrationsMode("", dir); m != "off" {
		t.Fatal(m)
	}
	if m := integrationsMode("ask", dir); m != "ask" {
		t.Fatal("the flag wins over the config file:", m)
	}
}

func TestIntegrationsFlagParsing(t *testing.T) {
	o, err := launch.ParseArgs([]string{"--integrations=off", "box"}, io.Discard)
	if err != nil || o.Integrations() != "off" {
		t.Fatalf("%v %v", o, err)
	}
	if _, err := launch.ParseArgs([]string{"--integrations=maybe", "box"}, io.Discard); err == nil {
		t.Fatal("bad value must be rejected")
	}
	if o, _ := launch.ParseArgs([]string{"box"}, io.Discard); o.Integrations() != "" {
		t.Fatal("unset by default")
	}
}

// The manual setup link lands on a heading that exists in docs/stoplights.md (GitHub's slug: lower
// case, punctuation dropped, spaces to dashes). The app links the same section.
func TestManualSetupLinkHeadingExists(t *testing.T) {
	const prefix = "https://github.com/sparant/TmuxToGo/blob/local-main/"
	if !strings.HasPrefix(manualSetupURL, prefix) {
		t.Fatalf("%s: not a local-main docs link", manualSetupURL)
	}
	file, anchor, _ := strings.Cut(strings.TrimPrefix(manualSetupURL, prefix), "#")
	b, err := os.ReadFile(filepath.Join("..", file))
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(b), "\n") {
		h := strings.TrimLeft(line, "#")
		if h == line || !strings.HasPrefix(h, " ") {
			continue
		}
		slug := strings.Map(func(r rune) rune {
			switch {
			case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '-', r == '_':
				return r
			case r == ' ':
				return '-'
			}
			return -1
		}, strings.ToLower(strings.TrimSpace(h)))
		if slug == anchor {
			return
		}
	}
	t.Fatalf("no heading #%s in %s", anchor, file)
}
