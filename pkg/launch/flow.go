package launch

// The launch flow: probe the target, connect to a tmuxtogo already running
// there or start one (resolve, deploy, set up the session), and supervise it.
// Run is the whole of it; Login is --login. Both reach the target, the person
// and the machine only through Deps.

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"tmuxtogo/pkg/launch/ladder"
	"tmuxtogo/pkg/launchauth"
)

// Deps is what Run and Login need besides the options: how to reach the
// target, who is watching, and the machine they run on.
type Deps struct {
	// Transport reaches the target.
	Transport Transport
	// ConfigKey names the target's saved ports and sign-in key; "" means
	// Transport.Target().
	ConfigKey string
	// Host is the machine's name in the URL; "" means the host part of
	// Transport.Target().
	Host string
	// Connect, if set, is called once the options have passed the checks that
	// need no target, and fills in Transport, ConfigKey and Host. The
	// command-line launcher chooses ssh, this machine or WSL there.
	Connect func(d *Deps) error
	UI      UI
	Env     Env
	// State, if set, hears where the launch is: one of the State* kinds and
	// a short detail (see the package doc). It is called from several
	// goroutines and must not block.
	State func(kind, detail string)
	// Advise words the advice that follows some messages — how to sign in
	// again, pick another session, start the launcher's own tmuxtogo — in the
	// front-end's own terms; "" leaves it out (see Advice). nil is
	// CommandLineAdvice, which names tmuxtogo-launch and its flags.
	Advise func(a Advice, arg string) string
	// AfterProbe, if set, is called once the target has been probed and before
	// the browser opens: the place for an optional question about the machine
	// (the stoplight prompt). It must not fail the launch; it gets ctx so an
	// interrupt ends it.
	AfterProbe func(ctx context.Context, t Transport)
	// Ladder, if set, lets the front-end take part in the connection ladder
	// (pkg/launch/ladder): its rungs go on top of the launcher's three, its
	// events start runs, and it hears the ladder's states and lines. The
	// iPhone app's page rungs and scene events (go/mobile); nil for the
	// desktop, whose browser page has no bridge.
	Ladder *LadderHost
	// AdoptToken, if set, is the token the launcher requires on /_launcher/
	// when it adopts a tmuxtogo that is already running (no launch key of its
	// own then, so otherwise it refuses every such request). It is for a
	// front-end that shows the page itself and hands it the same token
	// directly, never through tmuxtogo or tmux (the iPhone app: a fresh secret
	// per Start, given to its own web view). "" (the desktop) has the
	// launcher mint one and add it, as a URL fragment, to the page it opens. Launch mode ignores it: the
	// launch key's token, which tmuxtogo serves its signed-in page, applies.
	AdoptToken string
	// PageSockets turns on the launcher socket and the desktop's rung 4,
	// "page-sockets" (pages.go, README § Launcher socket): the browser page
	// opens a WebSocket to the launcher itself and becomes the ladder's rung,
	// so its sockets recover on the ladder's one back-off. tmuxtogo-launch sets
	// it. It is off whenever Ladder is set (the app's page rungs 4–6 own its
	// pages, and its launcher never serves the launcher socket), in local mode
	// (no front) and in adopt mode (no launch key to sign the page in with).
	PageSockets bool
}

// pageSocketsOn says whether the supervisor gets the launcher socket.
func (d Deps) pageSocketsOn() bool { return d.PageSockets && d.Ladder == nil }

// LadderHost is a front-end's part in the connection ladder (Deps.Ladder).
type LadderHost struct {
	// Rungs are rungs 4 and up, in order (the app's page document, page
	// sockets and view applied). Their Check and Rebuild must return when
	// their context ends; an answer that comes later is dropped by run id.
	Rungs []ladder.Rung
	// Events are what the front-end sees (foreground, network, the user's
	// Retry, a failed navigation, a page socket closed): each starts a run
	// from rung 1. Closing it is not needed; it is read until Run returns.
	Events <-chan ladder.Event
	// State, if set, hears every ladder state (the cover and the status
	// icon), in order and one at a time. It must not block.
	State func(ladder.State)
	// Log, if set, hears each `ladder:` line (also printed to the console).
	Log func(string)
}

