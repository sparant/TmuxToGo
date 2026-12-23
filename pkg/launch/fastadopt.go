package launch

// The fast start: adopt the tmuxtogo adopted last time on this target without
// waiting for the probe.
//
// A cold start used to run the probe (one exec, ~1.1 s on a phone over
// cellular, 2026-12-22) before the ladder started, only to find the same
// tmuxtogo as the time before. Now, when the target's config remembers the
// server it adopted (Adopted: pid, port, secret path, login, build, container),
// the ladder starts at once with the tunnel aimed at it, and the probe runs
// alongside, on the ladder's own connection, as the verification:
//
//   - Rung 3 still has to verify the remembered server: tmuxtogo answers
//     through the forward at its secret path (checkRemote, awaitAnswer). That
//     is the optimistic part, and the only thing the fast start skips is
//     waiting for discovery before it.
//   - Discovery (the probe and the same choice Run makes) confirms the record
//     when it picks the same process with the same port, path, login and
//     build. Anything else refutes it: the record is evidence-checked on
//     every start, and only evidence (a discovery that found another server,
//     or none) removes it, never a timer.
//   - A refutation is a failed rung 3: a Dropped(3) event starts a run, rung
//     3's check fails ("the remembered tmuxtogo …"), and its rebuild hands the
//     session to today's full discovery, which runs as a new ladder whose run
//     ids continue the old one's. A rung 3 rebuild that gets no answer from
//     the remembered server waits for discovery rather than for its deadline,
//     and hands over the same way. Discovery may then adopt another server,
//     or start and, where needed, install the launcher's own (launch).
//
// The fast start is used only when nothing would ask a question before the
// ladder starts (Deps.AfterProbe unset: the desktop's stoplight prompt),
// without --fresh, and when --remote-port names no other port.

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

// adoptedServer is the tmuxtogo last adopted on a target, as discovery found
// it (targetConfig.Adopted).
type adoptedServer struct {
	PID           int     `json:"pid"`
	Port          int     `json:"port"`
	Path          string  `json:"path,omitempty"`
	Credential    string  `json:"credential,omitempty"`
	NoAuth        bool    `json:"no_auth,omitempty"`
	Address       string  `json:"address,omitempty"`
	Session       string  `json:"session,omitempty"`
	Containerized bool    `json:"containerized,omitempty"`
	Container     string  `json:"container,omitempty"`
	Build         buildID `json:"build"`
}

func rememberAdopted(i *instance) *adoptedServer {
	return &adoptedServer{
		PID: i.PID, Port: i.Port, Path: i.Path, Credential: i.Credential, NoAuth: i.NoAuth,
		Address: i.Address, Session: i.Session, Containerized: i.Containerized, Container: i.Container,
		Build: i.Build,
	}
}

// instance is the record as adopt takes it.
func (a *adoptedServer) instance() *instance {
	return &instance{
		PID: a.PID, Port: a.Port, Path: a.Path, Credential: a.Credential, NoAuth: a.NoAuth,
		Address: a.Address, Session: a.Session, Containerized: a.Containerized, Container: a.Container,
		Build: a.Build,
	}
}

// differs says how discovery's choice differs from the record ("" the same).
func (a *adoptedServer) differs(i *instance) string {
	var d []string
	if i.PID != a.PID {
		d = append(d, fmt.Sprintf("pid %d, not %d", i.PID, a.PID))
	}
	if i.Port != a.Port {
		d = append(d, fmt.Sprintf("port %d, not %d", i.Port, a.Port))
	}
	if i.secretPath() != a.instance().secretPath() {
		d = append(d, "another secret path")
	}
	if i.Credential != a.Credential || i.NoAuth != a.NoAuth {
		d = append(d, "another login")
	}
	if i.Build.Version != a.Build.Version || i.Build.Commit != a.Build.Commit || !i.Build.Built.Equal(a.Build.Built) {
		d = append(d, fmt.Sprintf("build %s, not %s", buildName(i.Build), buildName(a.Build)))
	}
	if i.Container != a.Container {
		d = append(d, "another container")
	}
	return strings.Join(d, ", ")
}

func buildName(b buildID) string {
	switch {
	case b.Version != "" && b.Commit != "":
		return b.Version + " (" + b.Commit + ")"
	case b.Version != "":
		return b.Version
	case b.Commit != "":
		return b.Commit
	}
	return "unknown"
}

