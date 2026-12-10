package launch

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"
)

// installFake answers the install steps from a script.
type installFake struct {
	Transport
	detect     string
	installOut string // output of the install command
	installErr error
	needPW     bool   // sudo -n fails with "a password is required"
	goodPW     string // password sudo -S accepts
	tmuxAfter  bool
	runs       []string
	gotStdin   string
}

func (*installFake) Connect(context.Context, Grant) error { return nil }

func (f *installFake) Where() string { return "fake" }
func (f *installFake) Run(ctx context.Context, remote string) (string, string, error) {
	f.runs = append(f.runs, remote)
	switch {
	case remote == installDetectScript:
		return f.detect, "", nil
	case remote == installTmuxVerify:
		if f.tmuxAfter {
			return "tmux 3.4\n", "", nil
		}
		return "", "", nil
	case strings.HasPrefix(remote, "sudo -n ") && f.needPW:
		return "sudo: a password is required\n", "", errors.New("exit 1")
	}
	f.tmuxAfter = f.installErr == nil
	return f.installOut, "", f.installErr
}
func (f *installFake) RunWithStdin(ctx context.Context, remote string, in io.Reader) (string, error) {
	f.runs = append(f.runs, remote)
	b, _ := io.ReadAll(in)
	f.gotStdin = string(b)
	if strings.TrimSpace(f.gotStdin) != f.goodPW {
		return "Sorry, try again.\nsudo: 1 incorrect password attempt\n", errors.New("exit 1")
	}
	f.tmuxAfter = true
	return f.installOut, nil
}

const detDebian = "TTGL_OS=Linux\nTTGL_DISTRO=debian\nTTGL_UID=1000\nTTGL_SUDO=/usr/bin/sudo\nTTGL_BREW=\n"

func TestInstallTmuxBranches(t *testing.T) {
	ctx := context.Background()
	t.Run("brew needs no sudo", func(t *testing.T) {
		f := &installFake{detect: "TTGL_OS=Darwin\nTTGL_UID=501\nTTGL_BREW=/opt/homebrew/bin/brew\n", installOut: "==> done\n"}
		r := InstallTmux(ctx, f, "")
		if r.Status != InstallDone || !r.TmuxOK || strings.Contains(r.Command, "sudo") || r.Command != "/opt/homebrew/bin/brew install tmux" {
			t.Fatalf("%+v", r)
		}
	})
	t.Run("darwin without brew", func(t *testing.T) {
		r := InstallTmux(ctx, &installFake{detect: "TTGL_OS=Darwin\nTTGL_UID=501\n"}, "")
		if r.Status != InstallCannot || !strings.Contains(r.Reason, "Homebrew") {
			t.Fatalf("%+v", r)
		}
	})
	t.Run("sudo -n works without a password", func(t *testing.T) {
		f := &installFake{detect: detDebian, installOut: "Setting up tmux\n"}
		r := InstallTmux(ctx, f, "")
		if r.Status != InstallDone || !strings.HasPrefix(f.runs[1], "sudo -n ") || !strings.Contains(f.runs[1], "DEBIAN_FRONTEND=noninteractive apt-get install -y tmux") {
			t.Fatalf("%+v %v", r, f.runs)
		}
	})
	t.Run("needs a password", func(t *testing.T) {
		f := &installFake{detect: detDebian, needPW: true}
		r := InstallTmux(ctx, f, "")
		if r.Status != InstallNeedsPassword || r.WrongPassword {
			t.Fatalf("%+v", r)
		}
	})
	t.Run("password goes on stdin only", func(t *testing.T) {
		f := &installFake{detect: detDebian, needPW: true, goodPW: "s3cret", installOut: "ok\n"}
		r := InstallTmux(ctx, f, "s3cret")
		if r.Status != InstallDone || f.gotStdin != "s3cret\n" {
			t.Fatalf("%+v stdin=%q", r, f.gotStdin)
		}
		for _, run := range f.runs {
			if strings.Contains(run, "s3cret") {
				t.Fatalf("password in command: %s", run)
			}
		}
		if !strings.Contains(f.runs[1], "sudo -S -p ''") {
			t.Fatalf("%v", f.runs)
		}
	})
	t.Run("wrong password", func(t *testing.T) {
		f := &installFake{detect: detDebian, goodPW: "right"}
		r := InstallTmux(ctx, f, "wrong")
		if r.Status != InstallNeedsPassword || !r.WrongPassword {
			t.Fatalf("%+v", r)
		}
	})
	t.Run("root uses no sudo", func(t *testing.T) {
		f := &installFake{detect: "TTGL_OS=Linux\nTTGL_DISTRO=alpine\nTTGL_UID=0\n", installOut: "OK\n"}
		r := InstallTmux(ctx, f, "")
		if r.Status != InstallDone || strings.Contains(f.runs[1], "sudo") || !strings.Contains(f.runs[1], "apk add tmux") {
			t.Fatalf("%+v %v", r, f.runs)
		}
	})
	t.Run("no sudo", func(t *testing.T) {
		r := InstallTmux(ctx, &installFake{detect: "TTGL_OS=Linux\nTTGL_DISTRO=fedora\nTTGL_UID=1000\nTTGL_SUDO=\n"}, "")
		if r.Status != InstallCannot || !strings.Contains(r.Reason, "sudo") || !strings.Contains(r.Reason, "dnf install") {
			t.Fatalf("%+v", r)
		}
	})
	t.Run("unknown os and distro", func(t *testing.T) {
		for _, d := range []string{"TTGL_OS=Plan9\n", "TTGL_OS=Linux\nTTGL_DISTRO=\n", "TTGL_OS=Linux\nTTGL_DISTRO=nixos\nTTGL_UID=1\nTTGL_SUDO=/x\n"} {
			if r := InstallTmux(ctx, &installFake{detect: d}, ""); r.Status != InstallCannot || r.Reason == "" {
				t.Fatalf("%q: %+v", d, r)
			}
		}
	})
	t.Run("install fails and keeps a 20 line tail", func(t *testing.T) {
		var b strings.Builder
		for i := 0; i < 50; i++ {
			b.WriteString("line " + string(rune('A'+i%26)) + "\n")
		}
		b.WriteString("E: unable to locate package tmux\n")
		f := &installFake{detect: detDebian, installOut: b.String(), installErr: errors.New("exit 100")}
		r := InstallTmux(ctx, f, "")
		if r.Status != InstallFailed || r.TmuxOK || strings.Count(r.Output, "\n") != 19 || !strings.HasSuffix(r.Output, "unable to locate package tmux") {
			t.Fatalf("%+v", r)
		}
	})
}