// Run launches tmuxtogo on the target, or connects to one already running
// there, and keeps it reachable until ctx ends. It returns nil when ctx ends
// once the supervisor runs. Ending ctx earlier interrupts the step in progress
// — a command on the target, or a download, which is abandoned at once and
// leaves nothing partial in Env.CacheDir — and Run returns that step's error
// (for a download, one wrapping ctx's error).
func Run(ctx context.Context, o *Options, d Deps) error {
	if err := d.check(); err != nil {
		return err
	}
	ui, env, state, adv := d.UI, d.Env, stateFunc(d.State), advisor(d.Advise)
	env.ladder = d.Ladder // to the supervisor (launch and adopt take env)
	env.pageSockets = d.pageSocketsOn()
	env.adoptToken = d.AdoptToken
	// Validate an explicitly configured source BEFORE any SSH. Full resolution
	// has to wait for the probe (the "beside the launcher" fallback needs the
	// target's platform), but a typo'd directory should fail in milliseconds
	// rather than after a round trip.
	if err := validateSourceConfig(o, env.getenv); err != nil {
		return err
	}
	// Asked now, answered after the probe: the two overlap, so the check
	// normally costs a launch no time at all.
	updates := startUpdateCheck(ctx, o, env)

	if d.Connect != nil {
		if err := d.Connect(&d); err != nil {
			return err
		}
	}
	ssh := d.Transport
	if ssh == nil {
		return errors.New("launch: no Transport")
	}
	key := d.ConfigKey
	if key == "" {
		key = ssh.Target()
	}
	cfg := loadTargetConfig(env.ConfigDir, key)
	cfg.host = d.Host
	if cfg.host == "" {
		cfg.host = targetHost(ssh.Target())
	}
	// local: no tunnel, so tmuxtogo listens on TCP.
	cfg.local = ssh.Local()
	// Close the setup mux on exit rather than leaving it to ControlPersist.
	defer ssh.Shutdown(context.Background())
	out := ui.Out()

	// A launcher that died abnormally (SIGKILL, a crash) leaves its mux master
	// running for ControlPersist, and the master owns the forward — so our own
	// stored port looks taken and we would silently move to a new URL. Clearing
	// it is only correct when it is ours, which is exactly the case where the
	// stored port is busy. Done before the probe so we never tear down the
	// master this run is riding.
	if cfg.LocalPort != 0 && !localPortFree(cfg.LocalPort) {
		ssh.Shutdown(ctx)
	}

	// Setup, before the ladder starts: its commands connect when none is up.
	// The supervisor gets ssh itself, whose commands never do (grant.go).
	setup := ConnectOnce(ssh, "setup before the ladder: probe, deploy, session")

	state.emit(StateProbing, ssh.Target())
	updates = sync.OnceValue(updates) // printed once, by whichever path probes first
	localOverride := o.localPort
	if ssh.Local() && localOverride == 0 {
		localOverride = o.remotePort
	}

	// The fast start (fastadopt.go): the tmuxtogo adopted last time, at once,
	// with discovery as rung 3's verification. A refutation hands over here,
	// to the full discovery below, with discovery's probe when it has one.
	var p *probe
	if rec := fastAdoptFor(o, &d, cfg); rec != nil {
		if _, err := cfg.ensure(localOverride); err != nil {
			return err
		}
		err := fastAdopt(ctx, o, ssh, ui, env, state, adv, cfg, rec, updates)
		var re *rediscoverError
		if !errors.As(err, &re) {
			return err
		}
		fmt.Fprintf(out, "full discovery: %s\n", re.why)
		if re.evidence {
			cfg.Adopted = nil
			if err := cfg.save(); err != nil {
				fmt.Fprintf(ui.Err(), "warning: could not forget the remembered tmuxtogo for %s: %v\n", o.target, err)
			}
		}
		p = re.p
		env.runsAfter = re.runsAfter
		state.emit(StateProbing, ssh.Target())
	}
	if p == nil {
		var err error
		p, err = runProbe(ctx, setup, o.arch, o.tmuxPath, adv)
		var noTmux *NoTmuxError
		if errors.As(err, &noTmux) {
			if ti, ok := ui.(TmuxInstaller); ok && ti.OfferTmuxInstall(ctx, setup) {
				p, err = runProbe(ctx, setup, o.arch, o.tmuxPath, adv)
			}
		}
		if err != nil {
			return err
		}
	}
	o.platformHint = p.Platform
	if d.AfterProbe != nil {
		d.AfterProbe(ctx, setup)
	}
	for _, line := range updates() {
		fmt.Fprintln(out, line)
	}
	if o.verbose {
		fmt.Fprintf(out, "target: %s %s (%s), tmux %s, home %s\n", p.OS, p.Arch, p.Platform,
			strings.TrimPrefix(p.TmuxVer, "tmux "), p.Home)
	}
	portNote, err := cfg.ensure(localOverride)
	if err != nil {
		return err
	}

	// --- steps 1 and 2: an already-running tmuxtogo wins, and several means ask.
	//
	// Adoption is triggered purely by "an instance is already running" — never
	// by detecting a durability problem, which is orthogonal and only changes
	// what gets reported.
	if !o.fresh {
		adopted, err := chooseInstance(adoptable(p.Instances, o.verbose, out), o.remotePort, ui, adv, instancePick{
			selfNetNS:  p.SelfNetNS,
			verify:     func(port int, members []instance) *instance { return verifyListener(ctx, setup, port, members) },
			remembered: cfg.Instance,
			remember: func(r rememberedInstance) {
				cfg.Instance = &r
				if err := cfg.save(); err != nil {
					fmt.Fprintf(ui.Err(), "warning: could not remember the choice for %s: %v\n", o.target, err)
				}
			},
			out: out,
		})
		if err != nil {
			return err
		}
		if adopted != nil {
			cfg.Adopted = rememberAdopted(adopted) // saved by adopt
			return adopt(ctx, o, ssh, ui, env, state, adv, p, cfg, adopted, nil)
		}
	}
	if cfg.Adopted != nil && !o.fresh {
		// Evidence: discovery found nothing to adopt.
		cfg.Adopted = nil
		_ = cfg.save()
	}
	if o.adoptOnly {
		return fmt.Errorf("no tmuxtogo is running on %s and --adopt-only was given", o.target)
	}

	// --- step 3: nothing running, so decide which tmux session to attach to.
	want := o.session
	lastNote := ""
	if want == "" && cfg.LastSession != "" && contains(p.Sessions, cfg.LastSession) {
		want = cfg.LastSession
		lastNote = "the one last used with this server"
	}
	session, existed, why := pickSession(want, p, adv)
	if why == "" {
		why = lastNote
	}
	if existed {
		if why != "" {
			fmt.Fprintf(out, "attaching to existing session %q — %s\n", session, why)
		} else {
			fmt.Fprintf(out, "attaching to existing session %q\n", session)
		}
	} else {
		fmt.Fprintf(out, "creating session %q\n", session)
	}

	// --- step 4: and only now does a binary matter.
	switch {
	case ssh.Local():
		// One port: the one tmuxtogo listens on IS the browser's.
		cfg.useRemotePort(cfg.LocalPort)
	case o.remotePort > 0:
		cfg.useRemotePort(o.remotePort)
	case portNote != "":
		fmt.Fprintln(out, portNote)
	}
	cfg.setSession(session)
	return launch(ctx, o, ssh, setup, ui, env, state, adv, p, cfg, session)
}

