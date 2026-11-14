// Command webtmux-launch runs webtmux on a remote machine over SSH and tunnels
// it back, in one command:
//
//	webtmux-launch linuxbox
//
// It works out which webtmux the target needs, gets it from the configured
// binary source (a GitHub release, or a local build directory), installs it over
// SSH, starts it, tunnels the port back, keeps both alive, and opens the
// browser. The target needs no internet, no curl/wget, and no pre-installed
// webtmux: the launcher resolves the binary locally and pushes it down the SSH
// connection it already has open.
//
// With no target, or a target that is this machine (localhost, a loopback or
// local interface address), it does the same without SSH — see local.go.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"webtmux/pkg/launchauth"
)

// Baked at build time with -ldflags -X, so the launcher is self-describing and
// needs no config file to work.
var (
	Version               = "dev"
	RepoOwner             = ""
	RepoName              = "webtmux"
	DefaultWebtmuxVersion = "v0.1.0"
	// DefaultWebtmuxCommit is DefaultWebtmuxVersion's commit, so a running
	// build that reports no tag — a container's "local" build of that very
	// commit — can still be recognised as the one this launcher wants.
	DefaultWebtmuxCommit = ""
	// DefaultSource is the local-development seam. Empty (the release build)
	// means "fetch from GitHub"; `make launcher-dev` bakes a local build
	// directory into it, producing a launcher that needs no env var and no
	// network at all. A released launcher MUST leave this empty — a dev default
	// leaking into a release build would send every user's launcher looking for
	// a path on the builder's machine.
	DefaultSource = ""
)

type options struct {
	localPort     int
	remotePort    int
	session       string
	noBrowser     bool
	defBrowser    bool
	auth          bool // deprecated no-op; see main
	login         bool
	forceCopy     bool
	arch          string
	tmuxPath      string
	verbose       bool
	showVer       bool
	fresh         bool
	adoptOnly     bool
	forceSSH      bool
	noUpdateCheck bool
	trafficEvery  time.Duration
	trafficLog    bool

	webtmuxVersion string
	webtmuxSource  string
	webtmuxBinary  string

	target   string
	tmuxArgs []string

	// platformHint is filled in from the probe before the source is resolved.
	// The "beside the launcher" fallback needs to know which asset name to look
	// for, and that is not known until the target has been probed.
	platformHint string
}

func usage(fs *flag.FlagSet) func() {
	return func() {
		fmt.Fprintf(fs.Output(), "usage: webtmux-launch [flags] [<ssh-target>] [-- tmux args…]\n\n")
		fmt.Fprint(fs.Output(), `<ssh-target> is passed to ssh exactly as typed — anything ssh accepts works:

  linuxbox                         a host, or a ~/.ssh/config alias
  you@203.0.113.10                 user@host, port 22
  ssh://you@203.0.113.10:38242     another SSH port (an ssh:// URL)
  ssh://you@[2001:db8::5]:38242    IPv6 with a port

user@host:port does NOT work: ssh reads it as a host named "host:port". For a
port, use the ssh:// form or put Port in ~/.ssh/config, which is also where a
jump host (ProxyJump), a key file or any other ssh option belongs.

With no target, or one that is this machine — localhost, 127.0.0.1, ::1 or one
of its own addresses — webtmux runs here directly, with no SSH (--ssh to ssh
anyway). It still stops when the launcher exits.

On Windows, webtmux cannot run natively, so "this machine" means WSL:

  wsl                              the default WSL distro on this PC
  wsl:Ubuntu-24.04                 a named distro (wsl --list)

`)
		fs.PrintDefaults()
	}
}