// fastAdoptFor returns the record to start from, nil when the fast start does
// not apply.
func fastAdoptFor(o *Options, d *Deps, cfg *targetConfig) *adoptedServer {
	a := cfg.Adopted
	switch {
	case a == nil, a.Port == 0, o.fresh, d.AfterProbe != nil, cfg.local:
		return nil
	case o.remotePort > 0 && o.remotePort != a.Port:
		return nil
	}
	return a
}

// errRediscover is rung 3's rebuild handing a fast start over to full
// discovery (a rediscoverError carries why, and the probe when there is one).
var errRediscover = errors.New("the remembered tmuxtogo was not verified")

type rediscoverError struct {
	why string
	p   *probe // discovery's probe, nil when the probe itself failed
	// evidence: discovery found another server, or none (the record goes).
	evidence bool
	// runsAfter is the handing-over ladder's last run (set by the supervisor).
	runsAfter uint64
}

func (e *rediscoverError) Error() string { return errRediscover.Error() + ": " + e.why }
func (e *rediscoverError) Unwrap() error { return errRediscover }

// adoptVerify is discovery's verdict on the remembered server, as rung 3 reads
// it: pending until the probe answers, then confirmed or refuted.
type adoptVerify struct {
	mu       sync.Mutex
	decided  bool
	refutedE *rediscoverError
	done     chan struct{} // closed once decided
	sshUp    chan struct{} // a pulse: the ladder's connection may be up (rung 2)
	onRefute func()        // the supervisor's: a Dropped(3) event
}

func newAdoptVerify() *adoptVerify {
	return &adoptVerify{done: make(chan struct{}), sshUp: make(chan struct{}, 1)}
}

// connected says the ladder's SSH connection may be up (rung 2 tried its
// forward, whatever the answer: a refused forward is the remembered server
// gone, over a connection that is up): the probe tries it.
func (v *adoptVerify) connected() {
	if v == nil {
		return
	}
	select {
	case v.sshUp <- struct{}{}:
	default:
	}
}

func (v *adoptVerify) confirm() { v.decide(nil) }

func (v *adoptVerify) refute(e *rediscoverError) { v.decide(e) }

func (v *adoptVerify) decide(e *rediscoverError) {
	v.mu.Lock()
	if v.decided {
		v.mu.Unlock()
		return
	}
	v.decided, v.refutedE = true, e
	f := v.onRefute
	v.mu.Unlock()
	close(v.done)
	if e != nil && f != nil {
		f()
	}
}

// verdict is the refutation, nil while pending or once confirmed.
func (v *adoptVerify) verdict() *rediscoverError {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.refutedE
}

// refutation is the verdict's refutation, nil for no fast start, while
// pending, or once confirmed.
func (v *adoptVerify) refutation() *rediscoverError {
	if v == nil {
		return nil
	}
	return v.verdict()
}