// check reports what Run and Login cannot do without.
func (d *Deps) check() error {
	switch {
	case d.UI == nil:
		return errors.New("launch: no UI")
	case d.Env.ConfigDir == "" || d.Env.CacheDir == "":
		return errors.New("launch: Env needs ConfigDir and CacheDir")
	}
	return nil
}

// resolveBinary is step 4: what should the remote command actually exec?
//
// Reusing a tmuxtogo already on the target is checked FIRST because it is both
// the cheapest outcome (no transfer, no download, no local read) and the one the
// user is most likely to have arranged deliberately by installing tmuxtogo there.
// It is gated on the version matching what this launcher expects — an unknown
// build is not a saving, it is a debugging session six months from now.
func resolveBinary(ctx context.Context, o *Options, ssh Transport, ui UI, env Env, state stateFunc, adv advisor, p *probe, own []instance) (*deployment, error) {
	out := ui.Out()
	// A tmuxtogo this front-end started earlier for this target (own.go): the
	// binary it ran again, or the wanted build when that one is newer.
	updating := false
	if len(own) > 0 && !o.forceCopy {
		prev := own[0]
		for _, in := range own[1:] {
			if in.UptimeSec < prev.UptimeSec {
				prev = in // the most recently started
			}
		}
		src, _, err := resolveSourceIn(o, env, adv)
		if err != nil {
			return nil, err
		}
		digest, err := src.Digest(ctx, p.Platform)
		if err != nil {
			return nil, err
		}
		var built time.Time
		if b, ok := src.(*bundleSource); ok {
			built, _ = b.BuiltAt(p.Platform)
		}
		d, why := decideOwn(prev, digest, built)
		if d != ownUpdate && !ownBinaryUsable(p, prev) {
			fmt.Fprintf(out, "the tmuxtogo this app installed earlier (%s) is no longer on %s; installing %s\n", ownName(prev), ssh.Where(), wantedName(src, p.Platform, digest))
			d = ownUpdate
		}
		switch d {
		case ownReuse, ownKeep:
			if d == ownReuse {
				fmt.Fprintf(out, "the tmuxtogo this app installed earlier is running (pid %d, %s): %s, started again with this connection\n", prev.PID, ownName(prev), why)
			} else {
				fmt.Fprintf(out, "the tmuxtogo this app installed earlier is running (pid %d, %s): %s; started again with this connection\n", prev.PID, ownName(prev), why)
			}
			dep := planDeploy(p, prev.ExeSHA)
			dep.SkipBinary = true
			dep.BinaryPath = prev.binaryPath()
			if err := dep.run(ctx, ssh, p, src, false, ui.Err()); err != nil {
				return nil, err
			}
			return dep, nil
		default:
			fmt.Fprintf(out, "updating the tmuxtogo this app installed: %s → %s\n", ownName(prev), wantedName(src, p.Platform, digest))
			updating = true
		}
	}
	// A bundled build for this target replaces the release as what is wanted:
	// a tmuxtogo on the target's PATH is used only when it is that build.
	var bundle *bundleSource
	if o.tmuxToGoBundle != "" && o.tmuxToGoBinary == "" && o.tmuxToGoSource == "" && env.getenv(sourceEnv) == "" && DefaultSource == "" {
		if b, err := loadBundle(o.tmuxToGoBundle); err == nil && b.has(p.Platform) {
			bundle = b
		}
	}
	if updating {
		// decided above: the wanted build, whatever is on PATH
	} else if bundle != nil {
		if !o.forceCopy && p.TmuxToGoPath != "" && bundle.m.Version != "" && versionToken(p.TmuxToGoVer) == bundle.m.Version {
			dep := planDeploy(p, "")
			dep.SkipBinary = true
			dep.BinaryPath = p.TmuxToGoPath
			fmt.Fprintf(out, "using the tmuxtogo already on %s: %s (%s, the build bundled with this app)\n", ssh.Where(), p.TmuxToGoPath, bundle.m.Version)
			return dep, nil
		}
	} else if !o.forceCopy && p.TmuxToGoPath != "" && tmuxToGoVersionMatches(p.TmuxToGoVer, o.tmuxToGoVersion) {
		dep := planDeploy(p, "")
		dep.SkipBinary = true
		dep.BinaryPath = p.TmuxToGoPath
		fmt.Fprintf(out, "using the tmuxtogo already on %s: %s (%s)\n", ssh.Where(), p.TmuxToGoPath, versionToken(p.TmuxToGoVer))
		return dep, nil
	}
	if p.TmuxToGoPath != "" && o.verbose {
		fmt.Fprintf(out, "target has %s (%s), which is not %s — fetching the expected build\n",
			p.TmuxToGoPath, versionToken(p.TmuxToGoVer), o.tmuxToGoVersion)
	}

	src, why, err := resolveSourceIn(o, env, adv)
	if err != nil {
		return nil, err
	}
	if o.verbose {
		fmt.Fprintf(out, "binary source: %s selected by %s\n", src.Kind(), why)
	}
	switch b := src.(type) {
	case *bundleSource:
		fmt.Fprintf(out, "installing %s\n", b.describe(p.Platform))
	case *releaseSource:
		if o.tmuxToGoBundle != "" {
			fmt.Fprintf(out, "%s: downloading tmuxtogo %s from GitHub\n", strings.TrimSuffix(why, "; GitHub release"), o.tmuxToGoVersion)
		}
	}
	digest, err := src.Digest(ctx, p.Platform)
	if err != nil {
		return nil, err
	}
	fmt.Fprintln(out, sourceLine(src, p.Platform, digest))
	if w := staleSourceWarning(src, p.Platform); w != "" {
		fmt.Fprintln(out, w)
	}
	// --tmuxtogo-binary cannot check the file matches the target's platform, so
	// a mismatch would surface as a bare "Exec format error" after a full
	// transfer. Catch it locally, naming both architectures.
	if fs, ok := src.(*fileSource); ok {
		if err := checkBinaryArch(fs.file, p.Platform); err != nil {
			return nil, err
		}
	}

	dep := planDeploy(p, digest)
	state.emit(StateDeploying, src.Location(p.Platform))
	err = dep.run(ctx, ssh, p, src, o.forceCopy, ui.Err())
	var rep *republishedError
	if errors.As(err, &rep) {
		fmt.Fprintln(out, rep.Error())
		dir := rep.src.cacheDir
		ok, askErr := ui.Confirm(
			fmt.Sprintf("Trust the release as GitHub serves it now, and replace the cached copy in %s?", dir),
			withAdvice("not trusted (no terminal to ask).", " ", adv.say(AdviceRepublishedNoTerminal, dir), ""))
		if askErr != nil {
			return nil, askErr
		}
		if !ok {
			return nil, errors.New(withAdvice("not trusted; nothing was installed.", " ", adv.say(AdviceRepublishedRefused, dir), ""))
		}
		if err := rep.trust(); err != nil {
			return nil, fmt.Errorf("updating %s: %v", dir, err)
		}
		if digest, err = src.Digest(ctx, p.Platform); err != nil {
			return nil, err
		}
		fmt.Fprintf(out, "updated %s; now installing %s\n", dir, short12(digest))
		dep = planDeploy(p, digest)
		state.emit(StateDeploying, src.Location(p.Platform))
		err = dep.run(ctx, ssh, p, src, o.forceCopy, ui.Err())
	}
	if err != nil {
		return nil, err
	}
	switch {
	case dep.FetchedRemotely && ssh.Local():
		fmt.Fprintf(out, "downloaded: %s\n", dep.BinaryPath)
	case dep.FetchedRemotely:
		fmt.Fprintf(out, "target downloaded it: %s\n", dep.BinaryPath)
	case dep.Copied && ssh.Local():
		fmt.Fprintf(out, "deployed: %s (installed from the source above)\n", dep.BinaryPath)
	case dep.Copied:
		fmt.Fprintf(out, "deployed: %s (pushed over SSH from this machine)\n", dep.BinaryPath)
	default:
		fmt.Fprintf(out, "already present: %s (on %s from an earlier run; no transfer)\n", dep.BinaryPath, ssh.Where())
	}
	return dep, nil
}