func parseArgs(argv []string) (*options, error) {
	o := &options{}
	fs := flag.NewFlagSet("webtmux-launch", flag.ContinueOnError)
	fs.Usage = usage(fs)
	fs.IntVar(&o.localPort, "local-port", 0, "local port for the forward (default: a stable per-target port)")
	fs.IntVar(&o.remotePort, "remote-port", 0, "remote port webtmux listens on (also selects which instance to adopt)")
	fs.StringVar(&o.session, "session", "", "tmux session to attach (default: the only existing session, else \"main\")")
	fs.BoolVar(&o.noBrowser, "no-browser", false, "do not open a browser; print where the one-time login page is instead")
	fs.BoolVar(&o.defBrowser, "default-browser", false, "open the system default browser instead of preferring Google Chrome")
	fs.BoolVar(&o.auth, "auth", false, "no longer needed: the browser is always signed in with a one-time login")
	fs.BoolVar(&o.login, "login", false, "sign a browser in to the webtmux a running launcher started for <ssh-target>, and exit")
	fs.BoolVar(&o.forceCopy, "force-copy", false, "push the binary even if the target already has this build")
	fs.StringVar(&o.arch, "arch", "", "override the probed architecture (uname -m form, e.g. aarch64)")
	fs.StringVar(&o.tmuxPath, "tmux-path", "", "absolute path to tmux on the target (skips the probe's search)")
	fs.BoolVar(&o.verbose, "verbose", false, "echo ssh command lines and say which binary source won")
	fs.BoolVar(&o.showVer, "version", false, "print the launcher version and exit")
	fs.BoolVar(&o.fresh, "fresh", false, "ignore a running webtmux and start our own")
	fs.BoolVar(&o.adoptOnly, "adopt-only", false, "fail rather than starting a webtmux")
	fs.BoolVar(&o.forceSSH, "ssh", false, "connect over SSH even when the target is this machine")
	fs.BoolVar(&o.noUpdateCheck, "no-update-check", false, "do not ask GitHub whether a newer release exists (also $"+noUpdateCheckEnv+")")
	fs.DurationVar(&o.trafficEvery, "traffic-every", defaultTrafficEvery, "over SSH, how often to print the browser's traffic through the tunnel (0: never)")
	fs.BoolVar(&o.trafficLog, "traffic-log", false, "with each traffic line, rewrite ~/.cache/webtmux/logs/traffic-<port>.log on the target: the line's requests, one a line, with what each was for")
	fs.StringVar(&o.webtmuxVersion, "webtmux-version", DefaultWebtmuxVersion, "release version to install, or \"latest\"")
	fs.StringVar(&o.webtmuxSource, "webtmux-source", "", "directory of webtmux-<os>-<arch> builds to deploy from")
	fs.StringVar(&o.webtmuxBinary, "webtmux-binary", "", "deploy this exact binary, whatever it is named")
	if err := fs.Parse(argv); err != nil {
		return nil, err
	}
	if o.showVer {
		return o, nil
	}
	rest := fs.Args()
	// No target means this machine. `--` with nothing before it is the same:
	// `webtmux-launch -- htop` runs htop locally.
	// The flag package swallows a "--" that ends the flags, so it is looked
	// for in argv: if the word before the first non-flag is "--", there is no
	// target and everything after it is the command.
	if n := len(argv) - len(rest); len(rest) > 0 && (n == 0 || argv[n-1] != "--") {
		o.target, rest = rest[0], rest[1:]
	}
	if o.target == "" && o.forceSSH {
		fs.Usage()
		return nil, fmt.Errorf("--ssh needs an ssh target")
	}
	o.tmuxArgs = rest
	if len(o.tmuxArgs) > 0 && o.tmuxArgs[0] == "--" {
		o.tmuxArgs = o.tmuxArgs[1:]
	}
	if o.fresh && o.adoptOnly {
		return nil, fmt.Errorf("--fresh and --adopt-only contradict each other")
	}
	return o, nil
}

func main() {
	o, err := parseArgs(os.Args[1:])
	if err != nil {
		if err != flag.ErrHelp {
			fmt.Fprintln(os.Stderr, "webtmux-launch: "+err.Error())
		}
		os.Exit(2)
	}
	if o.showVer {
		fmt.Println(versionLine())
		return
	}
	// Usage, --help and --version above stay unstamped: they are read, not logged.
	flush := stampOutput()
	// First, so a pasted console says which launcher wrote it, and from where.
	if exe, err := os.Executable(); err == nil {
		fmt.Printf("%s — %s\n", versionLine(), exe)
	} else {
		fmt.Println(versionLine())
	}
	code := runMain(o)
	flush()
	os.Exit(code)
}