type fakeChooser struct {
	yes bool
	err error
}

func (c fakeChooser) Choose(string, []string, string) (int, error) { return 0, nil }
func (c fakeChooser) Confirm(string, string) (bool, error)         { return c.yes, c.err }

func TestOfferInstallTmux(t *testing.T) {
	ctx := context.Background()
	pwAsked := 0
	ask := func(pw string) func() (string, error) {
		return func() (string, error) { pwAsked++; return pw, nil }
	}
	t.Run("no answer or no tty means no install", func(t *testing.T) {
		f := &installFake{detect: detDebian}
		for _, c := range []fakeChooser{{yes: false}, {err: errors.New("no tty")}} {
			if OfferInstallTmux(ctx, f, c, io.Discard, ask("x")) || len(f.runs) != 0 {
				t.Fatal("ran without a yes")
			}
		}
	})
	t.Run("yes, no password needed", func(t *testing.T) {
		var out bytes.Buffer
		f := &installFake{detect: detDebian, installOut: "ok\n"}
		if !OfferInstallTmux(ctx, f, fakeChooser{yes: true}, &out, ask("x")) || pwAsked != 0 {
			t.Fatalf("%s", out.String())
		}
	})
	t.Run("yes, password asked, wrong then right", func(t *testing.T) {
		pwAsked = 0
		answers := []string{"bad", "good"}
		var out bytes.Buffer
		f := &installFake{detect: detDebian, needPW: true, goodPW: "good", installOut: "ok\n"}
		ok := OfferInstallTmux(ctx, f, fakeChooser{yes: true}, &out, func() (string, error) {
			a := answers[pwAsked]
			pwAsked++
			return a, nil
		})
		if !ok || pwAsked != 2 || strings.Contains(out.String(), "good") || !strings.Contains(out.String(), "did not accept") {
			t.Fatalf("ok=%v asked=%d\n%s", ok, pwAsked, out.String())
		}
	})
	t.Run("empty password gives up", func(t *testing.T) {
		f := &installFake{detect: detDebian, needPW: true}
		if OfferInstallTmux(ctx, f, fakeChooser{yes: true}, io.Discard, ask("")) {
			t.Fatal("installed")
		}
	})
	t.Run("cannot install explains", func(t *testing.T) {
		var out bytes.Buffer
		f := &installFake{detect: "TTGL_OS=Plan9\n"}
		if OfferInstallTmux(ctx, f, fakeChooser{yes: true}, &out, ask("x")) || !strings.Contains(out.String(), "could not install") {
			t.Fatal(out.String())
		}
	})
}

func TestNoTmuxErrorIsTyped(t *testing.T) {
	_, err := runProbe(context.Background(), newFakeTarget(t, "TTGL_OS=Linux\nTTGL_ARCH=x86_64\nTTGL_HOME=/h\nTTGL_DISTRO=debian\n"), "", "", nil)
	var e *NoTmuxError
	if !errors.As(err, &e) || !strings.Contains(err.Error(), "no tmux found") {
		t.Fatalf("%v", err)
	}
}