// launch is the primary path: the launcher works on a machine that has never
// seen tmuxtogo — no config, no pre-deployed binary, no systemd unit.
func launch(ctx context.Context, o *Options, ssh, setup Transport, ui UI, env Env, state stateFunc, adv advisor, p *probe, cfg *targetConfig, session string) error {
	out := ui.Out()
	own := ownInstances(p.Instances, cfg.AuthKey)
	dep, err := resolveBinary(ctx, o, setup, ui, env, state, adv, p, own)
	if err != nil {
		return err
	}
	// The tmuxtogo this front-end started for this target earlier (own.go) is
	// stopped now, at connect time, so its socket or port is free for the one
	// tied to this connection. Nobody else had a page on it.
	if len(own) > 0 {
		pids := make([]string, len(own))
		for n, in := range own {
			pids[n] = fmt.Sprint(in.PID)
		}
		fmt.Fprintf(out, "stopping the tmuxtogo this app started earlier (pid %s)\n", strings.Join(pids, ", "))
		if _, errOut, err := setup.Run(ctx, stopOwnCommand(own, cfg.AuthKey)); err != nil {
			return fmt.Errorf("stopping the tmuxtogo this app started earlier: %v\n%s", err, strings.TrimSpace(errOut))
		}
	}

	// Base session creation is its own one-shot command, run BEFORE tmuxtogo
	// starts, so the session's durability never depends on anything the
	// supervised process does.
	if _, errOut, err := setup.Run(ctx, dep.setupCommand(p.TmuxPath, session)); err != nil {
		return fmt.Errorf("creating tmux session %q: %v\n%s", session, err, strings.TrimSpace(errOut))
	}

	if w := p.durabilityWarning(); w != "" {
		fmt.Fprintln(out, w)
	}

	sup := &supervisor{
		ssh:          ssh,
		local:        cfg.LocalPort,
		remote:       cfg.RemotePort,
		forwardTo:    func() string { return cfg.forwardTo(dep) },
		tmuxPath:     p.TmuxPath,
		url:          cfg.url(),
		out:          out,
		noBrowser:    o.noBrowser,
		netWatch:     env.NetReady,
		state:        state,
		trafficEvery: trafficSetting(o.trafficEvery),
		remoteCmd: func() string {
			return remoteCommand(dep, cfg, session, p.TmuxPath, o)
		},
		ensureInstalled: func() error {
			// Only a definite "missing" redeploys: when the check itself cannot run, the
			// start fails as before and the ladder backs off and asks again.
			got, _, err := setup.Run(ctx, "if [ -x "+ShellQuote(dep.BinaryPath)+" ]; then echo present; else echo missing; fi")
			if err != nil || strings.TrimSpace(got) != "missing" {
				return nil
			}
			fmt.Fprintf(out, "\rtmuxtogo is no longer on %s (%s is gone: the machine was reset?); installing it again\n", ssh.Where(), dep.BinaryPath)
			// The same deploy as at start (digest check, then a copy or download), then the base
			// session again: a reset machine has neither.
			// Forced: the probe from the start still lists the binary in the cache, and it has
			// just been seen missing.
			forced := *o
			forced.forceCopy = true
			d2, err := resolveBinary(ctx, &forced, setup, ui, env, state, adv, p, nil)
			if err != nil {
				return err
			}
			if _, errOut, err := setup.Run(ctx, d2.setupCommand(p.TmuxPath, session)); err != nil {
				return fmt.Errorf("creating tmux session %q: %v\n%s", session, err, strings.TrimSpace(errOut))
			}
			dep = d2
			return nil
		},
		stdinLine: cfg.AuthKey,
		signIn: func() error {
			return ui.SignIn(cfg.signInRequest(o.noBrowser, false))
		},
		onNoAnswer: func() bool {
			// ssh accepted the -L to a socket but every connection through it
			// fails: the server refuses stream-local forwarding (sshd's
			// AllowStreamLocalForwarding, or a server without it). ssh logs that
			// refusal at INFO, below the LogLevel=ERROR the tunnel runs at, so
			// silence for the whole readiness window is the signal.
			if cfg.socketPath(dep) == "" {
				return false
			}
			cfg.RemoteTCP = true
			_ = cfg.save()
			fmt.Fprintf(out, "\nthe target did not forward to tmuxtogo's Unix socket (sshd AllowStreamLocalForwarding?);\n"+
				"falling back to 127.0.0.1:%d on the target — its other local users can reach that port, but still\n"+
				"need this browser's sign-in. Saved in %s (delete remote_tcp there to retry the socket).\n", cfg.RemotePort, cfg.path)
			return true
		},
		onPortCollision: func() int {
			if ssh.Local() {
				p, err := freeLocalPort()
				if err != nil {
					return 0
				}
				cfg.LocalPort, cfg.RemotePort = p, p
				_ = cfg.save()
				return p
			}
			p, err := randomHighPort()
			if err != nil {
				return 0
			}
			cfg.RemotePort, cfg.RemotePortChosen = p, false
			_ = cfg.save()
			return p
		},
		urlFor: cfg.url,
		advise: adv,
	}
	if err := cfg.save(); err != nil {
		fmt.Fprintf(ui.Err(), "warning: could not persist ports for %s: %v\n", o.target, err)
	}
	logPath := dep.logPath(cfg.RemotePort)
	fmt.Fprintf(out, "run: %s\n", displayCommand(dep, cfg, o))
	if ssh.Local() {
		fmt.Fprintf(out, "     started by this launcher and stopped when it exits — tmux and its sessions keep running\n")
		fmt.Fprintf(out, "     tmuxtogo's log on this machine: %s\n", logPath)
		fmt.Fprintln(out, directLine(cfg.LocalPort, "if it stops answering, the launcher starts tmuxtogo again"))
	} else {
		fmt.Fprintf(out, "     started by this launcher over SSH and stopped when it exits — tmux and its sessions keep running\n")
		fmt.Fprintf(out, "     tmuxtogo's log on the target: %s\n", logPath)
		fmt.Fprintln(out, tunnelLine(cfg.LocalPort, cfg.forwardTo(dep), "if it drops, the launcher reconnects and starts tmuxtogo again"))
	}
	fmt.Fprintf(out, "url: %s\n", cfg.url())
	fmt.Fprint(out, withAdvice(fmt.Sprintf("sign-in: a one-time login (valid %v) opens with the browser; the session then lasts %d days.\n",
		launchauth.LoginTTL, int(launchauth.SessionTTL.Hours()/24)),
		"         ", adv.say(AdviceSignInAgain, loginTargetArg(o)), "\n"))
	sup.host = env.ladder
	sup.runsAfter = env.runsAfter
	if k, err := launchauth.ParseKey(cfg.AuthKey); err == nil {
		// The /_launcher/ endpoints need the page socket token on the desktop
		// and on the phone (item 106 security): tmuxtogo serves it in config.js
		// to signed-in pages only, so other apps and websites never have it.
		sup.launchToken, sup.cookieName = k.PageSocketToken(), k.CookieName()
		if env.pageSockets && env.ladder == nil && !ssh.Local() {
			sup.pages = newPageHub(sup.launchToken, cfg.LocalPort, cfg.urlPath(), out)
		}
	}
	sup.setTrafficLog(o.trafficLog)
	state.emit(StateStarting, sup.url)
	return sup.run(ctx)
}