// versionLine names this launcher's build and the webtmux it installs.
func versionLine() string {
	return fmt.Sprintf("webtmux-launch %s (webtmux %s)", Version, DefaultWebtmuxVersion)
}

func runMain(o *options) int {
	if o.auth {
		fmt.Println("note: --auth is no longer needed — every launch signs the browser in with a one-time login; ignoring it")
	}
	if o.login {
		if err := loginCommand(o); err != nil {
			fmt.Fprintln(os.Stderr, "webtmux-launch: "+err.Error())
			return 1
		}
		return 0
	}
	// Ctrl-C tears down the child and the mux socket. In launch mode webtmux
	// dies with the connection, which is the point; in adopt mode only our own
	// tunnel goes away.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx, o); err != nil {
		fmt.Fprintln(os.Stderr, "webtmux-launch: "+err.Error())
		return 1
	}
	return 0
}

func run(ctx context.Context, o *options) error {
	// Validate an explicitly configured source BEFORE any SSH. Full resolution
	// has to wait for the probe (the "beside the launcher" fallback needs the
	// target's platform), but a typo'd directory should fail in milliseconds
	// rather than after a round trip.
	if err := validateSourceConfig(o, os.Getenv); err != nil {
		return err
	}
	// Asked now, answered after the probe: the two overlap, so the check
	// normally costs a launch no time at all.
	updates := startUpdateCheck(o, os.Getenv, launcherCacheRoot())

	var ssh *sshRunner
	var cfg *targetConfig
	// On Windows "this machine" cannot be Windows itself (see wsl.go): no
	// target, localhost, or an explicit `wsl[:<distro>]` all mean WSL.
	distro, isWSL := parseWSLTarget(runtime.GOOS, o.target)
	if runtime.GOOS == "windows" && !o.forceSSH && !isWSL && isLocalTarget(o.target) {
		isWSL = true
	}
	if isWSL {
		if _, err := wslExe(); err != nil {
			return nativeWindowsError()
		}
		if o.localPort > 0 && o.remotePort > 0 && o.localPort != o.remotePort {
			return fmt.Errorf("WSL forwards webtmux's own port to Windows, so --local-port %d and --remote-port %d cannot differ",
				o.localPort, o.remotePort)
		}
		ssh = newWSLRunner(distro, o.verbose)
		o.target = ssh.target
		cfg = loadTargetConfig("@" + ssh.target)
		// local: no tunnel, so webtmux listens on TCP, which WSL forwards.
		cfg.host, cfg.local = ssh.target, true
		fmt.Printf("target: WSL on this PC (%s) — no SSH; webtmux runs in the distro, its port forwarded to Windows by WSL\n", o.target)
	} else if !o.forceSSH && isLocalTarget(o.target) {
		if o.localPort > 0 && o.remotePort > 0 && o.localPort != o.remotePort {
			return fmt.Errorf("on this machine webtmux listens on the browser's port itself, so --local-port %d and --remote-port %d cannot differ",
				o.localPort, o.remotePort)
		}
		ssh = newLocalRunner(o.verbose)
		if o.target == "" {
			o.target = "localhost"
		}
		cfg = loadTargetConfig(localConfigKey)
		cfg.host, cfg.local = localName(), true
		fmt.Printf("target: this machine (%s) — no SSH; webtmux runs here directly\n", o.target)
	} else {
		if err := requireSSH(); err != nil {
			return err
		}
		ssh = newSSHRunner(o.target, o.verbose)
		cfg = loadTargetConfig(o.target)
		cfg.host = targetHost(o.target)
	}
	// Close the setup mux on exit rather than leaving it to ControlPersist.
	defer ssh.Shutdown(context.Background())
	ui := consoleUI{defaultBrowser: o.defBrowser}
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

	p, err := runProbe(ctx, ssh, o.arch, o.tmuxPath)
	if err != nil {
		return err
	}
	o.platformHint = p.Platform
	for _, line := range updates() {
		fmt.Fprintln(out, line)
	}
	if o.verbose {
		fmt.Fprintf(out, "target: %s %s (%s), tmux %s, home %s\n", p.OS, p.Arch, p.Platform,
			strings.TrimPrefix(p.TmuxVer, "tmux "), p.Home)
	}
	localOverride := o.localPort
	if ssh.Local() && localOverride == 0 {
		localOverride = o.remotePort
	}
	portNote, err := cfg.ensure(localOverride)
	if err != nil {
		return err
	}

	// --- steps 1 and 2: an already-running webtmux wins, and several means ask.
	//
	// Adoption is triggered purely by "an instance is already running" — never
	// by detecting a durability problem, which is orthogonal and only changes
	// what gets reported.
	if !o.fresh {
		adopted, err := pickInstance(adoptable(p.Instances, o.verbose, out), o.remotePort, ui)
		if err != nil {
			return err
		}
		if adopted != nil {
			return adopt(ctx, o, ssh, ui, p, cfg, adopted)
		}
	}
	if o.adoptOnly {
		return fmt.Errorf("no webtmux is running on %s and --adopt-only was given", o.target)
	}

	// --- step 3: nothing running, so decide which tmux session to attach to.
	session, existed, why := pickSession(o.session, p)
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
		// One port: the one webtmux listens on IS the browser's.
		cfg.useRemotePort(cfg.LocalPort)
	case o.remotePort > 0:
		cfg.useRemotePort(o.remotePort)
	case portNote != "":
		fmt.Fprintln(out, portNote)
	}
	cfg.setSession(session)
	return launch(ctx, o, ssh, ui, p, cfg, session)
}

