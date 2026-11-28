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
	"bufio"
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"runtime"
	"syscall"

	"webtmux/pkg/integrations"
	"webtmux/pkg/launch"
)

// Baked at build time with -ldflags -X main.…, so the launcher is
// self-describing and needs no config file to work. main hands them to the
// launch package before anything else; see pkg/launch for what each means.
// A released launcher MUST leave DefaultSource empty.
var (
	Version               = "dev"
	RepoOwner             = ""
	RepoName              = "webtmux"
	DefaultWebtmuxVersion = "v0.1.0"
	DefaultWebtmuxCommit  = ""
	DefaultSource         = ""
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "integrations" {
		os.Exit(integrationsCommand(os.Args[2:]))
	}
	launch.Version, launch.RepoOwner, launch.RepoName = Version, RepoOwner, RepoName
	launch.DefaultWebtmuxVersion, launch.DefaultWebtmuxCommit, launch.DefaultSource =
		DefaultWebtmuxVersion, DefaultWebtmuxCommit, DefaultSource
	o, err := launch.ParseArgs(os.Args[1:], os.Stderr)
	if err != nil {
		if err != flag.ErrHelp {
			fmt.Fprintln(os.Stderr, "webtmux-launch: "+err.Error())
		}
		os.Exit(2)
	}
	if o.ShowVersion() {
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

func runMain(o *launch.Options) int {
	if o.AuthGiven() {
		fmt.Println("note: --auth is no longer needed — every launch signs the browser in with a one-time login; ignoring it")
	}
	if o.LoginOnly() {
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

func run(ctx context.Context, o *launch.Options) error {
	mode := integrationsMode(o.Integrations(), configDir())
	return launch.Run(ctx, o, launch.Deps{
		AfterProbe: func(ctx context.Context, t launch.Transport) {
			ui := integrationsUI{Out: os.Stdout, Err: os.Stderr, In: bufio.NewReader(os.Stdin),
				Interactive: stdinIsTerminal(), Answered: answeredPrompt}
			launchPrompt(ctx, integrations.Default, t, ui, mode, "webtmux-launch "+Version)
		},
		UI:      consoleUI{defaultBrowser: o.DefaultBrowser()},
		Env:     consoleEnv(),
		Connect: func(d *launch.Deps) error { return chooseTransport(o, d) },
		// The advice names this command and its flags.
		Advise: launch.CommandLineAdvice,
		// The browser page joins the connection ladder as rung 4 through the
		// launcher socket (README § Launcher socket).
		PageSockets: true,
	})
}

// chooseTransport decides how to reach o's target: the system ssh, or with no
// SSH at all this machine or (on Windows) WSL.
func chooseTransport(o *launch.Options, d *launch.Deps) error {
	// On Windows "this machine" cannot be Windows itself (see wsl.go): no
	// target, localhost, or an explicit `wsl[:<distro>]` all mean WSL.
	distro, isWSL := parseWSLTarget(runtime.GOOS, o.Target())
	if runtime.GOOS == "windows" && !o.ForceSSH() && !isWSL && isLocalTarget(o.Target()) {
		isWSL = true
	}
	if isWSL {
		if _, err := wslExe(); err != nil {
			return nativeWindowsError()
		}
		if o.LocalPort() > 0 && o.RemotePort() > 0 && o.LocalPort() != o.RemotePort() {
			return fmt.Errorf("WSL forwards webtmux's own port to Windows, so --local-port %d and --remote-port %d cannot differ",
				o.LocalPort(), o.RemotePort())
		}
		ssh := newWSLRunner(distro, o.Verbose())
		o.SetTarget(ssh.target)
		// No tunnel: webtmux listens on TCP, which WSL forwards.
		d.Transport, d.ConfigKey, d.Host = ssh, "@"+ssh.target, ssh.target
		fmt.Printf("target: WSL on this PC (%s) — no SSH; webtmux runs in the distro, its port forwarded to Windows by WSL\n", o.Target())
	} else if !o.ForceSSH() && isLocalTarget(o.Target()) {
		if o.LocalPort() > 0 && o.RemotePort() > 0 && o.LocalPort() != o.RemotePort() {
			return fmt.Errorf("on this machine webtmux listens on the browser's port itself, so --local-port %d and --remote-port %d cannot differ",
				o.LocalPort(), o.RemotePort())
		}
		ssh := newLocalRunner(o.Verbose())
		if o.Target() == "" {
			o.SetTarget("localhost")
		}
		d.Transport, d.ConfigKey, d.Host = ssh, localConfigKey, localName()
		fmt.Printf("target: this machine (%s) — no SSH; webtmux runs here directly\n", o.Target())
	} else {
		if err := requireSSH(); err != nil {
			return err
		}
		d.Transport = newSSHRunner(o.Target(), o.Verbose())
	}
	return nil
}