// remoteCommand is the supervised child: one ssh invocation carrying both the
// forward and the remote process.
//
// It runs the ATTACH SCRIPT, not tmux directly (split-view depends on the
// wrapper), and exports TMUXTOGO_SESSION — without which
// server.detectTmuxSession() falls back to the literal "0", because it parses
// -s/-t out of argv only when the command IS tmux, and a wrapper hides them.
// The sidebar would then target a session that does not exist.
//
// TMUXTOGO_SOCKET is deliberately left unset: empty means tmux's default socket,
// which is what a native install wants.
//
// --pass-headers is NOT passed. The server injects the TmuxToGo-Session header
// itself (server/handlers.go), creating the header map when absent, so the
// split-view channel works without it; the flag gates only client-supplied
// request headers.
//
// The sign-in key is the first line of the command's stdin (the supervisor
// writes it; see stdinLine), read by the shell builtin into a variable and
// handed to tmuxtogo in its environment. It is never in this string: sshd runs
// the string as `sh -c <string>`, so anything in it — an environment
// assignment included — is in `ps` for every user on the target.
func remoteCommand(dep *deployment, cfg *targetConfig, session string, tmuxPath string, o *Options) string {
	var b strings.Builder
	// Put tmux's directory on PATH rather than threading its absolute path
	// through. The attach script calls bare `tmux`, and so does tmuxtogo's own
	// layout controller (pkg/tmux: exec.Command("tmux", …)) — and the remote
	// command runs in a non-interactive shell whose PATH never saw the user's rc
	// files. One PATH prefix fixes both without either of them knowing.
	if dir := path.Dir(tmuxPath); tmuxPath != "" && dir != "." && dir != "/" {
		fmt.Fprintf(&b, "PATH=%s:$PATH ", ShellQuote(dir))
	}
	fmt.Fprintf(&b, "TMUXTOGO_SESSION=%s %s=\"$ttgk\" ", ShellQuote(session), launchauth.EnvVar)
	b.WriteString(strings.Join(quoteAll(tmuxToGoArgs(dep, cfg, o)), " "))
	prelude := "IFS= read -r ttgk || exit 1; "
	if sock := cfg.socketPath(dep); sock != "" {
		dir := ShellQuote(path.Dir(sock))
		prelude += "mkdir -p " + dir + " && chmod 700 " + dir + " || exit 1; "
	}
	return prelude + tieToConnection(b.String(), dep.logPath(cfg.RemotePort), launchRun)
}

