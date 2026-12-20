package launch

// The probe: ONE round trip that answers everything the cold start needs.
//
// Everything here is cached for the process lifetime. A reconnect re-runs none
// of it — the whole point of the disposable-tmuxtogo design is that a dropped
// connection costs one ssh handshake, not a re-probe (risk 13).

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// probe is the parsed result of one probeScript run.
type probe struct {
	OS       string // uname -s
	Arch     string // uname -m
	Platform string // release asset platform, e.g. linux-amd64
	Home     string
	User     string
	TmuxPath string
	TmuxVer  string
	DistroID string // /etc/os-release ID, for the install hint
	// TmuxToGoPath / TmuxToGoVer describe a tmuxtogo binary ALREADY on the target
	// (a system install, or one an earlier run cached). Step 4 reuses it when its
	// version matches what this launcher expects, which is what makes a repeat
	// launch cost no transfer at all.
	TmuxToGoPath string
	TmuxToGoVer  string
	Downloader   string // "curl" | "wget" | "" — can the target fetch its own binary?
	Sessions     []string
	// SessionLabels[name] is a human line describing the session.
	SessionLabels map[string]string
	// SessionActivity / SessionAttached feed the same choice `tmux attach`
	// makes with no target (see pickSession).
	SessionActivity map[string]int64
	// Derived names the grouped sessions that are not their group's own (a
	// split region's or a view's web-… session): left out of Sessions.
	Derived         map[string]bool
	SessionAttached map[string]bool
	CacheDirs       []string // ~/.cache/tmuxtogo entries, newest first
	Linger          string   // loginctl Linger
	KillUser        string   // logind.conf KillUserProcesses line, if set
	SelfPIDNS       string
	// SelfNetNS is the probe's network namespace: a tmuxtogo in it holds its
	// port on the target itself (see portGroup.resolve).
	SelfNetNS string
	Instances []instance
}

