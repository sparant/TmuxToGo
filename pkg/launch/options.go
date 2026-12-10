package launch

// The launcher's options: the flag set, defined once, and the build stamps
// that set its defaults.

import (
	"flag"
	"fmt"
	"io"
	"time"
)

// The build stamps: what this launcher is, where it installs tmuxtogo from and
// which tmuxtogo it wants. The command-line launcher bakes its own with
// -ldflags -X main.… and copies them here before anything runs, so it is
// self-describing and needs no config file to work. They are read, never
// written, by this package.
var (
	// Version is the launcher's own version ("dev", or its release tag).
	Version = "dev"
	// RepoOwner and RepoName name the GitHub repository releases come from;
	// an empty owner means no release source at all.
	RepoOwner = ""
	RepoName  = "tmuxtogo"
	// DefaultTmuxToGoVersion is the tmuxtogo release installed by default.
	DefaultTmuxToGoVersion = "v0.1.0"
	// DefaultTmuxToGoCommit is DefaultTmuxToGoVersion's commit, so a running
	// build that reports no tag — a container's "local" build of that very
	// commit — can still be recognised as the one this launcher wants.
	DefaultTmuxToGoCommit = ""
	// DefaultSource is the local-development seam. Empty (the release build)
	// means "fetch from GitHub"; `make launcher-dev` bakes a local build
	// directory into it, producing a launcher that needs no env var and no
	// network at all. A released launcher MUST leave this empty — a dev default
	// leaking into a release build would send every user's launcher looking for
	// a path on the builder's machine.
	DefaultSource = ""
)

// Options is a parsed command line (see ParseArgs).
type Options struct {
	localPort     int
	remotePort    int
	session       string
	noBrowser     bool
	defBrowser    bool
	auth          bool // deprecated no-op; see AuthGiven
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
	integrations  string // "" (not given), "ask" or "off"

	tmuxToGoVersion string
	tmuxToGoSource  string
	tmuxToGoBinary  string
	tmuxToGoBundle  string

	target   string
	tmuxArgs []string

	// platformHint is filled in from the probe before the source is resolved.
	// The "beside the launcher" fallback needs to know which asset name to look
	// for, and that is not known until the target has been probed.
	platformHint string
}

func usage(fs *flag.FlagSet) func() {
	return func() {
		fmt.Fprintf(fs.Output(), "usage: tmuxtogo-launch [flags] [<ssh-target>] [-- tmux args…]\n       tmuxtogo-launch integrations <status|apply|update|remove> [--host <ssh-target>] …\n\n")
		fmt.Fprint(fs.Output(), `<ssh-target> is passed to ssh exactly as typed — anything ssh accepts works:

  linuxbox                         a host, or a ~/.ssh/config alias
  you@203.0.113.10                 user@host, port 22
  ssh://you@203.0.113.10:38242     another SSH port (an ssh:// URL)
  ssh://you@[2001:db8::5]:38242    IPv6 with a port

user@host:port does NOT work: ssh reads it as a host named "host:port". For a
port, use the ssh:// form or put Port in ~/.ssh/config, which is also where a
jump host (ProxyJump), a key file or any other ssh option belongs.

With no target, or one that is this machine — localhost, 127.0.0.1, ::1 or one
of its own addresses — tmuxtogo runs here directly, with no SSH (--ssh to ssh
anyway). It still stops when the launcher exits.

On Windows, tmuxtogo cannot run natively, so "this machine" means WSL:

  wsl                              the default WSL distro on this PC
  wsl:Ubuntu-24.04                 a named distro (wsl --list)

`)
		fs.PrintDefaults()
	}
}