// tmuxToGoArgs is the tmuxtogo invocation: the binary, its flags, the attach
// script and the user's trailing tmux arguments.
func tmuxToGoArgs(dep *deployment, cfg *targetConfig, o *Options) []string {
	parts := []string{dep.BinaryPath, "-w", "--launcher-auth"}
	if sock := cfg.socketPath(dep); sock != "" {
		parts = append(parts, "--unix-socket", sock)
	} else {
		parts = append(parts, "-a", "127.0.0.1", "-p", fmt.Sprint(cfg.RemotePort))
	}
	parts = append(parts, "--url-path", cfg.urlPath(), "--reconnect", dep.AttachPath)
	return append(parts, o.tmuxArgs...)
}

func quoteAll(args []string) []string {
	out := make([]string, len(args))
	for i, a := range args {
		out[i] = ShellQuote(a)
	}
	return out
}

// launchRun names this launcher process to the tmuxtogo instances it starts, so a
// reconnect can tell its own leftover from anyone else's — see tieToConnection.
var launchRun = newLaunchRun()

func newLaunchRun() string {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("p%d", os.Getpid())
	}
	return hex.EncodeToString(b[:])
}

// displayCommand is the tmuxtogo invocation as the user should read it: the
// binary and its arguments, without the environment plumbing and the
// connection-tying wrapper around it. There is no credential in it to hide.
func displayCommand(dep *deployment, cfg *targetConfig, o *Options) string {
	return strings.Join(tmuxToGoArgs(dep, cfg, o), " ")
}

// loginTargetArg is how to name this target to --login (AdviceSignInAgain's
// arg).
func loginTargetArg(o *Options) string {
	if o.target == "localhost" && !o.forceSSH {
		return "(no target)"
	}
	return ShellQuote(o.target)
}

// tunnelLine says how the browser reaches tmuxtogo and what keeps that working.
func tunnelLine(local int, remote string, onDrop string) string {
	return fmt.Sprintf("tunnel: 127.0.0.1:%d on this machine -> %s on the target, over its own SSH connection;\n"+
		"        checked every %ds — %s", local, remote, int(defaultHealthEvery.Seconds()), onDrop)
}

// directLine is tunnelLine for local mode, where the browser needs no tunnel.
func directLine(port int, onDrop string) string {
	return fmt.Sprintf("tunnel: none — the browser connects to 127.0.0.1:%d on this machine directly;\n"+
		"        checked every %ds — %s", port, int(defaultHealthEvery.Seconds()), onDrop)
}

// tieToConnection is what actually makes tmuxtogo disposable.
//
// The obvious `ssh host 'exec tmuxtogo …'` does NOT die with the connection: for
// a session with no tty, sshd does not SIGHUP the remote command when the
// client goes away — it only closes the channel. The remote tmuxtogo would then
// outlive every launcher exit, hold the remote port (so the next connection
// cannot bind it), and defeat the entire disposable design. The symptom is
// nasty precisely because it looks fine: the first launch works, and only the
// reconnect fails.
//
// So the remote side watches its own stdin instead. The launcher hands ssh a
// pipe it holds open and never writes to (see supervisor.run); stdin EOF
// therefore means "the launcher is gone" — including when it was SIGKILLed and
// could run no cleanup — and the wrapper kills tmuxtogo. The reverse direction
// matters too: if tmuxtogo exits on its own (a port collision, say), `wait`
// returns and the whole command exits with its status rather than blocking on
// the reader forever.
// The `exec 3<&0` is load-bearing and non-obvious: POSIX says a shell with job
// control disabled — which is every non-interactive remote shell — reassigns an
// asynchronous list's stdin to /dev/null. Without saving the channel to fd 3
// first, the backgrounded reader would read EOF from /dev/null instantly and
// kill tmuxtogo the moment it started. Backgrounding tmuxtogo itself gets the same
// /dev/null treatment, which is what we want for it.
//
// tmuxtogo's own output goes to logPath on the target, not back over the
// connection: it logs every request, which buried the launcher's own lines in
// the console. When it exits non-zero the log's tail is replayed on stderr, so a
// startup failure still reaches the user — and the supervisor's port-collision
// check, which reads that stderr, still sees "address already in use".
//
// The stdin watcher has a blind spot: after a network switch the old connection
// is not closed, just unreachable, and sshd (with its default ClientAliveInterval
// of 0) keeps that session — and so the tmuxtogo inside it — alive indefinitely,
// holding the port. The reconnect's tmuxtogo then fails to bind, while the browser
// briefly reaches the OLD one through the new tunnel: a gear flickering blue and
// red until the collision retry moves to another port. So each start records
// "<run> <pid>" beside the log, and a later start from the SAME launcher run
// kills the pid it finds there first. Only the same run: that tmuxtogo is
// certainly an orphan, because this launcher killed the ssh that owned it before
// reconnecting. Anyone else's tmuxtogo — another launcher, another machine — is
// never touched; the args check guards against a recycled pid.
//
// The log is made private (0600, in a 0700 directory) before tmuxtogo writes
// to it: the shell's redirect would otherwise create it under the default
// umask, world-readable, and a log is where request paths and addresses go.
func tieToConnection(cmd, logPath, run string) string {
	log := ShellQuote(logPath)
	dir := ShellQuote(path.Dir(logPath))
	pid := ShellQuote(strings.TrimSuffix(logPath, ".log") + ".pid")
	reap := "if [ -f " + pid + " ]; then read or op < " + pid + "; " +
		"if [ \"$or\" = " + ShellQuote(run) + " ] && ps -p \"$op\" -o args= 2>/dev/null | grep -q -- --url-path; then " +
		"kill -TERM \"$op\" 2>/dev/null; i=0; while kill -0 \"$op\" 2>/dev/null && [ $i -lt 30 ]; do sleep 0.1; i=$((i+1)); done; " +
		"kill -KILL \"$op\" 2>/dev/null; fi; fi; "
	return "mkdir -p " + dir + "; chmod 700 " + dir + "; : >>" + log + "; chmod 600 " + log + "; " + reap +
		"exec 3<&0; { " + cmd + " >" + log + " 2>&1 & } ; p=$!; " +
		"echo " + ShellQuote(run) + " $p > " + pid + "; " +
		"{ cat <&3 >/dev/null; kill -TERM $p 2>/dev/null; } & r=$!; " +
		"wait $p; ec=$?; kill $r 2>/dev/null; " +
		"[ $ec -eq 0 ] || [ $ec -eq 143 ] || tail -n 20 " + log + " >&2; exit $ec"
}

