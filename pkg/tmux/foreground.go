package tmux

import (
	"bytes"
	"fmt"
	"hash/fnv"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The foreground probe: the argv of the process group in the foreground of a
// pane's tty. The argv stays in memory just long enough for AppKey; nothing in
// this file logs it, stores it, or returns it past the cache (which keeps only
// the AppInfo).

// fgProbe reads process tables. procRoot is "/proc" ("" disables it); ps runs
// `ps -t <tty> -o pid=,pgid=,tpgid=,args=` (nil disables it).
type fgProbe struct {
	procRoot string
	ps       func(tty string) (string, error)
	// tmux runs one tmux subcommand on the tmux server's own socket (nil disables
	// the "tmux" source). The server may live in another PID namespace (webtmux in a
	// container, tmux on the host), so `run-shell` reads there what /proc and ps here
	// cannot.
	tmux func(args ...string) (string, error)
}

func defaultProbe() fgProbe {
	p := fgProbe{ps: runPS}
	if runtime.GOOS == "linux" {
		p.procRoot = "/proc"
	}
	return p
}

func runPS(tty string) (string, error) {
	var out bytes.Buffer
	cmd := exec.Command("ps", "-t", tty, "-o", "pid=,pgid=,tpgid=,args=")
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		return "", err
	}
	return out.String(), nil
}

// ttyArg turns a pane_tty (/dev/pts/3, /dev/ttys003) into what `ps -t` takes.
func ttyArg(tty string) string { return strings.TrimPrefix(tty, "/dev/") }

// parseStatTpgid reads field 8 (tpgid) and field 5 (pgrp) of /proc/<pid>/stat.
// The command name is field 2 and may hold spaces and parentheses, so fields are
// counted from the LAST ')'.
func parseStatTpgid(stat string) (pgrp, tpgid int, err error) {
	i := strings.LastIndex(stat, ")")
	if i < 0 {
		return 0, 0, fmt.Errorf("malformed stat")
	}
	f := strings.Fields(stat[i+1:])
	if len(f) < 6 {
		return 0, 0, fmt.Errorf("short stat")
	}
	pgrp, e1 := strconv.Atoi(f[2])
	tpgid, e2 := strconv.Atoi(f[5])
	if e1 != nil || e2 != nil {
		return 0, 0, fmt.Errorf("malformed stat")
	}
	return pgrp, tpgid, nil
}

// parseCmdline splits /proc/<pid>/cmdline (NUL-separated, so exact).
func parseCmdline(b []byte) []string {
	s := strings.TrimRight(string(b), "\x00")
	if s == "" {
		return nil
	}
	return strings.Split(s, "\x00")
}

// parsePS reads `ps -t <tty> -o pid=,pgid=,tpgid=,args=`: the argv (space-joined
// by ps, so lossy) of the foreground group's leader, and the tpgid.
func parsePS(out string) (argv []string, tpgid int) {
	type row struct {
		pid, pgid int
		args      []string
	}
	var rows []row
	tp := 0
	for _, line := range strings.Split(out, "\n") {
		f := strings.Fields(line)
		if len(f) < 4 {
			continue
		}
		pid, e1 := strconv.Atoi(f[0])
		pgid, e2 := strconv.Atoi(f[1])
		t, e3 := strconv.Atoi(f[2])
		if e1 != nil || e2 != nil || e3 != nil {
			continue
		}
		tp = t
		rows = append(rows, row{pid, pgid, f[3:]})
	}
	var best *row
	for i := range rows {
		r := &rows[i]
		if r.pgid != tp {
			continue
		}
		if best == nil || (r.pid == r.pgid && best.pid != best.pgid) {
			best = r
		}
	}
	if best == nil {
		return nil, tp
	}
	return best.args, tp
}

// tpgid reads the foreground group id of the pane pid's tty (Linux only).
func (p fgProbe) tpgid(panePID int) (int, error) {
	if p.procRoot == "" {
		return 0, fmt.Errorf("no /proc")
	}
	b, err := os.ReadFile(filepath.Join(p.procRoot, strconv.Itoa(panePID), "stat"))
	if err != nil {
		return 0, err
	}
	_, t, err := parseStatTpgid(string(b))
	if err != nil {
		return 0, err
	}
	if t <= 0 {
		return 0, fmt.Errorf("no foreground group")
	}
	return t, nil
}

