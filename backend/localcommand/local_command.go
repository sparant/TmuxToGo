package localcommand

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/creack/pty"
)

const (
	DefaultCloseSignal  = syscall.SIGINT
	DefaultCloseTimeout = 10 * time.Second
)

type LocalCommand struct {
	command string
	argv    []string

	closeSignal  syscall.Signal
	closeTimeout time.Duration

	cmd       *exec.Cmd
	pty       *os.File
	ptyClosed chan struct{}

	size *pty.Winsize // the pty's starting size (WithSize); nil = 0x0
}

func New(command string, argv []string, headers map[string][]string, options ...Option) (*LocalCommand, error) {
	cmd := exec.Command(command, argv...)

	cmd.Env = append(os.Environ(), "TERM=xterm-256color")

	// Combine headers into key=value pairs to set as env vars
	// Prefix the headers with "http_" so we don't overwrite any other env vars
	// which potentially has the same name and to bring these closer to what
	// a (F)CGI server would proxy to a backend service
	// Replace hyphen with underscore and make them all upper case
	for key, values := range headers {
		h := "HTTP_" + strings.Replace(strings.ToUpper(key), "-", "_", -1) + "=" + strings.Join(values, ",")
		// log.Printf("Adding header: %s", h)
		cmd.Env = append(cmd.Env, h)
	}

	lcmd := &LocalCommand{
		command: command,
		argv:    argv,

		closeSignal:  DefaultCloseSignal,
		closeTimeout: DefaultCloseTimeout,

		cmd:       cmd,
		ptyClosed: make(chan struct{}),
	}

	// Options first: WithSize decides the size the pty starts at.
	for _, option := range options {
		option(lcmd)
	}

	f, err := pty.StartWithSize(cmd, lcmd.size)
	if err != nil {
		// todo close cmd?
		return nil, fmt.Errorf("failed to start command `%s`: %w", command, err)
	}
	lcmd.pty = f

	// When the process is closed by the user,
	// close pty so that Read() on the pty breaks with an EOF.
	go func() {
		defer func() {
			lcmd.pty.Close()
			close(lcmd.ptyClosed)
		}()

		lcmd.cmd.Wait()
	}()

	return lcmd, nil
}

func (lcmd *LocalCommand) Read(p []byte) (n int, err error) {
	return lcmd.pty.Read(p)
}

func (lcmd *LocalCommand) Write(p []byte) (n int, err error) {
	return lcmd.pty.Write(p)
}

func (lcmd *LocalCommand) Close() error {
	if lcmd.cmd != nil && lcmd.cmd.Process != nil {
		lcmd.cmd.Process.Signal(lcmd.closeSignal)
	}
	for {
		select {
		case <-lcmd.ptyClosed:
			return nil
		case <-lcmd.closeTimeoutC():
			lcmd.cmd.Process.Signal(syscall.SIGKILL)
		}
	}
}

// TtyName returns the slave-side device path of this command's pty (the tty
// the tmux client attached through), or "" when it can't be determined. The
// server hands it to the per-connection tmux controller so every client-scoped
// tmux command targets exactly this pane's client.
func (lcmd *LocalCommand) TtyName() string {
	return ptsName(lcmd.pty)
}

// Pid returns the spawned process's pid. attach-web.sh `exec`s into the tmux
// client, so this IS the pid the client reports to the tmux server
// (#{client_pid}) — the unambiguous key for identifying our client row even
// when tty strings collide across pid namespaces.
func (lcmd *LocalCommand) Pid() int {
	if lcmd.cmd != nil && lcmd.cmd.Process != nil {
		return lcmd.cmd.Process.Pid
	}
	return 0
}

func (lcmd *LocalCommand) WindowTitleVariables() map[string]interface{} {
	return map[string]interface{}{
		"command": lcmd.command,
		"argv":    lcmd.argv,
		"pid":     lcmd.cmd.Process.Pid,
	}
}

func (lcmd *LocalCommand) ResizeTerminal(width int, height int) error {
	window := pty.Winsize{
		Rows: uint16(height),
		Cols: uint16(width),
		X:    0,
		Y:    0,
	}
	err := pty.Setsize(lcmd.pty, &window)
	if err != nil {
		return err
	} else {
		return nil
	}
}

// ReassertSize tells the pty's foreground process its size again without
// changing it. Setting the size the pty already has raises no SIGWINCH, so this
// sends the one the kernel would have sent for a real change, to the foreground
// process group (the tmux client, whatever wrapper script started it).
func (lcmd *LocalCommand) ReassertSize() error {
	pgrp, err := foregroundPgrp(lcmd.pty)
	if err != nil {
		return err
	}
	return syscall.Kill(-pgrp, syscall.SIGWINCH)
}

// foregroundPgrp is tcgetpgrp(3) on the pty master.
func foregroundPgrp(master *os.File) (int, error) {
	var pgrp int32
	_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, master.Fd(), syscall.TIOCGPGRP, uintptr(unsafe.Pointer(&pgrp)))
	if errno != 0 {
		return 0, fmt.Errorf("TIOCGPGRP: %w", errno)
	}
	if pgrp <= 0 {
		return 0, fmt.Errorf("pty has no foreground process group")
	}
	return int(pgrp), nil
}

func (lcmd *LocalCommand) closeTimeoutC() <-chan time.Time {
	if lcmd.closeTimeout >= 0 {
		return time.After(lcmd.closeTimeout)
	}

	return make(chan time.Time)
}
