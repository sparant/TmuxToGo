package launch

// For the external tests (package launch_test), which may import sshx.

import (
	"context"
	"io"
	"time"
)

// SuperviseAdopted supervises a bare forward over tr to the tmuxtogo on the
// target's 127.0.0.1:remote, as adopt mode does, until ctx ends. host hears
// the ladder; services returns the supervisor's own command on the target (as
// the services list reads its option).
func SuperviseAdopted(ctx context.Context, tr Transport, local, remote int, url string, out io.Writer, host *LadderHost) (run func() error, command func(context.Context, string) (string, error)) {
	s := &supervisor{ssh: tr, local: local, remote: remote, url: url, out: out, noBrowser: true, host: host,
		healthEvery: time.Hour, trafficEvery: -1}
	return func() error { return s.run(ctx) }, func(c context.Context, cmd string) (string, error) {
		o, _, err := s.ssh.Run(c, cmd)
		return o, err
	}
}
