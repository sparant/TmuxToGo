// Package sshtest is an in-process SSH server for tests: public-key auth,
// exec sessions run with /bin/sh -c (in a directory and environment the test
// chooses, like a login on a target), direct-tcpip and
// direct-streamlocal@openssh.com forwarding, and switches to drop every
// connection, refuse new ones, or stop answering keepalives.
package sshtest

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/binary"
	"io"
	"net"
	"os"
	"os/exec"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// Server is one running test server.
type Server struct {
	Addr    string     // 127.0.0.1:<port>
	HostKey ssh.Signer // the server's host key
	// Dir and Env are the exec'd commands' working directory and environment.
	Dir string
	Env []string

	ln     net.Listener
	config *ssh.ServerConfig

	mu         sync.Mutex
	conns      map[*ssh.ServerConn]struct{}
	execs      []string
	auths      []string
	closed     bool
	refuse     bool
	silent     bool
	keepalives int
	wg         sync.WaitGroup
	accepts    atomic.Int64
}

// NewKey returns a fresh ed25519 signer.
func NewKey(t testing.TB) ssh.Signer {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	s, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// Start runs a server that accepts the client key authorized, until the test
// ends.
func Start(t testing.TB, authorized ssh.PublicKey) *Server {
	t.Helper()
	s := &Server{HostKey: NewKey(t), conns: map[*ssh.ServerConn]struct{}{}, Dir: t.TempDir()}
	s.config = &ssh.ServerConfig{
		PublicKeyCallback: func(_ ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if string(key.Marshal()) == string(authorized.Marshal()) {
				return nil, nil
			}
			return nil, os.ErrPermission
		},
	}
	s.config.AuthLogCallback = func(_ ssh.ConnMetadata, method string, err error) {
		a := method
		if err != nil {
			a += " refused"
		}
		s.mu.Lock()
		s.auths = append(s.auths, a)
		s.mu.Unlock()
	}
	s.config.AddHostKey(s.HostKey)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s.ln, s.Addr = ln, ln.Addr().String()
	s.wg.Add(1)
	go s.serve()
	t.Cleanup(s.Close)
	return s
}

// Port is the server's port.
func (s *Server) Port() int { return s.ln.Addr().(*net.TCPAddr).Port }

// Accepts counts the connections accepted (and handshaken or not).
func (s *Server) Accepts() int { return int(s.accepts.Load()) }

// Execs lists the commands exec'd so far.
func (s *Server) Execs() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.execs...)
}

// Auths lists every authentication request the server answered, in order:
// "none refused", "publickey refused" (a key query, or a key it does not take),
// "publickey" (accepted). One request is one round trip.
func (s *Server) Auths() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.auths...)
}

// Keepalives counts the keepalive@openssh.com requests received so far.
func (s *Server) Keepalives() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.keepalives
}

// Drop closes every open connection, as a server going away would.
func (s *Server) Drop() {
	s.mu.Lock()
	conns := s.conns
	s.conns = map[*ssh.ServerConn]struct{}{}
	s.mu.Unlock()
	for c := range conns {
		_ = c.Close()
	}
}

// SetRefuse makes the server close new connections at once (true) or accept
// them again (false).
func (s *Server) SetRefuse(v bool) { s.mu.Lock(); s.refuse = v; s.mu.Unlock() }

// SetSilent stops (true) or resumes answering global requests (keepalives),
// as a server behind a dead link would.
func (s *Server) SetSilent(v bool) { s.mu.Lock(); s.silent = v; s.mu.Unlock() }

// Close stops the server and waits for its goroutines.
func (s *Server) Close() {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	s.mu.Unlock()
	_ = s.ln.Close()
	s.Drop()
	s.wg.Wait()
}

func (s *Server) serve() {
	defer s.wg.Done()
	for {
		nc, err := s.ln.Accept()
		if err != nil {
			return
		}
		s.accepts.Add(1)
		s.mu.Lock()
		refuse := s.refuse
		s.mu.Unlock()
		if refuse {
			_ = nc.Close()
			continue
		}
		s.wg.Add(1)
		go s.handle(nc)
	}
}

