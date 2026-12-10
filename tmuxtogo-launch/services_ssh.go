package main

// The desktop launcher's side of services (item 106): one `ssh -W` per
// connection, riding the setup multiplexer when there is one, so a service's
// channel is a direct-tcpip channel on the existing SSH connection and nothing
// new listens on the remote. Additive: Start wraps the attempt it made.

import (
	"context"
	"fmt"
	"io"
	"net"
	"os/exec"
	"time"

	"tmuxtogo/pkg/launch"
)

// serviceAttempt adds launch.PortDialer to an execAttempt.
type serviceAttempt struct {
	launch.Attempt
	r *sshRunner
}

func (a serviceAttempt) DialRemote(ctx context.Context, hostport string) (net.Conn, error) {
	return a.r.dialRemote(ctx, hostport)
}

// ForwardCollision keeps the wrapped attempt's answer visible to the ladder.
func (a serviceAttempt) ForwardCollision(tail string) bool {
	fc, ok := a.Attempt.(interface{ ForwardCollision(string) bool })
	return ok && fc.ForwardCollision(tail)
}

// dialRemote runs `ssh -W hostport target` and returns its stdio as a conn.
func (r *sshRunner) dialRemote(ctx context.Context, hostport string) (net.Conn, error) {
	if r.local {
		return nil, launch.ErrNoForward
	}
	args := append(r.baseArgs(), "-o", "ExitOnForwardFailure=yes", "-W", hostport, r.target)
	r.logArgs(args)
	// The process outlives ctx (ctx only bounds the dial); closing the conn kills it.
	cmd := exec.Command("ssh", args...)
	tieToParent(cmd)
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("starting ssh: %v", err)
	}
	c := &stdioConn{cmd: cmd, in: in, out: out}
	return c, nil
}

// stdioConn is a net.Conn over a process's stdin and stdout.
type stdioConn struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out io.ReadCloser
}

func (c *stdioConn) Read(b []byte) (int, error)  { return c.out.Read(b) }
func (c *stdioConn) Write(b []byte) (int, error) { return c.in.Write(b) }
func (c *stdioConn) CloseWrite() error           { return c.in.Close() }
func (c *stdioConn) Close() error {
	_ = c.in.Close()
	if c.cmd.Process != nil {
		_ = c.cmd.Process.Kill()
	}
	go c.cmd.Wait()
	return nil
}
func (c *stdioConn) LocalAddr() net.Addr              { return stdioAddr{} }
func (c *stdioConn) RemoteAddr() net.Addr             { return stdioAddr{} }
func (c *stdioConn) SetDeadline(time.Time) error      { return nil }
func (c *stdioConn) SetReadDeadline(time.Time) error  { return nil }
func (c *stdioConn) SetWriteDeadline(time.Time) error { return nil }

type stdioAddr struct{}

func (stdioAddr) Network() string { return "ssh-w" }
func (stdioAddr) String() string  { return "ssh-w" }
