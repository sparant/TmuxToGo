package launch

// The seam between the launcher's logic and how it reaches a target.
//
// Everything the launcher does to a target is one of three things: run a
// shell command there, run one with input, or start an attempt — the
// supervised remote command together with a way to open connections to
// tmuxtogo's port. The command-line launcher does all three with the system
// ssh (tmuxtogo-launch/ssh.go); another front-end can bring its own SSH client.

import (
	"context"
	"errors"
	"io"
	"net"
)

// Transport reaches one target.
type Transport interface {
	// Connect makes the connection commands run on, when none is up. It takes
	// a Grant: only the ladder and the setup before it connect (grant.go). A
	// transport that keeps no connection of its own does nothing.
	Connect(ctx context.Context, g Grant) error
	// Run runs a shell command on the target and returns its output, on the
	// connection that is up: it never makes one. With none it fails with
	// ErrNoConnection and tells AttemptSpec.Lost.
	Run(ctx context.Context, remote string) (stdout, stderr string, err error)
	// RunWithStdin runs one with stdin attached, returning its stderr.
	RunWithStdin(ctx context.Context, remote string, stdin io.Reader) (stderr string, err error)
	// Start begins one attempt (see Attempt). It needs spec.Grant.
	Start(ctx context.Context, spec AttemptSpec) (Attempt, error)
	// Local reports that tmuxtogo runs on this machine: the browser reaches it
	// directly, and attempts have nothing to dial.
	Local() bool
	// Where names the machine tmuxtogo runs on, for messages.
	Where() string
	// Target is the name the user gave the target.
	Target() string
	// Shutdown releases what the transport keeps between commands.
	Shutdown(ctx context.Context)
}

// AttemptSpec is what one attempt runs and where its forward leads.
type AttemptSpec struct {
	// Grant permits the attempt to connect and forward; the ladder's rung code
	// (or the adopt discovery before it) makes it. Start refuses the zero value.
	Grant Grant
	// Lost, when set, is told that a command found no connection up
	// (ErrNoConnection): the supervisor makes it a ladder event. The transport
	// keeps the latest one. It must not block.
	Lost func(detail string)
	// Remote is the command to run on the target; "" means only the forward
	// (an adopted tmuxtogo, which must outlive the connection).
	Remote string
	// ForwardTo is the far end of the forward: "127.0.0.1:<port>", or the
	// path of tmuxtogo's Unix socket on the target.
	ForwardTo string
	// Stdin is the remote command's stdin, nil for none. It stays open for as
	// long as the supervisor runs — its closing is how the remote side learns
	// the launcher is gone.
	Stdin io.Reader
	// Stdout and Stderr receive the transport's and the remote command's output.
	Stdout, Stderr io.Writer
}

// Attempt is one connection's worth of tmuxtogo: the remote command (if any)
// and the forward to its port. It ends when the connection or the command does.
type Attempt interface {
	// Dial opens a connection to AttemptSpec.ForwardTo.
	Dial(ctx context.Context) (net.Conn, error)
	// Wait blocks until the attempt has ended, and says why.
	Wait() error
	// Kill ends it. Safe from any goroutine, any number of times.
	Kill()
}

// forwardCollider is implemented by attempts whose forward binds a local port
// of the transport's own choosing. ForwardCollision reports whether stderr
// (its tail) says that port was taken — the supervisor then just starts over.
type forwardCollider interface {
	ForwardCollision(stderrTail string) bool
}

// ErrNoForward is what Dial returns when tmuxtogo is on this machine.
var ErrNoForward = errors.New("tmuxtogo runs on this machine; there is no forward to dial")

// Prewarmer is a Transport that can dial a spare connection ahead of need. On a
// foreground event (LadderHost.Events) whose check of the current connection
// has not answered within a second, the supervisor asks for one while the check
// runs on, so a check that fails costs no dial of its own: the next attempt
// takes the spare. A connection that answers the check gets no spare. A spare not needed is closed by the transport. The Grant it
// dials under is in the context (GrantFrom); without one nothing is dialled.
type Prewarmer interface {
	Prewarm(ctx context.Context)
}

// PathAware is a Transport that adapts to what the network path costs. A
// front-end that knows (the iPhone app reads NWPath.isExpensive and
// isConstrained) calls SetExpensivePath on every path change; the SSH
// transport (sshx) then spaces its keepalives out (45 s instead of 15 s), as
// each one wakes the cellular radio. A transport that does not know the path
// simply does not implement it.
type PathAware interface {
	SetExpensivePath(expensive bool)
}
