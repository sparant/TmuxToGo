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

// fgKey is what the cache is keyed by.
type fgKey struct {
	paneID  string
	panePID int
	tpgid   int
	command string
	title   string // the title rule's key (apptitle.go), never the title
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

// read is the pane's foreground argv from the process table: "proc" (exact) or "ps"
// (words joined by ps), or nil when neither could be read or what was read is not the
// pane's (argvIsPanes: a container's own /proc or pts names other processes). tpgid
// is the foreground group from /proc, when that answered.
func (p fgProbe) read(pane Pane) (argv []string, source string, tpgid int, haveTpgid bool) {
	if pane.PID > 0 {
		if t, err := p.tpgid(pane.PID); err == nil {
			tpgid, haveTpgid = t, true
			if a, _ := p.leaderArgv(t); len(a) > 0 && argvIsPanes(a, pane.Command) {
				return a, "proc", tpgid, true
			}
		}
	}
	if a, _, _ := p.psArgv(pane.TTY); len(a) > 0 && argvIsPanes(a, pane.Command) {
		return a, "ps", tpgid, haveTpgid
	}
	return nil, "", tpgid, haveTpgid
}

// Recognise returns the app for a pane (detectApp: the argv when it can be read,
// else tmux's command name, else a title rule). rules and gen are the rules in force
// and their generation.
func (a *AppProbe) Recognise(p Pane, rules []Rule, gen uint64) AppInfo {
	a.mu.Lock()
	defer a.mu.Unlock()
	k := fgKey{paneID: p.ID, panePID: p.PID, command: p.Command, title: titleKey(p.Title), rules: gen}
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
	argv, source, _, _ := a.probe.read(p)
	a.probes++
	t := detectApp(argv, source, p, rules)
	line := argv
	if len(line) == 0 {
		// No command line: the name and the title's key are what can change.
		line = []string{p.Command, "title", k.title}
	}
	if h := argvHash(line); !a.hashed || h != a.lineHash {
		a.gen++
		a.lineHash, a.hashed = h, true
	}
	a.info = t.Result.Info()
	a.info.Source = t.Source
	a.info.Gen = a.gen
	argv, line = nil, nil
	a.key, a.last, a.valid = k, now, true
	return a.info
}

// Argv reads the pane's foreground argv NOW, for a trace (apptrace.go): never from the
// cache and never into it. source says where it came from: "proc" (/proc, exact), "ps"
// (`ps -t`, words joined by ps) or "name" (the pane's command name, when neither could
// be read, or what they read was not the pane's). The caller drops the argv once it
// has answered.
func (a *AppProbe) Argv(p Pane) ([]string, string) {
	a.mu.Lock()
	probe := a.probe
	a.mu.Unlock()
	if argv, src, _, _ := probe.read(p); len(argv) > 0 {
		return argv, src
	}
	if p.Command == "" {
		return nil, "name"
	}
	return []string{p.Command}, "name"
}
