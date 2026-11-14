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
	"flag"
	"fmt"
	"os"
	"os/signal"
	"runtime"
	"syscall"
)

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
	return Run(ctx, o, Deps{
		UI:      consoleUI{defaultBrowser: o.defBrowser},
		Env:     consoleEnv(),
		Connect: func(d *Deps) error { return chooseTransport(o, d) },
	})
}

// chooseTransport decides how to reach o's target: the system ssh, or with no
// SSH at all this machine or (on Windows) WSL.
func chooseTransport(o *options, d *Deps) error {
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
		ssh := newWSLRunner(distro, o.verbose)
		o.target = ssh.target
		// No tunnel: webtmux listens on TCP, which WSL forwards.
		d.Transport, d.ConfigKey, d.Host = ssh, "@"+ssh.target, ssh.target
		fmt.Printf("target: WSL on this PC (%s) — no SSH; webtmux runs in the distro, its port forwarded to Windows by WSL\n", o.target)
	} else if !o.forceSSH && isLocalTarget(o.target) {
		if o.localPort > 0 && o.remotePort > 0 && o.localPort != o.remotePort {
			return fmt.Errorf("on this machine webtmux listens on the browser's port itself, so --local-port %d and --remote-port %d cannot differ",
				o.localPort, o.remotePort)
		}
		ssh := newLocalRunner(o.verbose)
		if o.target == "" {
			o.target = "localhost"
		}
		d.Transport, d.ConfigKey, d.Host = ssh, localConfigKey, localName()
		fmt.Printf("target: this machine (%s) — no SSH; webtmux runs here directly\n", o.target)
	} else {
		if err := requireSSH(); err != nil {
			return err
		}
		d.Transport = newSSHRunner(o.target, o.verbose)
	}
	return nil
}