// probeScript is deliberately POSIX sh and tolerant of a missing /proc, missing
// pgrep, missing loginctl and missing tmux. Every line it emits is prefixed so
// a login banner, a motd, or a chatty rc file cannot confuse the parser.
const probeScript = `
p() { printf 'TTGL_%s=%s\n' "$1" "$2"; }
p OS "$(uname -s)"
p ARCH "$(uname -m)"
p HOME "$HOME"
p USER "$(id -un 2>/dev/null)"
ttgl_tmux="$(command -v tmux 2>/dev/null || true)"
if [ -z "$ttgl_tmux" ]; then
  # A non-interactive ssh session reads NO shell rc files, so its PATH is the
  # bare system default — a tmux in /usr/local/bin, a Homebrew/pkgsrc prefix, a
  # snap, or ~/bin is invisible here even though the user's interactive login
  # finds it. Look in the usual places before concluding tmux is absent, because
  # "install tmux" is a maddening thing to be told about a box you are running
  # tmux on right now.
  for ttgl_c in /usr/bin/tmux /bin/tmux /usr/local/bin/tmux /opt/homebrew/bin/tmux \
               /opt/local/bin/tmux /usr/pkg/bin/tmux /snap/bin/tmux \
               "$HOME/bin/tmux" "$HOME/.local/bin/tmux"; do
    if [ -x "$ttgl_c" ]; then ttgl_tmux="$ttgl_c"; break; fi
  done
fi
if [ -z "$ttgl_tmux" ]; then
  # Last resort: ask a LOGIN shell, which does read the rc files that set PATH.
  # Its output can carry rc-file chatter, so take the last line that looks like
  # an absolute path.
  ttgl_tmux="$(${SHELL:-/bin/sh} -lc 'command -v tmux' 2>/dev/null | grep '^/' | tail -1)"
fi
p TMUX "$ttgl_tmux"
if [ -n "$ttgl_tmux" ]; then p TMUXVER "$("$ttgl_tmux" -V 2>/dev/null || true)"; fi
p DISTRO "$(. /etc/os-release 2>/dev/null; echo "${ID:-}")"
# An existing tmuxtogo on the target, looked for the same way tmux is: PATH first
# (which a non-interactive shell keeps bare), then the usual prefixes, then this
# launcher's own cache. Reporting its version lets the Mac decide whether a
# transfer is needed at all.
ttgl_bin="$(command -v tmuxtogo 2>/dev/null || true)"
if [ -z "$ttgl_bin" ]; then
  for ttgl_c in /usr/local/bin/tmuxtogo /usr/bin/tmuxtogo /opt/homebrew/bin/tmuxtogo \
               "$HOME/bin/tmuxtogo" "$HOME/.local/bin/tmuxtogo"; do
    if [ -x "$ttgl_c" ]; then ttgl_bin="$ttgl_c"; break; fi
  done
fi
p TMUXTOGO "$ttgl_bin"
# A tmuxtogo that takes too long to answer --version is not worth a stalled probe.
ttgl_to=""; if command -v timeout >/dev/null 2>&1; then ttgl_to="timeout 3"; fi
if [ -n "$ttgl_bin" ]; then p TMUXTOGOVER "$($ttgl_to "$ttgl_bin" --version 2>/dev/null | head -1 || true)"; fi
# Can the target fetch its own binary? Checked, never assumed: a box with no
# egress falls back to being fed over the SSH connection we already have.
if command -v curl >/dev/null 2>&1; then p DOWNLOADER curl
elif command -v wget >/dev/null 2>&1; then p DOWNLOADER wget
else p DOWNLOADER ""; fi
for f in $(ls -t "$HOME/.cache/tmuxtogo" 2>/dev/null); do p CACHE "$f"; done
if [ -n "$ttgl_tmux" ]; then
  # tmux 3.4 prints a backslash before $name in what it prints (session names
  # included); ask the server whether it does, and undo it for it only.
  ttgl_unesc() { cat; }
  if [ "$("$ttgl_tmux" display-message -p '$a' 2>/dev/null)" = '\$a' ]; then ttgl_unesc() { sed 's/\\\$\([A-Za-z_{]\)/$\1/g'; }; fi
  "$ttgl_tmux" list-sessions -F '#{session_windows} #{session_attached} #{session_activity} #{session_name}' 2>/dev/null \
    | ttgl_unesc | while read -r s; do p SESSION "$s"; done
  # Grouped sessions: a tmuxtogo split region or independent view (web-…, made by
  # attach-web.sh with destroy-unattached) is in its base session's group under
  # a name of its own. They are views of a session, never one to attach to.
  "$ttgl_tmux" list-sessions -F '#{session_grouped}|#{session_group}|#{session_name}' 2>/dev/null \
    | ttgl_unesc | while read -r s; do p SESSIONGROUP "$s"; done
fi
p LINGER "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null || true)"
p KILLUSER "$(grep -hs '^[[:space:]]*KillUserProcesses' /etc/systemd/logind.conf /etc/systemd/logind.conf.d/*.conf 2>/dev/null | tail -1)"
p SELFPIDNS "$(readlink /proc/self/ns/pid 2>/dev/null || true)"
p SELFNETNS "$(readlink /proc/self/ns/net 2>/dev/null || true)"
# The process list. Where there is a /proc (Linux) it is read directly, with the
# shell's own read and test, so no process is started per entry: pgrep took 0.6 s
# of this probe on a busy host and ps 0.4 s more, on every connect (2026-12-20).
# pgrep and ps remain for a box without /proc (macOS, the BSDs).
pids=""
if [ -r /proc/self/stat ]; then
  for d in /proc/[0-9]*; do
    ttgl_c=""
    read -r ttgl_c < "$d/comm" 2>/dev/null || continue
    case "$ttgl_c" in
      tmuxtogo*) [ -O "$d" ] && pids="$pids ${d#/proc/}" ;;
    esac
  done
elif command -v pgrep >/dev/null 2>&1; then
  pids=$(pgrep -u "$(id -u)" '^tmuxtogo' 2>/dev/null || true)
elif command -v ps >/dev/null 2>&1; then
  pids=$(ps -eo pid=,comm= 2>/dev/null | awk '$2 ~ /^tmuxtogo/{print $1}')
fi
# Seconds since a process started: from /proc/<pid>/stat (field 22, start time in
# clock ticks after boot) and /proc/uptime; ps where there is no /proc.
ttgl_etime() {
  ttgl_s=""; ttgl_u=""
  if read -r ttgl_s < "/proc/$1/stat" 2>/dev/null && read -r ttgl_u _ < /proc/uptime 2>/dev/null; then
    ttgl_hz=$(getconf CLK_TCK 2>/dev/null || echo 100)
    # The command name (field 2) is in parentheses and may hold spaces: start after it.
    set -- ${ttgl_s##*) }
    shift 19
    echo $(( ${ttgl_u%.*} - $1 / ttgl_hz ))
  else
    ps -o etimes= -p "$1" 2>/dev/null | tr -d ' '
  fi
}
for pid in $pids; do
  [ -r "/proc/$pid/cmdline" ] || continue
  # The launcher installs tmuxtogo content-addressed, so a deployed instance's
  # process name is tmuxtogo-<sha>, NOT "tmuxtogo" — an exact-match pgrep would
  # miss precisely the instances this tool created. Matching the prefix instead
  # means excluding our own launcher if someone runs it on the target too.
  case "$(basename "$(tr '\0' '\n' < /proc/$pid/cmdline 2>/dev/null | head -1)")" in
    tmuxtogo-launch*) continue ;;
  esac
  p PID "$pid"
  p CMDLINE "$pid $(tr '\0' ' ' < /proc/$pid/cmdline 2>/dev/null)"
  p ENVIRON "$pid $(tr '\0' '\n' < /proc/$pid/environ 2>/dev/null | grep -E '^(GOTTY_CREDENTIAL|TMUXTOGO_SESSION|TMUXTOGO_SOCKET)=' | tr '\n' ' ')"
  p EXESHA "$pid $(sha256sum /proc/$pid/exe 2>/dev/null | cut -d' ' -f1)"
  p PIDNS "$pid $(readlink /proc/$pid/ns/pid 2>/dev/null || true)"
  p NETNS "$pid $(readlink /proc/$pid/ns/net 2>/dev/null || true)"
  # The sha256 of the sign-in key a launcher gave it (never the key itself): how
  # a launcher knows the tmuxtogo it started earlier for this target (own.go).
  ttgl_k=$(tr '\0' '\n' < /proc/$pid/environ 2>/dev/null | sed -n 's/^TMUXTOGO_LAUNCH_KEY=//p' | head -1)
  if [ -n "$ttgl_k" ]; then
    if command -v sha256sum >/dev/null 2>&1; then p KEYSHA "$pid $(printf %s "$ttgl_k" | sha256sum | cut -d' ' -f1)"
    else p KEYSHA "$pid $(printf %s "$ttgl_k" | shasum -a 256 2>/dev/null | cut -d' ' -f1)"; fi
  fi
  p ETIME "$pid $(ttgl_etime "$pid")"
  p CGROUP "$pid $(head -1 /proc/$pid/cgroup 2>/dev/null)"
  # Which build is running, asked of the running file itself: /proc/<pid>/exe
  # is the binary that process was started from, even one since replaced on
  # disk or living inside a container. Since v0.4.0 --version also prints the
  # commit and build time; the file's mtime is the fallback date for older ones.
  p EXEVER "$pid $($ttgl_to /proc/$pid/exe --version 2>/dev/null | head -3 | tr '\n' ' ')"
  p EXEMTIME "$pid $(stat -L -c %Y /proc/$pid/exe 2>/dev/null)"
done
`

