package launch

// The seam between the launcher's logic and how it reaches a target.
//
// Everything the launcher does to a target is one of three things: run a
// shell command there, run one with input, or start an attempt — the
// supervised remote command together with a way to open connections to
// webtmux's port. The command-line launcher does all three with the system
// ssh (webtmux-launch/ssh.go); another front-end can bring its own SSH client.

import (
	"context"
	"errors"
	"io"
	"net"
)

// Transport reaches one target.
type Transport interface {
	// Run runs a shell command on the target and returns its output.
	Run(ctx context.Context, remote string) (stdout, stderr string, err error)
	// RunWithStdin runs one with stdin attached, returning its stderr.
	RunWithStdin(ctx context.Context, remote string, stdin io.Reader) (stderr string, err error)
	// Start begins one attempt (see Attempt).
	Start(ctx context.Context, spec AttemptSpec) (Attempt, error)
	// Local reports that webtmux runs on this machine: the browser reaches it
	// directly, and attempts have nothing to dial.
	Local() bool
	// Where names the machine webtmux runs on, for messages.
	Where() string
	// Target is the name the user gave the target.
	Target() string
	// Shutdown releases what the transport keeps between commands.
	Shutdown(ctx context.Context)
}

// AttemptSpec is what one attempt runs and where its forward leads.
type AttemptSpec struct {
	// Remote is the command to run on the target; "" means only the forward
	// (an adopted webtmux, which must outlive the connection).
	Remote string
	// ForwardTo is the far end of the forward: "127.0.0.1:<port>", or the
	// path of webtmux's Unix socket on the target.
	ForwardTo string
	// Stdin is the remote command's stdin, nil for none. It stays open for as
	// long as the supervisor runs — its closing is how the remote side learns
	// the launcher is gone.
	Stdin io.Reader
	// Stdout and Stderr receive the transport's and the remote command's output.
	Stdout, Stderr io.Writer
}

// Attempt is one connection's worth of webtmux: the remote command (if any)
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

// ErrNoForward is what Dial returns when webtmux is on this machine.
var ErrNoForward = errors.New("webtmux runs on this machine; there is no forward to dial")

// ForegroundSource is a Transport whose front-end says when it came back to
// the foreground after being suspended (the iPhone app). The supervisor then
// checks the tunnel at once with a short deadline, restarts an attempt that is
// not up, and starts its backoff over (see defaultQuickCheck). Optional: a
// transport without it reconnects on network changes and the backoff alone.
type ForegroundSource interface {
	Foreground() <-chan struct{}
}

// Prewarmer is a Transport that can dial a spare connection ahead of need. On a
// foreground return the supervisor asks for one while it checks the current
// connection, so a check that fails costs no dial of its own: the next attempt
// takes the spare. A spare not needed is closed by the transport.
type Prewarmer interface {
	Prewarm(ctx context.Context)
}