// leaderArgv finds the group's leader (pid == tpgid; if it has exited, the lowest
// pid whose pgrp is tpgid) and reads its argv.
func (p fgProbe) leaderArgv(tpgid int) ([]string, error) {
	if b, err := os.ReadFile(filepath.Join(p.procRoot, strconv.Itoa(tpgid), "cmdline")); err == nil {
		if a := parseCmdline(b); len(a) > 0 {
			return a, nil
		}
	}
	ents, err := os.ReadDir(p.procRoot)
	if err != nil {
		return nil, err
	}
	var pids []int
	for _, e := range ents {
		if n, err := strconv.Atoi(e.Name()); err == nil {
			pids = append(pids, n)
		}
	}
	sort.Ints(pids)
	for _, pid := range pids {
		sb, err := os.ReadFile(filepath.Join(p.procRoot, strconv.Itoa(pid), "stat"))
		if err != nil {
			continue
		}
		if pg, _, err := parseStatTpgid(string(sb)); err != nil || pg != tpgid {
			continue
		}
		if b, err := os.ReadFile(filepath.Join(p.procRoot, strconv.Itoa(pid), "cmdline")); err == nil {
			if a := parseCmdline(b); len(a) > 0 {
				return a, nil
			}
		}
	}
	return nil, fmt.Errorf("foreground group %d has no readable process", tpgid)
}

// psArgv is the non-Linux (and /proc-less) route: one `ps -t`.
func (p fgProbe) psArgv(tty string) ([]string, int, error) {
	if p.ps == nil || tty == "" {
		return nil, 0, fmt.Errorf("no ps")
	}
	out, err := p.ps(ttyArg(tty))
	if err != nil {
		return nil, 0, err
	}
	a, t := parsePS(out)
	if len(a) == 0 {
		return nil, t, fmt.Errorf("no foreground process")
	}
	return a, t, nil
}

// tmuxArgvTimeout bounds one run-shell read; tmuxArgvCap caps its output (as maxTraceLine).
const (
	tmuxArgvTimeout = 3 * time.Second
	tmuxArgvCap     = 4096
)

// tmuxArgvScript is the shell text run-shell executes on the tmux server's side. The
// only thing interpolated is pid, and only when it is a plain decimal pid (anything
// else yields ok=false and nothing is run). It finds the pane's foreground process
// group (tpgid, which is its leader's pid) and prints "P" then the leader's
// /proc cmdline with NULs mapped to newlines (exact, but for an argument holding a
// newline), or "S" then `ps -o args=` (words joined by ps) where /proc is absent.
// No '#' (tmux would expand formats in it) and no '%'.
func tmuxArgvScript(pid string) (string, bool) {
	if !decimalPID(pid) {
		return "", false
	}
	return `t=$(ps -o tpgid= -p ` + pid + ` | tr -d " "); ` +
		`case "$t" in ""|*[!0-9]*|0|-1) exit 0;; esac; ` +
		`{ if [ -r /proc/$t/cmdline ]; then printf "P\n"; tr "\000" "\n" < /proc/$t/cmdline; ` +
		`else printf "S\n"; ps -o args= -p $t; fi; } | head -c ` + strconv.Itoa(tmuxArgvCap) + `; exit 0`, true
}