// runProbe executes the probe and parses it.
func runProbe(ctx context.Context, r Transport, archOverride, tmuxOverride string, adv advisor) (*probe, error) {
	out, errOut, err := r.Run(ctx, probeScript)
	if err != nil {
		return nil, fmt.Errorf("probe failed: %v\n%s", err, strings.TrimSpace(errOut))
	}
	p := parseProbe(out)
	if archOverride != "" {
		p.Arch = archOverride
	}
	if tmuxOverride != "" {
		p.TmuxPath = tmuxOverride
	}
	if p.OS == "" || p.Arch == "" {
		return nil, fmt.Errorf("probe returned no platform information\n%s", strings.TrimSpace(out))
	}
	plat, err := platformFor(p.OS, p.Arch)
	if err != nil {
		return nil, err
	}
	p.Platform = plat
	if p.TmuxPath == "" {
		// Say what was actually searched. A non-interactive ssh session has a
		// bare PATH, so "no tmux" can mean "tmux is somewhere unusual" — and
		// being told to install tmux on a box you are using tmux on right now is
		// maddening.
		return nil, &NoTmuxError{msg: fmt.Sprintf("no tmux found on the target\n"+
			"(searched $PATH for a non-interactive shell, the usual prefixes, and a login shell)\n"+
			"%s"+
			"if it really is missing: %s", withAdvice("", "", adv.say(AdviceNoTmux, ""), "\n"), tmuxInstallHint(p.OS, p.DistroID))}
	}
	if p.Home == "" {
		return nil, fmt.Errorf("probe could not determine $HOME on the target")
	}
	return p, nil
}

