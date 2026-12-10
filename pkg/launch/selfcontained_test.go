package launch

// The package must stay copyable on its own: the iPhone app vendors just
// pkg/launch and what it imports, and ships to a platform with no ssh binary
// and no way to run programs.

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func goTool(t *testing.T) string {
	t.Helper()
	g, err := exec.LookPath("go")
	if err != nil {
		t.Skip("no go tool on PATH")
	}
	return g
}

// Its dependency closure is the standard library and tmuxtogo/pkg/... only.
func TestDependsOnlyOnTheStandardLibraryAndTmuxToGoPkg(t *testing.T) {
	out, err := exec.Command(goTool(t), "list", "-deps", "-f", "{{if not .Standard}}{{.ImportPath}}{{end}}", ".").CombinedOutput()
	if err != nil {
		t.Fatalf("go list: %v\n%s", err, out)
	}
	for _, p := range strings.Fields(string(out)) {
		if !strings.HasPrefix(p, "tmuxtogo/pkg/") {
			t.Errorf("pkg/launch depends on %s: only the standard library and tmuxtogo/pkg/... may be imported", p)
		}
	}
}

// It runs no programs, catches no signals and has no platform-specific files:
// every GOOS, ios included, gets the same code.
func TestHasNothingAnIPhoneCannotRun(t *testing.T) {
	out, err := exec.Command(goTool(t), "list", "-f", "{{join .Imports \"\\n\"}}", ".").CombinedOutput()
	if err != nil {
		t.Fatalf("go list: %v\n%s", err, out)
	}
	for _, p := range strings.Fields(string(out)) {
		switch p {
		case "os/exec", "os/signal", "syscall", "plugin", "unsafe":
			t.Errorf("pkg/launch imports %s", p)
		}
	}
	files, _ := filepath.Glob("*.go")
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, line := range strings.Split(string(b), "\n") {
			if strings.HasPrefix(line, "//go:build") || strings.HasPrefix(line, "// +build") {
				t.Errorf("%s has a build constraint (%s): the package must build the same everywhere", f, line)
			}
			if strings.HasPrefix(line, "package ") {
				break
			}
		}
	}
}

// It compiles for the iPhone without cgo. (A non-main package needs no
// linker, so `go build` checks it fully; `go vet` would demand cgo linking.)
func TestBuildsForIOS(t *testing.T) {
	if testing.Short() {
		t.Skip("cross-compiles")
	}
	cmd := exec.Command(goTool(t), "build", ".")
	cmd.Env = append(os.Environ(), "GOOS=ios", "GOARCH=arm64", "CGO_ENABLED=0")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("GOOS=ios GOARCH=arm64 CGO_ENABLED=0 go build ./pkg/launch: %v\n%s", err, out)
	}
}