// adopt connects to the tmuxtogo that is already running. It skips deploy,
// session creation and launch entirely — the launcher's whole job becomes the
// tunnel plus the browser, and teardown removes only our own tunnel. Getting
// that backwards would destroy the very persistence the user set up.
//
// p is nil for the fast start (fastadopt.go), which verifies inst with
// discovery alongside (v) and makes the build note there.
func adopt(ctx context.Context, o *Options, ssh Transport, ui UI, env Env, state stateFunc, adv advisor, p *probe, cfg *targetConfig, inst *instance, v *adoptVerify) error {
	out := ui.Out()
	for _, line := range inst.report(ssh.Local(), adv) {
		fmt.Fprintln(out, line)
	}
	// The build note is informational, and it can need the network: the
	// release's checksums and its date come from GitHub when they are not
	// cached yet (1.2 s on a phone's first connect after an install, between
	// the "login:" line and "run:", 2026-12-22). It runs alongside the
	// connection, never in front of it, and says how long it took.
	if p != nil {
		bctx, stopCheck := context.WithCancel(ctx)
		noted := goBuildCheck(bctx, out, func(took func(string, time.Duration)) []string {
			return compareRunningBuild(bctx, o, env, adv, p, inst, ssh.Where(), took)
		})
		defer noted()
		defer stopCheck() // first: a fetch still running ends with the run
	}

	if inst.Port == 0 {
		return errors.New(withAdvice(fmt.Sprintf("could not read the running tmuxtogo's port from /proc/%d/cmdline", inst.PID),
			"\n(", adv.say(AdviceUnreadablePort, ""), ")"))
	}
	// The tunnel aims at the ADOPTED instance's port, for this run only. It is
	// not written to cfg: RemotePort is the port the launcher's own tmuxtogo
	// uses, and saving an adopted one made the next launch start tmuxtogo on,
	// say, a container's 8090.
	remotePort := inst.Port
	localPort := cfg.LocalPort
	if ssh.Local() {
		localPort = remotePort // no tunnel: the browser goes straight to it
	}
	url := fmt.Sprintf("http://127.0.0.1:%d%s", localPort, inst.secretPath())
	if err := cfg.save(); err != nil {
		fmt.Fprintf(ui.Err(), "warning: could not persist ports for %s: %v\n", o.target, err)
	}
	fmt.Fprintf(out, "run: nothing started — using the tmuxtogo already running (pid %d), which keeps running after the launcher exits\n", inst.PID)
	if ssh.Local() {
		fmt.Fprintln(out, directLine(localPort, "if it stops answering, the launcher says so and keeps checking"))
	} else {
		fmt.Fprintln(out, tunnelLine(cfg.LocalPort, fmt.Sprintf("127.0.0.1:%d", remotePort), "if it drops, the launcher reconnects"))
	}
	fmt.Fprintf(out, "url: %s\n", url)

	sup := &supervisor{
		ssh:          ssh,
		local:        localPort,
		remote:       remotePort,
		url:          url,
		out:          out,
		noBrowser:    o.noBrowser || (inst.needsCredential() && !inst.credentialRecoverable()),
		open:         ui.Open,
		netWatch:     env.NetReady,
		state:        state,
		advise:       adv,
		trafficEvery: trafficSetting(o.trafficEvery),
		// nil remoteCmd => a bare `ssh -N -L …` forward on the tunnel's own
		// connection. The adopted tmuxtogo is the user's long-lived process and
		// must outlive us, so nothing runs on the remote side at all.
		remoteCmd: nil,
	}
	if sup.noBrowser && inst.needsCredential() && !inst.credentialRecoverable() {
		fmt.Fprintln(out, "not opening a browser: that instance wants a password we cannot recover, and the URL would just 401")
	}
	sup.host = env.ladder
	sup.verify = v
	sup.runsAfter = env.runsAfter
	// No launch key here, so /_launcher/ (presence, services) has a token of
	// its own per launch (adoptLaunchToken): the front-end's, or one minted here.
	sup.launchToken, sup.openFragment = adoptLaunchToken(env.adoptToken)
	sup.handoff = sup.openFragment != ""
	sup.setTrafficLog(o.trafficLog)
	state.emit(StateStarting, sup.url)
	return sup.run(ctx)
}

