package launch

// Process-backed test doubles for the supervisor tests: a Transport whose
// commands run in this machine's sh, and attempts that are processes. They
// stand in for the command-line launcher's ssh transport (tmuxtogo-launch's
// ssh.go), which the library cannot import.

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"os/exec"
	"strings"
	"time"
)

// testTransport runs every command with sh on this machine. With local set,
// it is "this machine" (no forward); otherwise attempts get a private forward
// port, as over ssh, and tests set the supervisor's start hook to serve on it.
type testTransport struct {
	target string
	local  bool
}

func (r *testTransport) Run(ctx context.Context, remote string) (string, string, error) {
	cmd := exec.CommandContext(ctx, "/bin/sh", "-c", remote)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	return out.String(), errb.String(), err
}

func (r *testTransport) RunWithStdin(ctx context.Context, remote string, stdin io.Reader) (string, error) {
	cmd := exec.CommandContext(ctx, "/bin/sh", "-c", remote)
	cmd.Stdin = stdin
	var errb bytes.Buffer
	cmd.Stderr = &errb
	if err := cmd.Run(); err != nil {
		return errb.String(), fmt.Errorf("%v: %s", err, strings.TrimSpace(errb.String()))
	}
	return errb.String(), nil
}

func (r *testTransport) Start(ctx context.Context, spec AttemptSpec) (Attempt, error) {
	return testExecStart(func(ctx context.Context, _ int, _, remote string) *exec.Cmd {
		if remote == "" {
			remote = "exec sleep 2147483647"
		}
		cmd := exec.CommandContext(ctx, "/bin/sh", "-c", remote)
		cmd.WaitDelay = time.Second
		return cmd
	}, !r.local)(ctx, spec)
}

func (r *testTransport) Local() bool {
	return r.local
}

func (r *testTransport) Where() string {
	if r.local {
		return "this machine"
	}
	return "the target"
}

func (r *testTransport) Target() string                     { return r.target }
func (*testTransport) Connect(context.Context, Grant) error { return nil }
func (r *testTransport) Shutdown(ctx context.Context)       {}

// testTunnel builds the process for one attempt; port is its private forward
// port (0 for none).
type testTunnel func(ctx context.Context, port int, forwardTo, remote string) *exec.Cmd

// testExecAttempt is an Attempt that is one process.
type testExecAttempt struct {
	cmd   *exec.Cmd
	inner int
}

// testExecStart starts attempts made by build; with forward, each gets a
// private local port that Dial connects to.
func testExecStart(build testTunnel, forward bool) func(context.Context, AttemptSpec) (Attempt, error) {
	return func(ctx context.Context, spec AttemptSpec) (Attempt, error) {
		a := &testExecAttempt{}
		if forward {
			p, err := freeLocalPort()
			if err != nil {
				return nil, err
			}
			a.inner = p
		}
		a.cmd = build(ctx, a.inner, spec.ForwardTo, spec.Remote)
		if spec.Stdin != nil {
			a.cmd.Stdin = spec.Stdin
		}
		a.cmd.Stdout, a.cmd.Stderr = spec.Stdout, spec.Stderr
		if err := a.cmd.Start(); err != nil {
			return nil, fmt.Errorf("starting ssh: %v", err)
		}
		return a, nil
	}
}

func (a *testExecAttempt) Dial(ctx context.Context) (net.Conn, error) {
	if a.inner == 0 {
		return nil, ErrNoForward
	}
	var d net.Dialer
	return d.DialContext(ctx, "tcp", fmt.Sprintf("127.0.0.1:%d", a.inner))
}

func (a *testExecAttempt) Wait() error { return a.cmd.Wait() }
func (a *testExecAttempt) Kill()       { _ = a.cmd.Process.Kill() }