func parseProbe(out string) *probe {
	p := &probe{}
	byPID := map[int]*instance{}
	inst := func(pid int) *instance {
		if i, ok := byPID[pid]; ok {
			return i
		}
		i := &instance{PID: pid}
		byPID[pid] = i
		return i
	}
	// splitPID pulls the leading "<pid> " off a per-process value.
	splitPID := func(v string) (int, string) {
		head, rest, _ := strings.Cut(v, " ")
		n, err := strconv.Atoi(head)
		if err != nil {
			return 0, ""
		}
		return n, rest
	}

	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if !strings.HasPrefix(line, "TTGL_") {
			continue
		}
		key, val, ok := strings.Cut(strings.TrimPrefix(line, "TTGL_"), "=")
		if !ok {
			continue
		}
		switch key {
		case "OS":
			p.OS = val
		case "ARCH":
			p.Arch = val
		case "HOME":
			p.Home = val
		case "USER":
			p.User = val
		case "TMUX":
			p.TmuxPath = val
		case "TMUXVER":
			p.TmuxVer = val
		case "TMUXTOGO":
			p.TmuxToGoPath = val
		case "TMUXTOGOVER":
			p.TmuxToGoVer = val
		case "DOWNLOADER":
			p.Downloader = val
		case "DISTRO":
			p.DistroID = val
		case "CACHE":
			if val != "" {
				p.CacheDirs = append(p.CacheDirs, val)
			}
		case "SESSION":
			// "<windows> <attached> <activity> <name>" — name last because it is
			// the field that can contain spaces.
			if s, ok := parseSessionLine(val); ok {
				p.Sessions = append(p.Sessions, s.name)
				if p.SessionLabels == nil {
					p.SessionLabels = map[string]string{}
					p.SessionActivity = map[string]int64{}
					p.SessionAttached = map[string]bool{}
				}
				p.SessionLabels[s.name] = s.label
				p.SessionActivity[s.name] = s.activity
				p.SessionAttached[s.name] = s.attached
			}
		case "SESSIONGROUP":
			// "<grouped>|<group>|<name>": a grouped session under a name other
			// than its group's (the group is named after the base), with the
			// page's naming (web-<id> for a split region, web-v-<id> for a
			// view). Both, so a renamed base session is never taken for one.
			parts := strings.SplitN(val, "|", 3)
			if len(parts) == 3 && parts[0] == "1" && parts[1] != "" && parts[1] != parts[2] && strings.HasPrefix(parts[2], "web-") {
				if p.Derived == nil {
					p.Derived = map[string]bool{}
				}
				p.Derived[parts[2]] = true
			}
		case "LINGER":
			p.Linger = val
		case "KILLUSER":
			p.KillUser = strings.TrimSpace(val)
		case "SELFPIDNS":
			p.SelfPIDNS = val
		case "SELFNETNS":
			p.SelfNetNS = val
		case "PID":
			if n, err := strconv.Atoi(val); err == nil {
				inst(n)
			}
		case "CMDLINE":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).Cmdline = strings.Fields(rest)
			}
		case "ENVIRON":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).Env = parseEnvList(rest)
			}
		case "EXESHA":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).ExeSHA = strings.TrimSpace(rest)
			}
		case "PIDNS":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).PIDNS = strings.TrimSpace(rest)
			}
		case "KEYSHA":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).KeySHA = strings.TrimSpace(rest)
			}
		case "NETNS":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).NetNS = strings.TrimSpace(rest)
			}
		case "ETIME":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).UptimeSec, _ = strconv.Atoi(strings.TrimSpace(rest))
			}
		case "CGROUP":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).Cgroup = strings.TrimSpace(rest)
			}
		case "EXEVER":
			if pid, rest := splitPID(val); pid != 0 {
				inst(pid).Build = parseBuildID(rest)
			}
		case "EXEMTIME":
			if pid, rest := splitPID(val); pid != 0 {
				if sec, err := strconv.ParseInt(strings.TrimSpace(rest), 10, 64); err == nil && sec > 0 {
					inst(pid).ExeMTime = time.Unix(sec, 0)
				}
			}
		}
	}

	pids := make([]int, 0, len(byPID))
	for pid := range byPID {
		pids = append(pids, pid)
	}
	if len(p.Derived) > 0 {
		kept := p.Sessions[:0]
		for _, s := range p.Sessions {
			if !p.Derived[s] {
				kept = append(kept, s)
			}
		}
		p.Sessions = kept
	}
	sort.Ints(pids)
	for _, pid := range pids {
		i := byPID[pid]
		i.parse(p.SelfPIDNS)
		p.Instances = append(p.Instances, *i)
	}
	return p
}