// decimalPID: 1-9 ASCII digits, not starting with 0.
func decimalPID(s string) bool {
	if len(s) == 0 || len(s) > 9 || s[0] == '0' {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// parseTmuxArgv reads tmuxArgvScript's output.
func parseTmuxArgv(out string) []string {
	kind, rest, _ := strings.Cut(out, "\n")
	rest = strings.TrimRight(rest, "\n")
	if rest == "" {
		return nil
	}
	switch kind {
	case "P":
		return strings.Split(rest, "\n")
	case "S":
		return strings.Fields(rest)
	}
	return nil
}

// tmuxArgv is the third source: the argv read by the tmux server through run-shell,
// for panes whose processes this PID namespace cannot see. Bounded by a timeout
// (the call is abandoned, not waited for) and a 4 KB output cap.
func (p fgProbe) tmuxArgv(panePID int) ([]string, error) {
	if p.tmux == nil || panePID <= 0 {
		return nil, fmt.Errorf("no tmux source")
	}
	script, ok := tmuxArgvScript(strconv.Itoa(panePID))
	if !ok {
		return nil, fmt.Errorf("bad pid")
	}
	type res struct {
		out string
		err error
	}
	ch := make(chan res, 1)
	go func() {
		o, e := p.tmux("run-shell", script)
		ch <- res{o, e}
	}()
	select {
	case r := <-ch:
		if r.err != nil {
			return nil, r.err
		}
		if a := parseTmuxArgv(r.out); len(a) > 0 {
			return a, nil
		}
		return nil, fmt.Errorf("tmux read nothing")
	case <-time.After(tmuxArgvTimeout):
		return nil, fmt.Errorf("tmux read timed out")
	}
}

// fgKey is what the cache is keyed by.
type fgKey struct {
	paneID  string
	panePID int
	tpgid   int
	command string
	rules   uint64
}

// AppProbe recognises the app in one pane at a time and caches the answer per
// controller. On Linux the tpgid (one small file) is re-read each call and the
// argv only when the key changes. Elsewhere the probe runs when the pane, its
// pid or its command changes, and once per recheck while the foreground is not
// a shell (`docker run a` -> `docker run b`, same name).
type AppProbe struct {
	mu      sync.Mutex
	probe   fgProbe
	now     func() time.Time
	recheck time.Duration
	key     fgKey
	last    time.Time
	info    AppInfo
	valid   bool
	probes  int // argv reads, for tests
	// gen rises when the foreground command line's hash changes (AppInfo.Gen). The hash
	// stays here: it is never sent (a short secret's hash can be guessed back).
	gen      uint64
	lineHash uint64
	hashed   bool
}

// argvHash is a hash of an argv, compared only within this process.
func argvHash(argv []string) uint64 {
	h := fnv.New64a()
	for _, a := range argv {
		h.Write([]byte(a))
		h.Write([]byte{0})
	}
	return h.Sum64()
}

func NewAppProbe() *AppProbe {
	return &AppProbe{probe: defaultProbe(), now: time.Now, recheck: 5 * time.Second}
}

// Recognise returns the app for a pane. A failed probe falls back to the pane's
// command name. rules and gen are the rules in force and their generation.
func (a *AppProbe) Recognise(p Pane, rules []Rule, gen uint64) AppInfo {
	a.mu.Lock()
	defer a.mu.Unlock()
	k := fgKey{paneID: p.ID, panePID: p.PID, command: p.Command, rules: gen}
	haveTpgid := false
	if p.PID > 0 {
		if t, err := a.probe.tpgid(p.PID); err == nil {
			k.tpgid = t
			haveTpgid = true
		}
	}
	now := a.now()
	if a.valid && a.key == k {
		if haveTpgid || AppKey([]string{p.Command}, nil).Key == "shell" || now.Sub(a.last) < a.recheck {
			return a.info
		}
	}
	var argv []string
	if haveTpgid {
		argv, _ = a.probe.leaderArgv(k.tpgid)
	}
	if len(argv) == 0 {
		argv, _, _ = a.probe.psArgv(p.TTY)
	}
	if len(argv) == 0 {
		argv, _ = a.probe.tmuxArgv(p.PID)
	}
	a.probes++
	if len(argv) == 0 {
		argv = []string{p.Command}
	}
	if h := argvHash(argv); !a.hashed || h != a.lineHash {
		a.gen++
		a.lineHash, a.hashed = h, true
	}
	a.info = AppKey(argv, rules)
	a.info.Gen = a.gen
	argv = nil
	a.key, a.last, a.valid = k, now, true
	return a.info
}

// Argv reads the pane's foreground argv NOW, for a trace (apptrace.go): never from the
// cache and never into it. source says where it came from: "proc" (/proc, exact), "ps"
// (`ps -t`, words joined by ps), "tmux" (read by the tmux server's run-shell, for a
// server in another PID namespace) or "name" (the pane's command name, when neither could
// be read). The caller drops the argv once it has answered.
func (a *AppProbe) Argv(p Pane) ([]string, string) {
	a.mu.Lock()
	probe := a.probe
	a.mu.Unlock()
	if p.PID > 0 {
		if t, err := probe.tpgid(p.PID); err == nil {
			if argv, _ := probe.leaderArgv(t); len(argv) > 0 {
				return argv, "proc"
			}
		}
	}
	if argv, _, _ := probe.psArgv(p.TTY); len(argv) > 0 {
		return argv, "ps"
	}
	if argv, _ := probe.tmuxArgv(p.PID); len(argv) > 0 {
		return argv, "tmux"
	}
	if p.Command == "" {
		return nil, "name"
	}
	return []string{p.Command}, "name"
}
