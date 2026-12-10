package launch

// Installing tmux on the target, for the "no tmux found" failure. The command
// comes from the same detection as tmuxInstallHint (uname -s and the
// /etc/os-release ID). It is tried without a password first: Homebrew needs no
// sudo, root needs none, and `sudo -n` fails fast where one is wanted — that
// case is reported as InstallNeedsPassword so a front-end can ask and call
// again with the password, which goes to `sudo -S` on stdin and nowhere else
// (never in a command line, a log or a result).

import (
	"context"
	"fmt"
	"io"
	"regexp"
	"strings"
)

// Install result statuses.
const (
	InstallDone          = "installed"      // tmux -V answers on the target now
	InstallFailed        = "failed"         // the install ran and tmux is still missing
	InstallNeedsPassword = "needs_password" // sudo wants a password (or the one given was wrong)
	InstallCannot        = "cannot_install" // no sudo / no Homebrew / unknown OS
)

// InstallResult is what InstallTmux found and did. It never holds the password.
type InstallResult struct {
	Status string `json:"status"`
	// Command is what was (or would be) run, without any password.
	Command string `json:"command,omitempty"`
	// Reason says why the install could not start or did not finish.
	Reason string `json:"reason,omitempty"`
	// Output is the last ~20 lines the install printed.
	Output string `json:"output,omitempty"`
	// WrongPassword is set with InstallNeedsPassword when a password was given
	// and sudo refused it.
	WrongPassword bool `json:"wrong_password,omitempty"`
	// TmuxOK / TmuxVersion: whether `tmux -V` works afterwards.
	TmuxOK      bool   `json:"tmux_ok"`
	TmuxVersion string `json:"tmux_version,omitempty"`
}

const installTail = 20

// installDetectScript prints what the install command depends on.
const installDetectScript = `
p() { printf 'TTGL_%s=%s\n' "$1" "$2"; }
p OS "$(uname -s)"
p DISTRO "$(. /etc/os-release 2>/dev/null; echo "${ID:-}")"
p UID "$(id -u 2>/dev/null)"
p SUDO "$(command -v sudo 2>/dev/null || true)"
ttgl_b="$(command -v brew 2>/dev/null || true)"
if [ -z "$ttgl_b" ]; then
  for ttgl_c in /opt/homebrew/bin/brew /usr/local/bin/brew /home/linuxbrew/.linuxbrew/bin/brew; do
    if [ -x "$ttgl_c" ]; then ttgl_b="$ttgl_c"; break; fi
  done
fi
p BREW "$ttgl_b"
`

// installTmuxVerify answers `tmux -V` the way the probe looks for tmux.
const installTmuxVerify = `tmux -V 2>/dev/null || /usr/bin/tmux -V 2>/dev/null || /usr/local/bin/tmux -V 2>/dev/null || /opt/homebrew/bin/tmux -V 2>/dev/null || /opt/local/bin/tmux -V 2>/dev/null || /usr/pkg/bin/tmux -V 2>/dev/null || /snap/bin/tmux -V 2>/dev/null || true`

var (
	needsPasswordRE = regexp.MustCompile(`(?i)a password is required|a terminal is required|no tty present|askpass`)
	wrongPasswordRE = regexp.MustCompile(`(?i)incorrect password|sorry, try again|authentication failure`)
)

// installPlan is the package-manager command (without sudo) for a target, or
// the reason there is none. root says it needs privilege.
func installPlan(targetOS, distro, brew string) (cmd string, root bool, reason string) {
	switch {
	case targetOS == "Darwin":
		if brew == "" {
			return "", false, "Homebrew is not installed on the target; see https://brew.sh"
		}
		return brew + " install tmux", false, ""
	case targetOS == "FreeBSD":
		return "pkg install -y tmux", true, ""
	case targetOS != "Linux":
		return "", false, "no known way to install tmux on " + targetOS
	}
	switch distro {
	case "debian", "ubuntu", "raspbian", "linuxmint", "pop":
		// A fresh box has no package lists, so refresh them first.
		return "sh -c 'apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y tmux'", true, ""
	case "fedora", "rhel", "centos", "rocky", "almalinux":
		return "dnf install -y tmux", true, ""
	case "arch", "manjaro":
		return "pacman -S --noconfirm tmux", true, ""
	case "alpine":
		return "apk add tmux", true, ""
	case "opensuse", "opensuse-leap", "opensuse-tumbleweed", "sles":
		return "zypper --non-interactive install tmux", true, ""
	}
	if distro == "" {
		return "", false, "the target's distribution is unknown"
	}
	return "", false, "no known tmux install command for " + distro
}

// tailLines keeps the last n non-empty lines of s.
func tailLines(s string, n int) string {
	var lines []string
	for _, l := range strings.Split(strings.ReplaceAll(s, "\r", ""), "\n") {
		if strings.TrimSpace(l) != "" {
			lines = append(lines, strings.TrimRight(l, " \t"))
		}
	}
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.Join(lines, "\n")
}