func (s *Server) handle(nc net.Conn) {
	defer s.wg.Done()
	_ = nc.SetDeadline(time.Now().Add(10 * time.Second))
	sc, chans, reqs, err := ssh.NewServerConn(nc, s.config)
	if err != nil {
		_ = nc.Close()
		return
	}
	_ = nc.SetDeadline(time.Time{})
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		_ = sc.Close()
		return
	}
	s.conns[sc] = struct{}{}
	s.mu.Unlock()
	connDone := make(chan struct{})
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		for r := range reqs {
			s.mu.Lock()
			silent := s.silent
			if r.Type == "keepalive@openssh.com" {
				s.keepalives++
			}
			s.mu.Unlock()
			if silent {
				continue // never answered
			}
			if r.WantReply {
				_ = r.Reply(r.Type == "keepalive@openssh.com", nil)
			}
		}
	}()
	for nch := range chans {
		switch nch.ChannelType() {
		case "session":
			ch, creqs, err := nch.Accept()
			if err != nil {
				continue
			}
			s.wg.Add(1)
			go s.session(ch, creqs, connDone)
		case "direct-tcpip":
			var m struct {
				Host     string
				Port     uint32
				OrigHost string
				OrigPort uint32
			}
			if err := ssh.Unmarshal(nch.ExtraData(), &m); err != nil {
				_ = nch.Reject(ssh.ConnectionFailed, "bad request")
				continue
			}
			s.forward(nch, "tcp", net.JoinHostPort(m.Host, itoa(m.Port)))
		case "direct-streamlocal@openssh.com":
			var m struct {
				Path      string
				Reserved0 string
				Reserved1 uint32
			}
			if err := ssh.Unmarshal(nch.ExtraData(), &m); err != nil {
				_ = nch.Reject(ssh.ConnectionFailed, "bad request")
				continue
			}
			s.forward(nch, "unix", m.Path)
		default:
			_ = nch.Reject(ssh.UnknownChannelType, "unsupported")
		}
	}
	close(connDone)
	s.mu.Lock()
	delete(s.conns, sc)
	s.mu.Unlock()
	_ = sc.Close()
}

func itoa(n uint32) string {
	var b [10]byte
	i := len(b)
	for {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
		if n == 0 {
			return string(b[i:])
		}
	}
}

// forward connects a direct-* channel to network/addr, half-closes included.
func (s *Server) forward(nch ssh.NewChannel, network, addr string) {
	c, err := net.DialTimeout(network, addr, 3*time.Second)
	if err != nil {
		_ = nch.Reject(ssh.ConnectionFailed, err.Error())
		return
	}
	ch, reqs, err := nch.Accept()
	if err != nil {
		_ = c.Close()
		return
	}
	go ssh.DiscardRequests(reqs)
	s.wg.Add(2)
	var once sync.Once
	closeBoth := func() { once.Do(func() { _ = c.Close(); _ = ch.Close() }) }
	var halves sync.WaitGroup
	halves.Add(2)
	go func() {
		defer s.wg.Done()
		defer halves.Done()
		if _, err := io.Copy(c, ch); err != nil {
			closeBoth()
			return
		}
		if hc, ok := c.(interface{ CloseWrite() error }); ok {
			_ = hc.CloseWrite()
		}
	}()
	go func() {
		defer s.wg.Done()
		defer halves.Done()
		if _, err := io.Copy(ch, c); err != nil {
			closeBoth()
			return
		}
		_ = ch.CloseWrite()
	}()
	go func() { halves.Wait(); closeBoth() }()
}

// session serves one session channel: exec runs the command with sh -c, in
// its own process group, which is killed a moment after the connection ends
// (the commands should have gone by then on their own; this keeps tests tidy).
func (s *Server) session(ch ssh.Channel, reqs <-chan *ssh.Request, connDone <-chan struct{}) {
	defer s.wg.Done()
	defer ch.Close()
	var cmd *exec.Cmd
	exited := make(chan struct{})
	for r := range reqs {
		switch r.Type {
		case "exec":
			if cmd != nil {
				_ = r.Reply(false, nil)
				continue
			}
			var m struct{ Command string }
			if err := ssh.Unmarshal(r.Payload, &m); err != nil {
				_ = r.Reply(false, nil)
				continue
			}
			s.mu.Lock()
			s.execs = append(s.execs, m.Command)
			s.mu.Unlock()
			cmd = exec.Command("/bin/sh", "-c", m.Command)
			cmd.Dir, cmd.Env = s.Dir, s.Env
			cmd.Stdin, cmd.Stdout, cmd.Stderr = ch, ch, ch.Stderr()
			cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
			cmd.WaitDelay = 2 * time.Second
			if err := cmd.Start(); err != nil {
				_ = r.Reply(false, nil)
				return
			}
			_ = r.Reply(true, nil)
			s.wg.Add(1)
			go func(cmd *exec.Cmd) {
				defer s.wg.Done()
				done := make(chan struct{})
				go func() {
					select {
					case <-connDone:
						select {
						case <-done:
						case <-time.After(time.Second):
						}
						_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
					case <-done:
					}
				}()
				err := cmd.Wait()
				close(done)
				code := 0
				if ee, ok := err.(*exec.ExitError); ok {
					code = ee.ExitCode()
					if code < 0 {
						code = 255
					}
				} else if err != nil {
					code = 255
				}
				var status [4]byte
				binary.BigEndian.PutUint32(status[:], uint32(code))
				_, _ = ch.SendRequest("exit-status", false, status[:])
				_ = ch.Close()
				close(exited)
			}(cmd)
		case "signal":
			if cmd != nil && cmd.Process != nil {
				_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
			}
			if r.WantReply {
				_ = r.Reply(true, nil)
			}
		default:
			if r.WantReply {
				_ = r.Reply(false, nil)
			}
		}
	}
	// The client closed the channel (or the connection went).
	if cmd != nil {
		select {
		case <-exited:
		case <-time.After(3 * time.Second):
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
			<-exited
		}
	}
}