// goBuildCheck runs check (compareRunningBuild) on its own goroutine and
// prints its lines, then one timing line, when it is done: "build check: 1243ms
// alongside the connection (checksums 1240ms)". The returned func waits for it
// (it ends promptly once ctx does), so nothing is printed after the caller
// returns.
func goBuildCheck(ctx context.Context, out io.Writer, check func(took func(string, time.Duration)) []string) (wait func()) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		began := time.Now()
		var steps []string
		lines := check(func(step string, d time.Duration) {
			steps = append(steps, fmt.Sprintf("%s %dms", step, d.Milliseconds()))
		})
		for _, line := range lines {
			fmt.Fprintln(out, line)
		}
		line := fmt.Sprintf("build check: %dms alongside the connection", time.Since(began).Milliseconds())
		if len(steps) > 0 {
			line += " (" + strings.Join(steps, ", ") + ")"
		}
		if ctx.Err() == nil {
			fmt.Fprintln(out, line)
		}
	}()
	return func() { <-done }
}

// LaunchTokenFragmentKey names the URL-fragment parameter that carries an
// adopted launcher's token to the page it opens (read by
// resources/js/launch-fragment.js). A fragment is never sent to a server,
// never logged here and never put in tmux state.
const LaunchTokenFragmentKey = "wlt"

// adoptLaunchToken is the one place that decides the token /_launcher/
// requires when a tmuxtogo is adopted (no launch key): the front-end's own
// (Deps.AdoptToken, which it hands its page itself, so no fragment) or a fresh
// 32-byte secret minted here, which comes back as a URL fragment for the
// front-end to add to the page it opens. A failing random source leaves "":
// /_launcher/ then refuses everything (fail closed).
func adoptLaunchToken(given string) (token, fragment string) {
	if given != "" {
		return given, ""
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", ""
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, "#" + LaunchTokenFragmentKey + "=" + token
}

// compareRunningBuild says nothing when the adopted tmuxtogo is the build this
// launcher would have started, and otherwise names both — the running one
// always with a date. It is BEST EFFORT and never blocks adoption: adopting is
// the cheap path, and a release that cannot be reached is no reason to fail on
// the way to a process that is already running perfectly well.
//
// The same binary (by sha, against the configured source) is a match outright;
// that is the only test a local build directory allows. For a release, the
// version stamps decide (sameBuild), which needs no network at all.
//
// took, when not nil, hears how long each step that may reach the network
// took ("checksums", "release date").
func compareRunningBuild(ctx context.Context, o *Options, env Env, adv advisor, p *probe, inst *instance, where string, took func(step string, d time.Duration)) []string {
	if took == nil {
		took = func(string, time.Duration) {}
	}
	src, _, srcErr := resolveSourceIn(o, env, adv)
	digest := ""
	if srcErr == nil {
		began := time.Now()
		digest, _ = src.Digest(ctx, p.Platform)
		took("checksums", time.Since(began))
	}
	if digest != "" && inst.ExeSHA == digest {
		return nil
	}
	var wanted string
	sameTag := false
	switch s := src.(type) {
	case *bundleSource:
		if s.sameCommit(inst.Build) {
			return nil
		}
		wanted = "tmuxtogo " + s.m.Version + " (the build bundled with this app)"
	case *releaseSource:
		want, ok := wantedBuild(s.version)
		if !ok {
			return nil // "latest" names no particular build to compare with
		}
		if sameBuild(want, inst.Build) {
			return nil
		}
		sameTag = isTag(want.Version) && want.Version == inst.Build.Version
		wanted = "tmuxtogo " + want.name(sameTag)
	case nil:
		return nil
	default:
		wanted = "the tmuxtogo at " + src.Location(p.Platform)
		if digest != "" {
			wanted += " (sha " + short12(digest) + ")"
		}
	}
	var released time.Time
	if inst.Build.Built.IsZero() && isTag(inst.Build.Version) {
		began := time.Now()
		released = releaseDate(ctx, env, inst.Build.Version)
		took("release date", time.Since(began))
	}
	return versionMismatchNote(wanted, runningLine(inst.Build, sameTag, released, inst.ExeMTime), inst, where, adv)
}

// Login signs a browser in to the tmuxtogo a running launcher started, with the
// key saved under d.ConfigKey; what names the target in messages. It needs
// only d.UI, d.Env and d.Advise: no transport, no probe.
func Login(o *Options, d Deps, what string) error {
	if err := d.check(); err != nil {
		return err
	}
	ui := d.UI
	cfg := loadTargetConfig(d.Env.ConfigDir, d.ConfigKey)
	if _, err := launchauth.ParseKey(cfg.AuthKey); err != nil || cfg.LocalPort == 0 || cfg.URLPath == "" {
		return errors.New(withAdvice(fmt.Sprintf("no saved sign-in key for %s in %s", what, cfg.path),
			" — ", advisor(d.Advise).say(AdviceStartFirst, ""), ""))
	}
	fmt.Fprintf(ui.Out(), "url: http://127.0.0.1:%d%s\n", cfg.LocalPort, cfg.urlPath())
	return ui.SignIn(cfg.signInRequest(o.noBrowser, true))
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// ShellQuote wraps a string for safe interpolation into a remote sh command.
func ShellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