// refuted is a channel that is ready once discovery refuted the record; it
// never is for no fast start, or once discovery confirmed it.
func (v *adoptVerify) refuted() <-chan struct{} {
	if v == nil {
		return nil
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.decided && v.refutedE == nil {
		return nil
	}
	return v.done
}

// watch sets what a later refutation does (a refutation already made is read
// by rung 3 itself).
func (v *adoptVerify) watch(f func()) {
	v.mu.Lock()
	v.onRefute = f
	v.mu.Unlock()
}

// fastAdopt adopts rec at once and verifies it alongside (see the file
// comment). It returns adopt's result, or a *rediscoverError when rung 3
// handed the session over to full discovery.
func fastAdopt(ctx context.Context, o *Options, ssh Transport, ui UI, env Env, state stateFunc, adv advisor, cfg *targetConfig, rec *adoptedServer, updates func() []string) error {
	out := ui.Out()
	fmt.Fprintf(out, "fast start: the tunnel goes straight to the tmuxtogo adopted last time (pid %d on port %d); discovery checks it alongside\n", rec.PID, rec.Port)
	v := newAdoptVerify()
	vctx, stopVerify := context.WithCancel(ctx)
	verified := make(chan struct{})
	go func() {
		defer close(verified)
		verifyAdopted(vctx, o, ssh, ui, env, adv, cfg, rec, v, updates)
	}()
	defer func() { <-verified }()
	defer stopVerify()
	return adopt(ctx, o, ssh, ui, env, state, adv, nil, cfg, rec.instance(), v)
}

// verifyAdopted is discovery as the fast start's verification: once the
// ladder's connection is up, the probe on it (it never dials: the ladder owns
// the connection) and the choice Run would make from it.
func verifyAdopted(ctx context.Context, o *Options, ssh Transport, ui UI, env Env, adv advisor, cfg *targetConfig, rec *adoptedServer, v *adoptVerify, updates func() []string) {
	out := ui.Out()
	var p *probe
	var err error
	var began time.Time
	for {
		select {
		case <-v.sshUp:
		case <-ctx.Done():
			return
		}
		began = time.Now()
		p, err = runProbe(ctx, ssh, o.arch, o.tmuxPath, adv)
		if !errors.Is(err, ErrNoConnection) {
			break
		}
		// The ladder's connection is not up yet: try again at the next pulse.
	}
	took := time.Since(began).Milliseconds()
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		// No evidence about the server (the probe failed, or the connection
		// went): the record stays, and full discovery probes again.
		fmt.Fprintf(out, "discovery: the probe failed after %dms; the remembered tmuxtogo is not verified\n", took)
		v.refute(&rediscoverError{why: "the probe failed: " + firstLine(err.Error())})
		return
	}
	for _, line := range updates() {
		fmt.Fprintln(out, line)
	}
	if o.verbose {
		fmt.Fprintf(out, "target: %s %s (%s), tmux %s, home %s\n", p.OS, p.Arch, p.Platform,
			strings.TrimPrefix(p.TmuxVer, "tmux "), p.Home)
	}
	chosen, why := discoverAdoptable(o, p, rec, cfg.Instance)
	if chosen == nil {
		fmt.Fprintf(out, "discovery (%dms): %s; the fast start hands over to full discovery\n", took, why)
		v.refute(&rediscoverError{why: why, p: p, evidence: true})
		return
	}
	if d := rec.differs(chosen); d != "" {
		why := "the tmuxtogo running is another: " + d
		fmt.Fprintf(out, "discovery (%dms): %s; the fast start hands over to full discovery\n", took, why)
		v.refute(&rediscoverError{why: why, p: p, evidence: true})
		return
	}
	fmt.Fprintf(out, "discovery (%dms): the remembered tmuxtogo is the one running (pid %d)\n", took, chosen.PID)
	v.confirm()
	o.platformHint = p.Platform
	chosen.ExeSHA = ""
	for _, in := range p.Instances {
		if in.PID == chosen.PID {
			chosen.ExeSHA, chosen.ExeMTime = in.ExeSHA, in.ExeMTime
		}
	}
	wait := goBuildCheck(ctx, out, func(took func(string, time.Duration)) []string {
		return compareRunningBuild(ctx, o, env, adv, p, chosen, ssh.Where(), took)
	})
	wait()
}

// discoverAdoptable is Run's choice of instance, made without asking anyone:
// nil with why when discovery would not adopt one at once (none running, or a
// question to ask). Several processes on one port are told apart as Run does,
// except that the one that answers is not asked for (that would be a forward
// of its own, outside the ladder): the remembered pid, when it is one of them,
// is the one rung 3 reached.
func discoverAdoptable(o *Options, p *probe, rec *adoptedServer, remembered *rememberedInstance) (*instance, string) {
	insts := adoptable(p.Instances, false, nil)
	if len(insts) == 0 {
		return nil, "no tmuxtogo is running there any more"
	}
	chosen, err := chooseInstance(insts, o.remotePort, refuseChoice{}, nil, instancePick{
		selfNetNS: p.SelfNetNS,
		verify: func(port int, members []instance) *instance {
			for n := range members {
				if members[n].PID == rec.PID {
					return &members[n]
				}
			}
			return nil
		},
		remembered: remembered,
	})
	if err != nil || chosen == nil {
		return nil, "several tmuxtogo instances are running, and which one is a question"
	}
	return chosen, ""
}

// refuseChoice is a Chooser that never asks: a question means full discovery.
type refuseChoice struct{}

func (refuseChoice) Choose(string, []string, string) (int, error) {
	return 0, errors.New("a question for full discovery")
}

func (refuseChoice) Confirm(string, string) (bool, error) {
	return false, errors.New("a question for full discovery")
}

func firstLine(s string) string {
	line, _, _ := strings.Cut(s, "\n")
	return line
}