// parseSessionLine splits "<windows> <attached> <name>" and builds the label the
// chooser shows. Tolerates the older name-only form, so a probe that predates
// this format still yields a usable session list rather than nothing.
type sessionLine struct {
	name, label string
	activity    int64
	attached    bool
}

func parseSessionLine(v string) (sessionLine, bool) {
	if v == "" {
		return sessionLine{}, false
	}
	fields := strings.SplitN(v, " ", 4)
	if len(fields) < 4 {
		return sessionLine{name: v, label: v}, true
	}
	windows, attached, activity, name := fields[0], fields[1], fields[2], fields[3]
	if name == "" {
		return sessionLine{}, false
	}
	s := sessionLine{name: name, attached: attached != "0"}
	s.activity, _ = strconv.ParseInt(activity, 10, 64)
	s.label = fmt.Sprintf("%s (%s window", name, windows)
	if windows != "1" {
		s.label += "s"
	}
	s.label += ")"
	if s.attached {
		s.label += " — attached"
	}
	return s, true
}

func parseEnvList(s string) map[string]string {
	out := map[string]string{}
	for _, kv := range strings.Fields(s) {
		if k, v, ok := strings.Cut(kv, "="); ok {
			out[k] = v
		}
	}
	return out
}

// hasCached answers "is the content-addressed binary already there?" from the
// directory listing the probe already returned — which is why the existence
// check costs no extra round trip even though the sha is not known until after
// the probe.
func (p *probe) hasCached(name string) bool {
	for _, e := range p.CacheDirs {
		if e == name {
			return true
		}
	}
	return false
}

// durability reports whether the target will reap the tmux server at logout.
// It NEVER changes what the launcher does — it only changes what is reported.
// Advisory, never blocking (see risk 10).
func (p *probe) durabilityWarning() string {
	if !strings.Contains(strings.ToLower(p.KillUser), "yes") {
		return ""
	}
	if strings.EqualFold(p.Linger, "yes") {
		return "" // linger is enabled; the reaper does not apply
	}
	return strings.Join([]string{
		"note: this box sets systemd-logind KillUserProcesses=yes and lingering is off,",
		"      so tmux sessions are reaped when you log out. Options, least imposing first:",
		"        1. run a tmuxtogo yourself persistently (systemd --user unit, or nohup) —",
		"           the next launch adopts it automatically, and no privileged config is needed",
		"        2. sudo loginctl enable-linger " + p.User,
		"        3. accept it — for a laptop-driven workflow this may be perfectly fine",
	}, "\n")
}

// tmuxInstallHint says how to install tmux on the target, from its `uname -s`
// and /etc/os-release ID.
func tmuxInstallHint(targetOS, distro string) string {
	switch {
	case targetOS == "Darwin":
		// macOS has no tmux and no package manager of its own; Homebrew is the
		// common answer, MacPorts the other.
		return "brew install tmux   (no Homebrew? see https://brew.sh — or with MacPorts: sudo port install tmux)"
	case targetOS == "FreeBSD":
		return "sudo pkg install tmux"
	}
	switch distro {
	case "debian", "ubuntu", "raspbian", "linuxmint", "pop":
		return "sudo apt install tmux"
	case "fedora", "rhel", "centos", "rocky", "almalinux":
		return "sudo dnf install tmux"
	case "arch", "manjaro":
		return "sudo pacman -S tmux"
	case "alpine":
		return "sudo apk add tmux"
	case "opensuse", "opensuse-leap", "opensuse-tumbleweed", "sles":
		return "sudo zypper install tmux"
	case "":
		return "your package manager's tmux package"
	default:
		return "your package manager's tmux package (" + distro + ")"
	}
}