// InstallTmux installs tmux on the target. With password "" it only tries what
// needs none; InstallNeedsPassword asks the caller to call again with one.
// The password is sent on stdin and appears in no command, result or error.
func InstallTmux(ctx context.Context, t Transport, password string) InstallResult {
	// Its own connection when the caller has none up: a front-end installs
	// before any session (grant.go).
	t = ConnectOnce(t, "install tmux")
	out, _, err := t.Run(ctx, installDetectScript)
	if err != nil && out == "" {
		return InstallResult{Status: InstallCannot, Reason: "could not inspect the target: " + err.Error()}
	}
	kv := map[string]string{}
	for _, l := range strings.Split(out, "\n") {
		if rest, found := strings.CutPrefix(l, "TTGL_"); found {
			if k, v, ok := strings.Cut(strings.TrimSpace(rest), "="); ok {
				kv[k] = v
			}
		}
	}
	pm, root, reason := installPlan(kv["OS"], kv["DISTRO"], kv["BREW"])
	if reason != "" {
		return InstallResult{Status: InstallCannot, Reason: reason}
	}
	var remote, shown string
	usePassword := false
	switch {
	case !root, kv["UID"] == "0":
		shown = pm
		remote = pm + " 2>&1"
	case kv["SUDO"] == "":
		return InstallResult{Status: InstallCannot, Command: pm,
			Reason: "sudo is not available and you are not root on the target; run as root: " + pm}
	case password == "":
		shown = "sudo " + pm
		remote = "sudo -n " + pm + " 2>&1"
	default:
		shown = "sudo " + pm
		remote = "sudo -S -p '' " + pm + " 2>&1 1>&2"
		usePassword = true
	}
	res := InstallResult{Command: shown}
	var text string
	var runErr error
	if usePassword {
		text, runErr = t.RunWithStdin(ctx, remote, strings.NewReader(password+"\n"))
	} else {
		o, e, rerr := t.Run(ctx, remote)
		text, runErr = o+e, rerr
	}
	res.Output = tailLines(text, installTail)
	if runErr != nil {
		switch {
		case usePassword && wrongPasswordRE.MatchString(text):
			res.Status, res.WrongPassword = InstallNeedsPassword, true
			res.Reason = "sudo did not accept that password"
			res.Output = ""
			return res
		case !usePassword && root && kv["UID"] != "0" && needsPasswordRE.MatchString(text):
			res.Status = InstallNeedsPassword
			res.Reason = "sudo needs a password"
			res.Output = ""
			return res
		}
	}
	vout, _, _ := t.Run(ctx, installTmuxVerify)
	if v := strings.TrimSpace(strings.SplitN(vout, "\n", 2)[0]); strings.HasPrefix(v, "tmux") {
		res.Status, res.TmuxOK, res.TmuxVersion = InstallDone, true, v
		return res
	}
	res.Status = InstallFailed
	res.Reason = "tmux is still not available after the install"
	if runErr != nil {
		res.Reason = fmt.Sprintf("the install command failed: %v", runErr)
	}
	return res
}

// NoTmuxError is the probe's "no tmux found on the target" failure, typed so a
// front-end can offer InstallTmux.
type NoTmuxError struct {
	msg string
}

func (e *NoTmuxError) Error() string { return e.msg }

// TmuxInstaller is implemented by a UI that can offer to install tmux when the
// probe finds none. The launch asks once, then probes again if it returned true.
type TmuxInstaller interface {
	OfferTmuxInstall(ctx context.Context, t Transport) bool
}

// OfferInstallTmux is the console flow: ask "install tmux now? [y/N]" (a
// chooser with no terminal answers no), run the install, and when sudo wants a
// password ask for it with askPassword (echo off) — up to three tries. It
// reports to out and returns whether tmux is now on the target.
func OfferInstallTmux(ctx context.Context, t Transport, c Chooser, out io.Writer, askPassword func() (string, error)) bool {
	yes, err := c.Confirm("install tmux now?", "")
	if err != nil || !yes {
		return false
	}
	pw := ""
	for try := 0; ; try++ {
		fmt.Fprintln(out, "installing tmux on "+t.Where()+" ...")
		r := InstallTmux(ctx, t, pw)
		switch r.Status {
		case InstallDone:
			fmt.Fprintf(out, "%s\ninstalled: %s\n", r.Output, r.TmuxVersion)
			return true
		case InstallNeedsPassword:
			if try >= 3 {
				fmt.Fprintln(out, "sudo did not accept the password")
				return false
			}
			if r.WrongPassword {
				fmt.Fprintln(out, r.Reason)
			}
			pw, err = askPassword()
			if err != nil || pw == "" {
				fmt.Fprintln(out, "no password given; tmux not installed")
				return false
			}
		default:
			if r.Output != "" {
				fmt.Fprintln(out, r.Output)
			}
			fmt.Fprintf(out, "could not install tmux: %s\n", r.Reason)
			return false
		}
	}
}