// resolveBinary is step 4: what should the remote command actually exec?
//
// Reusing a webtmux already on the target is checked FIRST because it is both
// the cheapest outcome (no transfer, no download, no local read) and the one the
// user is most likely to have arranged deliberately by installing webtmux there.
// It is gated on the version matching what this launcher expects — an unknown
// build is not a saving, it is a debugging session six months from now.
func resolveBinary(ctx context.Context, o *options, ssh Transport, ui UI, p *probe) (*deployment, error) {
	out := ui.Out()
	if !o.forceCopy && p.WebtmuxPath != "" && webtmuxVersionMatches(p.WebtmuxVer, o.webtmuxVersion) {
		dep := planDeploy(p, "")
		dep.SkipBinary = true
		dep.BinaryPath = p.WebtmuxPath
		fmt.Fprintf(out, "using the webtmux already on %s: %s (%s)\n", ssh.Where(), p.WebtmuxPath, versionToken(p.WebtmuxVer))
		return dep, nil
	}
	if p.WebtmuxPath != "" && o.verbose {
		fmt.Fprintf(out, "target has %s (%s), which is not %s — fetching the expected build\n",
			p.WebtmuxPath, versionToken(p.WebtmuxVer), o.webtmuxVersion)
	}

	src, why, err := resolveSource(o, os.Getenv, launcherCacheRoot())
	if err != nil {
		return nil, err
	}
	if o.verbose {
		fmt.Fprintf(out, "binary source: %s selected by %s\n", src.Kind(), why)
	}
	digest, err := src.Digest(p.Platform)
	if err != nil {
		return nil, err
	}
	fmt.Fprintln(out, sourceLine(src, p.Platform, digest))
	if w := staleSourceWarning(src, p.Platform); w != "" {
		fmt.Fprintln(out, w)
	}
	// --webtmux-binary cannot check the file matches the target's platform, so
	// a mismatch would surface as a bare "Exec format error" after a full
	// transfer. Catch it locally, naming both architectures.
	if fs, ok := src.(*fileSource); ok {
		if err := checkBinaryArch(fs.file, p.Platform); err != nil {
			return nil, err
		}
	}

	dep := planDeploy(p, digest)
	err = dep.run(ctx, ssh, p, src, o.forceCopy, ui.Err())
	var rep *republishedError
	if errors.As(err, &rep) {
		fmt.Fprintln(out, rep.Error())
		dir := rep.src.cacheDir
		ok, askErr := ui.Confirm(
			fmt.Sprintf("Trust the release as GitHub serves it now, and replace the cached copy in %s?", dir),
			fmt.Sprintf("not trusted (no terminal to ask). To accept the release as it is now:\n  rm -rf %s\nand re-run.", dir))
		if askErr != nil {
			return nil, askErr
		}
		if !ok {
			return nil, fmt.Errorf("not trusted; nothing was installed. To accept it later: rm -rf %s and re-run", dir)
		}
		if err := rep.trust(); err != nil {
			return nil, fmt.Errorf("updating %s: %v", dir, err)
		}
		if digest, err = src.Digest(p.Platform); err != nil {
			return nil, err
		}
		fmt.Fprintf(out, "updated %s; now installing %s\n", dir, short12(digest))
		dep = planDeploy(p, digest)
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
// seen webtmux — no config, no pre-deployed binary, no systemd unit.
func launch(ctx context.Context, o *options, ssh Transport, ui UI, p *probe, cfg *targetConfig, session string) error {
	out := ui.Out()
	dep, err := resolveBinary(ctx, o, ssh, ui, p)
	if err != nil {
		return err
	}

	// Base session creation is its own one-shot command, run BEFORE webtmux
	// starts, so the session's durability never depends on anything the
	// supervised process does.
	if _, errOut, err := ssh.Run(ctx, dep.setupCommand(p.TmuxPath, session)); err != nil {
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
		url:          cfg.url(),
		out:          out,
		noBrowser:    o.noBrowser,
		trafficEvery: trafficSetting(o.trafficEvery),
		remoteCmd: func() string {
			return remoteCommand(dep, cfg, session, p.TmuxPath, o)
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
			fmt.Fprintf(out, "\nthe target did not forward to webtmux's Unix socket (sshd AllowStreamLocalForwarding?);\n"+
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
	}
	if err := cfg.save(); err != nil {
		fmt.Fprintf(ui.Err(), "warning: could not persist ports for %s: %v\n", o.target, err)
	}
	logPath := dep.logPath(cfg.RemotePort)
	fmt.Fprintf(out, "run: %s\n", displayCommand(dep, cfg, o))
	if ssh.Local() {
		fmt.Fprintf(out, "     started by this launcher and stopped when it exits — tmux and its sessions keep running\n")
		fmt.Fprintf(out, "     webtmux's log on this machine: %s\n", logPath)
		fmt.Fprintln(out, directLine(cfg.LocalPort, "if it stops answering, the launcher starts webtmux again"))
	} else {
		fmt.Fprintf(out, "     started by this launcher over SSH and stopped when it exits — tmux and its sessions keep running\n")
		fmt.Fprintf(out, "     webtmux's log on the target: %s\n", logPath)
		fmt.Fprintln(out, tunnelLine(cfg.LocalPort, cfg.forwardTo(dep), "if it drops, the launcher reconnects and starts webtmux again"))
	}
	fmt.Fprintf(out, "url: %s\n", cfg.url())
	fmt.Fprintf(out, "sign-in: a one-time login (valid %v) opens with the browser; the session then lasts %d days.\n"+
		"         Another browser, or later: webtmux-launch --login %s\n",
		launchauth.LoginTTL, int(launchauth.SessionTTL.Hours()/24), loginTargetArg(o))
	sup.setTrafficLog(o.trafficLog)
	return sup.run(ctx)
}

// remoteCommand is the supervised child: one ssh invocation carrying both the
// forward and the remote process.
//
// It runs the ATTACH SCRIPT, not tmux directly (split-view depends on the
// wrapper), and exports WEBTMUX_SESSION — without which
// server.detectTmuxSession() falls back to the literal "0", because it parses
// -s/-t out of argv only when the command IS tmux, and a wrapper hides them.
// The sidebar would then target a session that does not exist.
//
// WEBTMUX_SOCKET is deliberately left unset: empty means tmux's default socket,
// which is what a native install wants.
//
// --pass-headers is NOT passed. The server injects the Webtmux-Session header
// itself (server/handlers.go), creating the header map when absent, so the
// split-view channel works without it; the flag gates only client-supplied
// request headers.
//
// The sign-in key is the first line of the command's stdin (the supervisor
// writes it; see stdinLine), read by the shell builtin into a variable and
// handed to webtmux in its environment. It is never in this string: sshd runs
// the string as `sh -c <string>`, so anything in it — an environment
// assignment included — is in `ps` for every user on the target.
func remoteCommand(dep *deployment, cfg *targetConfig, session string, tmuxPath string, o *options) string {
	var b strings.Builder
	// Put tmux's directory on PATH rather than threading its absolute path
	// through. The attach script calls bare `tmux`, and so does webtmux's own
	// layout controller (pkg/tmux: exec.Command("tmux", …)) — and the remote
	// command runs in a non-interactive shell whose PATH never saw the user's rc
	// files. One PATH prefix fixes both without either of them knowing.
	if dir := path.Dir(tmuxPath); tmuxPath != "" && dir != "." && dir != "/" {
		fmt.Fprintf(&b, "PATH=%s:$PATH ", shellQuote(dir))
	}
	fmt.Fprintf(&b, "WEBTMUX_SESSION=%s %s=\"$wtk\" ", shellQuote(session), launchauth.EnvVar)
	b.WriteString(strings.Join(quoteAll(webtmuxArgs(dep, cfg, o)), " "))
	prelude := "IFS= read -r wtk || exit 1; "
	if sock := cfg.socketPath(dep); sock != "" {
		dir := shellQuote(path.Dir(sock))
		prelude += "mkdir -p " + dir + " && chmod 700 " + dir + " || exit 1; "
	}
	return prelude + tieToConnection(b.String(), dep.logPath(cfg.RemotePort), launchRun)
}

// webtmuxArgs is the webtmux invocation: the binary, its flags, the attach
// script and the user's trailing tmux arguments.
func webtmuxArgs(dep *deployment, cfg *targetConfig, o *options) []string {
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
		out[i] = shellQuote(a)
	}
	return out
}

// launchRun names this launcher process to the webtmux instances it starts, so a
// reconnect can tell its own leftover from anyone else's — see tieToConnection.
var launchRun = newLaunchRun()

func newLaunchRun() string {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("p%d", os.Getpid())
	}
	return hex.EncodeToString(b[:])
}

// displayCommand is the webtmux invocation as the user should read it: the
// binary and its arguments, without the environment plumbing and the
// connection-tying wrapper around it. There is no credential in it to hide.
func displayCommand(dep *deployment, cfg *targetConfig, o *options) string {
	return strings.Join(webtmuxArgs(dep, cfg, o), " ")
}

// loginTargetArg is how to name this target to --login.
func loginTargetArg(o *options) string {
	if o.target == "localhost" && !o.forceSSH {
		return "(no target)"
	}
	return shellQuote(o.target)
}

// tunnelLine says how the browser reaches webtmux and what keeps that working.
func tunnelLine(local int, remote string, onDrop string) string {
	return fmt.Sprintf("tunnel: 127.0.0.1:%d on this machine -> %s on the target, over its own SSH connection;\n"+
		"        checked every %ds — %s", local, remote, int(defaultHealthEvery.Seconds()), onDrop)
}

// directLine is tunnelLine for local mode, where the browser needs no tunnel.
func directLine(port int, onDrop string) string {
	return fmt.Sprintf("tunnel: none — the browser connects to 127.0.0.1:%d on this machine directly;\n"+
		"        checked every %ds — %s", port, int(defaultHealthEvery.Seconds()), onDrop)
}

// tieToConnection is what actually makes webtmux disposable.
//
// The obvious `ssh host 'exec webtmux …'` does NOT die with the connection: for
// a session with no tty, sshd does not SIGHUP the remote command when the
// client goes away — it only closes the channel. The remote webtmux would then
// outlive every launcher exit, hold the remote port (so the next connection
// cannot bind it), and defeat the entire disposable design. The symptom is
// nasty precisely because it looks fine: the first launch works, and only the
// reconnect fails.
//
// So the remote side watches its own stdin instead. The launcher hands ssh a
// pipe it holds open and never writes to (see supervisor.run); stdin EOF
// therefore means "the launcher is gone" — including when it was SIGKILLed and
// could run no cleanup — and the wrapper kills webtmux. The reverse direction
// matters too: if webtmux exits on its own (a port collision, say), `wait`
// returns and the whole command exits with its status rather than blocking on
// the reader forever.
// The `exec 3<&0` is load-bearing and non-obvious: POSIX says a shell with job
// control disabled — which is every non-interactive remote shell — reassigns an
// asynchronous list's stdin to /dev/null. Without saving the channel to fd 3
// first, the backgrounded reader would read EOF from /dev/null instantly and
// kill webtmux the moment it started. Backgrounding webtmux itself gets the same
// /dev/null treatment, which is what we want for it.
//
// webtmux's own output goes to logPath on the target, not back over the
// connection: it logs every request, which buried the launcher's own lines in
// the console. When it exits non-zero the log's tail is replayed on stderr, so a
// startup failure still reaches the user — and the supervisor's port-collision
// check, which reads that stderr, still sees "address already in use".
//
// The stdin watcher has a blind spot: after a network switch the old connection
// is not closed, just unreachable, and sshd (with its default ClientAliveInterval
// of 0) keeps that session — and so the webtmux inside it — alive indefinitely,
// holding the port. The reconnect's webtmux then fails to bind, while the browser
// briefly reaches the OLD one through the new tunnel: a gear flickering blue and
// red until the collision retry moves to another port. So each start records
// "<run> <pid>" beside the log, and a later start from the SAME launcher run
// kills the pid it finds there first. Only the same run: that webtmux is
// certainly an orphan, because this launcher killed the ssh that owned it before
// reconnecting. Anyone else's webtmux — another launcher, another machine — is
// never touched; the args check guards against a recycled pid.
//
// The log is made private (0600, in a 0700 directory) before webtmux writes
// to it: the shell's redirect would otherwise create it under the default
// umask, world-readable, and a log is where request paths and addresses go.
func tieToConnection(cmd, logPath, run string) string {
	log := shellQuote(logPath)
	dir := shellQuote(path.Dir(logPath))
	pid := shellQuote(strings.TrimSuffix(logPath, ".log") + ".pid")
	reap := "if [ -f " + pid + " ]; then read or op < " + pid + "; " +
		"if [ \"$or\" = " + shellQuote(run) + " ] && ps -p \"$op\" -o args= 2>/dev/null | grep -q -- --url-path; then " +
		"kill -TERM \"$op\" 2>/dev/null; i=0; while kill -0 \"$op\" 2>/dev/null && [ $i -lt 30 ]; do sleep 0.1; i=$((i+1)); done; " +
		"kill -KILL \"$op\" 2>/dev/null; fi; fi; "
	return "mkdir -p " + dir + "; chmod 700 " + dir + "; : >>" + log + "; chmod 600 " + log + "; " + reap +
		"exec 3<&0; { " + cmd + " >" + log + " 2>&1 & } ; p=$!; " +
		"echo " + shellQuote(run) + " $p > " + pid + "; " +
		"{ cat <&3 >/dev/null; kill -TERM $p 2>/dev/null; } & r=$!; " +
		"wait $p; ec=$?; kill $r 2>/dev/null; " +
		"[ $ec -eq 0 ] || [ $ec -eq 143 ] || tail -n 20 " + log + " >&2; exit $ec"
}

// adopt connects to the webtmux that is already running. It skips deploy,
// session creation and launch entirely — the launcher's whole job becomes the
// tunnel plus the browser, and teardown removes only our own tunnel. Getting
// that backwards would destroy the very persistence the user set up.
func adopt(ctx context.Context, o *options, ssh Transport, ui UI, p *probe, cfg *targetConfig, inst *instance) error {
	out := ui.Out()
	for _, line := range inst.report(ssh.Local()) {
		fmt.Fprintln(out, line)
	}
	for _, line := range compareRunningBuild(o, p, inst, ssh.Where()) {
		fmt.Fprintln(out, line)
	}

	if inst.Port == 0 {
		return fmt.Errorf("could not read the running webtmux's port from /proc/%d/cmdline\n(use --fresh to start our own)", inst.PID)
	}
	// The tunnel aims at the ADOPTED instance's port, for this run only. It is
	// not written to cfg: RemotePort is the port the launcher's own webtmux
	// uses, and saving an adopted one made the next launch start webtmux on,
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
	fmt.Fprintf(out, "run: nothing started — using the webtmux already running (pid %d), which keeps running after the launcher exits\n", inst.PID)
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
		trafficEvery: trafficSetting(o.trafficEvery),
		// nil remoteCmd => a bare `ssh -N -L …` forward on the tunnel's own
		// connection. The adopted webtmux is the user's long-lived process and
		// must outlive us, so nothing runs on the remote side at all.
		remoteCmd: nil,
	}
	if sup.noBrowser && inst.needsCredential() && !inst.credentialRecoverable() {
		fmt.Fprintln(out, "not opening a browser: that instance wants a password we cannot recover, and the URL would just 401")
	}
	sup.setTrafficLog(o.trafficLog)
	return sup.run(ctx)
}

// compareRunningBuild says nothing when the adopted webtmux is the build this
// launcher would have started, and otherwise names both — the running one
// always with a date. It is BEST EFFORT and never blocks adoption: adopting is
// the cheap path, and a release that cannot be reached is no reason to fail on
// the way to a process that is already running perfectly well.
//
// The same binary (by sha, against the configured source) is a match outright;
// that is the only test a local build directory allows. For a release, the
// version stamps decide (sameBuild), which needs no network at all.
func compareRunningBuild(o *options, p *probe, inst *instance, where string) []string {
	src, _, srcErr := resolveSource(o, os.Getenv, launcherCacheRoot())
	digest := ""
	if srcErr == nil {
		digest, _ = src.Digest(p.Platform)
	}
	if digest != "" && inst.ExeSHA == digest {
		return nil
	}
	var wanted string
	sameTag := false
	switch s := src.(type) {
	case *releaseSource:
		want, ok := wantedBuild(s.version)
		if !ok {
			return nil // "latest" names no particular build to compare with
		}
		if sameBuild(want, inst.Build) {
			return nil
		}
		sameTag = isTag(want.Version) && want.Version == inst.Build.Version
		wanted = "webtmux " + want.name(sameTag)
	case nil:
		return nil
	default:
		wanted = "the webtmux at " + src.Location(p.Platform)
		if digest != "" {
			wanted += " (sha " + short12(digest) + ")"
		}
	}
	var released time.Time
	if inst.Build.Built.IsZero() && isTag(inst.Build.Version) {
		released = releaseDate(launcherCacheRoot(), inst.Build.Version)
	}
	return versionMismatchNote(wanted, runningLine(inst.Build, sameTag, released, inst.ExeMTime), inst, where)
}

// login signs a browser in to the webtmux a running launcher started, with
// the key saved under key; what names the target in messages.
func login(o *options, key, what string, ui UI) error {
	cfg := loadTargetConfig(key)
	if _, err := launchauth.ParseKey(cfg.AuthKey); err != nil || cfg.LocalPort == 0 || cfg.URLPath == "" {
		return fmt.Errorf("no saved sign-in key for %s in %s — start it with webtmux-launch first", what, cfg.path)
	}
	fmt.Fprintf(ui.Out(), "url: http://127.0.0.1:%d%s\n", cfg.LocalPort, cfg.urlPath())
	return ui.SignIn(cfg.signInRequest(o.noBrowser, true))
}

// launcherCacheRoot holds downloaded releases and cached GitHub answers.
func launcherCacheRoot() string { return filepath.Join(homeDir(), ".cache", "webtmux-launch") }

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