// ParseArgs parses the launcher's command line (without the program name).
// Usage and flag errors are printed to output, nil meaning the flag package's
// default (standard error); the error is returned as well, flag.ErrHelp for
// -h/--help.
func ParseArgs(argv []string, output io.Writer) (*Options, error) {
	o := &Options{}
	fs := flag.NewFlagSet("tmuxtogo-launch", flag.ContinueOnError)
	fs.SetOutput(output)
	fs.Usage = usage(fs)
	fs.IntVar(&o.localPort, "local-port", 0, "local port for the forward (default: a stable per-target port)")
	fs.IntVar(&o.remotePort, "remote-port", 0, "remote port tmuxtogo listens on (also selects which instance to adopt)")
	fs.StringVar(&o.session, "session", "", "tmux session to attach (default: the only existing session, else \"main\")")
	fs.BoolVar(&o.noBrowser, "no-browser", false, "do not open a browser; print where the one-time login page is instead")
	fs.BoolVar(&o.defBrowser, "default-browser", false, "open the system default browser instead of preferring Google Chrome")
	fs.BoolVar(&o.auth, "auth", false, "no longer needed: the browser is always signed in with a one-time login")
	fs.BoolVar(&o.login, "login", false, "sign a browser in to the tmuxtogo a running launcher started for <ssh-target>, and exit")
	fs.BoolVar(&o.forceCopy, "force-copy", false, "push the binary even if the target already has this build")
	fs.StringVar(&o.arch, "arch", "", "override the probed architecture (uname -m form, e.g. aarch64)")
	fs.StringVar(&o.tmuxPath, "tmux-path", "", "absolute path to tmux on the target (skips the probe's search)")
	fs.BoolVar(&o.verbose, "verbose", false, "echo ssh command lines and say which binary source won")
	fs.BoolVar(&o.showVer, "version", false, "print the launcher version and exit")
	fs.BoolVar(&o.fresh, "fresh", false, "ignore a running tmuxtogo and start our own")
	fs.BoolVar(&o.adoptOnly, "adopt-only", false, "fail rather than starting a tmuxtogo")
	fs.BoolVar(&o.forceSSH, "ssh", false, "connect over SSH even when the target is this machine")
	fs.BoolVar(&o.noUpdateCheck, "no-update-check", false, "do not ask GitHub whether a newer release exists (also $"+noUpdateCheckEnv+")")
	fs.DurationVar(&o.trafficEvery, "traffic-every", defaultTrafficEvery, "over SSH, how often to print the browser's traffic through the tunnel (0: never)")
	fs.BoolVar(&o.trafficLog, "traffic-log", false, "with each traffic line, rewrite ~/.cache/tmuxtogo/logs/traffic-<port>.log on the target: the line's requests, one a line, with what each was for")
	fs.StringVar(&o.integrations, "integrations", "", "stoplight integrations at launch: ask (offer to set up a machine that lacks them; the default) or off (also \"integrations\" in ~/.config/tmuxtogo-launch/launcher.json); see 'tmuxtogo-launch integrations'")
	fs.StringVar(&o.tmuxToGoVersion, "tmuxtogo-version", DefaultTmuxToGoVersion, "release version to install, or \"latest\"")
	fs.StringVar(&o.tmuxToGoSource, "tmuxtogo-source", "", "directory of tmuxtogo-<os>-<arch> builds to deploy from")
	fs.StringVar(&o.tmuxToGoBinary, "tmuxtogo-binary", "", "deploy this exact binary, whatever it is named")
	fs.StringVar(&o.tmuxToGoBundle, "tmuxtogo-bundle", "", "directory of gzipped builds with a manifest.json (shipped with an app): used for a target it has a build for, the release otherwise")
	if err := fs.Parse(argv); err != nil {
		return nil, err
	}
	if o.showVer {
		return o, nil
	}
	rest := fs.Args()
	// No target means this machine. `--` with nothing before it is the same:
	// `tmuxtogo-launch -- htop` runs htop locally.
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
	if o.integrations != "" && o.integrations != "ask" && o.integrations != "off" {
		return nil, fmt.Errorf("--integrations must be ask or off, not %q", o.integrations)
	}
	if o.fresh && o.adoptOnly {
		return nil, fmt.Errorf("--fresh and --adopt-only contradict each other")
	}
	return o, nil
}

// The few options a front-end needs to read (and the target, to settle).

// ShowVersion is --version.
func (o *Options) ShowVersion() bool { return o.showVer }

// AuthGiven is the deprecated --auth, which no longer does anything.
func (o *Options) AuthGiven() bool { return o.auth }

// LoginOnly is --login: sign a browser in (Login) instead of launching (Run).
func (o *Options) LoginOnly() bool { return o.login }

// Target is the target as given; "" means this machine.
func (o *Options) Target() string { return o.target }

// SetTarget replaces the target with the name the front-end settled on
// (e.g. "localhost" for none); messages name the target by it.
func (o *Options) SetTarget(target string) { o.target = target }

// ForceSSH is --ssh: connect over SSH even when the target is this machine.
func (o *Options) ForceSSH() bool { return o.forceSSH }

// LocalPort and RemotePort are --local-port and --remote-port, 0 when unset.
func (o *Options) LocalPort() int  { return o.localPort }
func (o *Options) RemotePort() int { return o.remotePort }

// Integrations is --integrations: "ask", "off", or "" when not given.
func (o *Options) Integrations() string { return o.integrations }

// Verbose is --verbose.
func (o *Options) Verbose() bool { return o.verbose }

// NoBrowser is --no-browser; DefaultBrowser is --default-browser.
func (o *Options) NoBrowser() bool      { return o.noBrowser }
func (o *Options) DefaultBrowser() bool { return o.defBrowser }
