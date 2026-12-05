package launch

// The capability to make or repair long-lived connectivity (item 286; user
// 2026-12-04: "Can we create a deterministic check that prevents reconnection
// attempts outside the connection ladder? Maybe architecturally forbidding new
// network connection attempts?").
//
// Listening, dialling the SSH connection, starting an attempt's forward,
// listening again and dialling a spare all take a Grant. A valid Grant can
// only be made in this package (newGrant): outside it the compiler leaves
// nothing but the zero value, which every primitive refuses. Inside it,
// connectivity_lint_test.go lists the functions that may make one: the
// ladder's rung code, the setup before the ladder starts, and the services
// configuration. Everything else gets the ladder's current listeners and the
// current SSH connection, to open per-request channels and sessions on; with
// no connection up it fails with ErrNoConnection and the ladder is told
// (AttemptSpec.Lost).
//
// A one-shot command outside any session (the integrations subcommand, a tmux
// install) gets no Grant, only ConnectOnce's transport: its commands may dial,
// but it cannot start an attempt or listen.

import (
	"context"
	"errors"
	"io"
	"net"
	"testing"
)

// Grant is permission to make or repair long-lived connectivity. The zero
// value permits nothing.
type Grant struct{ why string }

// newGrant makes a Grant for the reason why. Its callers are the allow-list of
// connectivity_lint_test.go.
func newGrant(why string) Grant { return Grant{why: why} }

// Valid says whether g was made by the launcher (the zero value was not).
func (g Grant) Valid() bool { return g.why != "" }

// Why is the reason g was made, for traces.
func (g Grant) Why() string { return g.why }

// ErrNoGrant is a primitive's refusal of the zero Grant.
var ErrNoGrant = errors.New("connectivity is made only by the connection ladder (no grant)")

// listen is the one way a session's listener is made.
func (g Grant) listen(network, addr string) (net.Listener, error) {
	if !g.Valid() {
		return nil, ErrNoGrant
	}
	return net.Listen(network, addr)
}

type grantKey struct{}

// WithGrant carries g to a primitive whose signature has no place for it
// (Prewarmer.Prewarm, which front-ends forward as it is).
func WithGrant(ctx context.Context, g Grant) context.Context {
	return context.WithValue(ctx, grantKey{}, g)
}

// GrantFrom is the Grant ctx carries; the zero Grant when none.
func GrantFrom(ctx context.Context) Grant {
	g, _ := ctx.Value(grantKey{}).(Grant)
	return g
}

// ErrNoConnection is a Transport's Run or RunWithStdin finding no connection
// up. It does not dial one: the ladder is told (AttemptSpec.Lost) and makes the
// next. It is returned only before the command was started (its stdin is
// untouched).
var ErrNoConnection = errors.New("no connection to the target is up; the connection ladder makes the next one")

// ConnectOnce is t for commands outside a supervised session, which have no
// ladder to make their connection: each command connects first when none is up
// (once more if the connection turns out to have died). why says what for. It
// grants nothing else. Its callers are listed in connectivity_lint_test.go;
// a command during a session uses the session's transport as it is.
func ConnectOnce(t Transport, why string) Transport {
	return connectOnce{Transport: t, g: newGrant("one-shot: " + why)}
}

type connectOnce struct {
	Transport
	g Grant
}

func (c connectOnce) Run(ctx context.Context, remote string) (out, errOut string, err error) {
	for try := 0; ; try++ {
		if err := c.Transport.Connect(ctx, c.g); err != nil {
			return "", "", err
		}
		out, errOut, err = c.Transport.Run(ctx, remote)
		if try > 0 || !errors.Is(err, ErrNoConnection) {
			return out, errOut, err
		}
	}
}

func (c connectOnce) RunWithStdin(ctx context.Context, remote string, stdin io.Reader) (errOut string, err error) {
	for try := 0; ; try++ {
		if err := c.Transport.Connect(ctx, c.g); err != nil {
			return "", err
		}
		errOut, err = c.Transport.RunWithStdin(ctx, remote, stdin)
		if try > 0 || !errors.Is(err, ErrNoConnection) {
			return errOut, err
		}
	}
}

// TestingGrant is a Grant for tests of a Transport. The connectivity lint
// refuses it in non-test code.
func TestingGrant(tb testing.TB) Grant {
	tb.Helper()
	return newGrant("test " + tb.Name())
}
