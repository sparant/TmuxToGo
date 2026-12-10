package launch

// The connection priority order, in one place so it can be read as a list.
//
//  1. A tmuxtogo is already running on the target — connect to it. Exactly one:
//     take it, no questions.
//  2. Several are running — ASK which, rather than guessing. Guessing wrong does
//     not produce an error, it produces someone else's terminal.
//  3. None running — look for an existing tmux session and attach tmuxtogo to
//     that. No sessions at all: create one.
//  4. Only now does a binary matter. Reuse one already on the target if its
//     version matches; otherwise obtain one — configured directory, then beside
//     the launcher, then the GitHub release.
//
// Steps 1-3 are about what to CONNECT to; step 4 is about what to run. Keeping
// them in that order is what makes the common case (a box already running
// tmuxtogo) cost one probe and one tunnel, with no binary resolution at all.

import (
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"time"
)

// pickInstance implements steps 1 and 2 with no extra facts (see chooseInstance).
func pickInstance(insts []instance, wantPort int, c Chooser, adv advisor) (*instance, error) {
	return chooseInstance(insts, wantPort, c, adv, instancePick{})
}

// instancePick is what chooseInstance knows beyond the processes themselves.
type instancePick struct {
	// selfNetNS is the probe's own network namespace: a process in it holds
	// the port on the target itself, which is where the tunnel goes.
	selfNetNS string
	// verify, when set, tells which of several processes on one port answers
	// on the target's 127.0.0.1:<port> (through the tunnel): the one whose own
	// secret path and credential get a page. nil when it cannot be asked.
	verify func(port int, members []instance) *instance
	// remembered is the choice made last time among the same ports (nil:
	// none); remember stores a new one.
	remembered *rememberedInstance
	remember   func(rememberedInstance)
	// out hears which process was taken for a port, and why.
	out io.Writer
}

// rememberedInstance is a choice among several tmuxtogo instances: the port
// picked, and the set of ports it was picked from. A later connect that finds
// the same set takes the same port without asking; a changed set asks again.
type rememberedInstance struct {
	Port  int    `json:"port"`
	Ports string `json:"ports"`
}

// portGroup is one INSTANCE as a person sees it: one port. Several processes
// can carry the same port number — tmuxtogo processes in other containers (a
// test harness, another tool's sandbox) each bind it in their own network
// namespace — but the tunnel reaches exactly one listener on the target's
// 127.0.0.1:<port>, so they are one choice, never several.
type portGroup struct {
	Port    int
	Members []instance
}

func groupByPort(insts []instance) []portGroup {
	byPort := map[int]int{}
	var groups []portGroup
	for _, in := range insts {
		if n, ok := byPort[in.Port]; ok {
			groups[n].Members = append(groups[n].Members, in)
			continue
		}
		byPort[in.Port] = len(groups)
		groups = append(groups, portGroup{Port: in.Port, Members: []instance{in}})
	}
	sort.SliceStable(groups, func(a, b int) bool { return groups[a].Port < groups[b].Port })
	for n := range groups {
		m := groups[n].Members
		// Longest running first: the fallback, and the order a person reads.
		sort.SliceStable(m, func(a, b int) bool { return m[a].UptimeSec > m[b].UptimeSec })
	}
	return groups
}

// portSet names a set of instances by their ports, sorted: "8090,9000".
func portSet(groups []portGroup) string {
	ports := make([]string, len(groups))
	for n, g := range groups {
		ports[n] = strconv.Itoa(g.Port)
	}
	return strings.Join(ports, ",")
}

// resolve picks the process behind a port: the only one; else the one in the
// probe's own network namespace (it holds the port on the target); else the
// one that answers on the port with its own path and credential; else the
// longest running. why says how, for the launcher log ("" for the only one).
func (g portGroup) resolve(pick instancePick) (in instance, why string) {
	if len(g.Members) == 1 {
		return g.Members[0], ""
	}
	pids := make([]string, len(g.Members))
	for n, m := range g.Members {
		pids[n] = strconv.Itoa(m.PID)
	}
	head := fmt.Sprintf("port %d: %d tmuxtogo processes (pids %s)", g.Port, len(g.Members), strings.Join(pids, ", "))
	if pick.selfNetNS != "" {
		var host []instance
		for _, m := range g.Members {
			if m.NetNS == pick.selfNetNS {
				host = append(host, m)
			}
		}
		if len(host) == 1 {
			return host[0], fmt.Sprintf("%s; using pid %d, the one listening on the target itself (the others are in containers of their own)", head, host[0].PID)
		}
	}
	if pick.verify != nil {
		if m := pick.verify(g.Port, g.Members); m != nil {
			return *m, fmt.Sprintf("%s; using pid %d, the one that answers on the target's 127.0.0.1:%d", head, m.PID, g.Port)
		}
	}
	return g.Members[0], fmt.Sprintf("%s; using pid %d, the longest running (could not tell which one answers)", head, g.Members[0].PID)
}

// chooseInstance implements steps 1 and 2 by the user's rule (2026-11-17): the
// choice is between INSTANCES — listeners, one per port — never between tmux
// sessions. One port: taken, no question, whatever sessions it shows (the page
// switches sessions itself). Several ports: the question, unless the same set
// was answered before (pick.remembered).
func chooseInstance(insts []instance, wantPort int, c Chooser, adv advisor, pick instancePick) (*instance, error) {
	if len(insts) == 0 {
		return nil, nil
	}
	groups := groupByPort(insts)
	take := func(g portGroup) *instance {
		in, why := g.resolve(pick)
		if why != "" && pick.out != nil {
			fmt.Fprintln(pick.out, why)
		}
		return &in
	}
	if wantPort > 0 {
		for _, g := range groups {
			if g.Port == wantPort {
				return take(g), nil
			}
		}
		return nil, fmt.Errorf("no running tmuxtogo on port %d (found: %s)", wantPort, describeInstances(insts))
	}
	if len(groups) == 1 {
		return take(groups[0]), nil
	}
	set := portSet(groups)
	if r := pick.remembered; r != nil && r.Ports == set {
		for _, g := range groups {
			if g.Port == r.Port {
				if pick.out != nil {
					fmt.Fprintf(pick.out, "%d tmuxtogo instances (ports %s), as last time: using port %d\n", len(groups), set, r.Port)
				}
				return take(g), nil
			}
		}
	}

	chosen := make([]instance, len(groups))
	labels := make([]string, len(groups))
	for i, g := range groups {
		in, why := g.resolve(pick)
		if why != "" && pick.out != nil {
			fmt.Fprintln(pick.out, why)
		}
		chosen[i] = in
		l := fmt.Sprintf("port %d (pid %d", in.Port, in.PID)
		if in.UptimeSec > 0 {
			l += ", up " + humanAge(time.Duration(in.UptimeSec)*time.Second)
		}
		if in.Containerized {
			l += ", in a container"
		}
		if in.Session != "" {
			l += fmt.Sprintf(", session %q", in.Session)
		}
		labels[i] = l + ")"
	}
	idx, err := c.Choose(fmt.Sprintf("%d tmuxtogo instances are running on this machine", len(groups)),
		labels, adv.say(AdviceChooseInstance, ""))
	if err != nil {
		return nil, err
	}
	if pick.remember != nil {
		pick.remember(rememberedInstance{Port: chosen[idx].Port, Ports: set})
	}
	return &chosen[idx], nil
}

// pickSession implements step 3: attach to what is already there, and only
// create when there is nothing to attach to.
//
// With several sessions and no --session it makes the choice `tmux attach`
// makes with no target — prefer a session nobody is attached to, then the most
// recently active — rather than asking. That is the answer a tmux user already
// expects from "attach", and a wrong pick costs nothing: tmuxtogo's sidebar
// lists and switches every session, and --session decides it up front. (It
// used to prompt, which interrupted every launch on a box with several
// sessions to ask a question tmux answers on its own.)
//
// Returns the session name, whether it already exists — the caller reports
// "attaching to" versus "creating", and the distinction is worth showing
// because creating one on a box you thought had sessions means something is
// wrong — and, when it chose among several, why.
func pickSession(want string, p *probe, adv advisor) (name string, existed bool, why string) {
	if want != "" {
		return want, contains(p.Sessions, want), ""
	}
	switch len(p.Sessions) {
	case 0:
		return "main", false, ""
	case 1:
		return p.Sessions[0], true, ""
	}
	best := ""
	for _, s := range p.Sessions {
		if best == "" || sessionBetter(p, s, best) {
			best = s
		}
	}
	why = fmt.Sprintf("the most recently used of %d sessions, as `tmux attach` would pick", len(p.Sessions))
	if p.SessionAttached[best] {
		why = fmt.Sprintf("the most recently used of %d sessions (all attached elsewhere), as `tmux attach` would pick", len(p.Sessions))
	}
	return best, true, withAdvice(why, "; ", adv.say(AdviceOtherSession, ""), "")
}

// sessionBetter is tmux's own ordering for an untargeted attach-session
// (cmd_find_best_session with CMD_FIND_PREFER_UNATTACHED): an unattached session
// beats an attached one, then later activity wins. Ties keep list order.
func sessionBetter(p *probe, a, b string) bool {
	if p.SessionAttached[a] != p.SessionAttached[b] {
		return !p.SessionAttached[a]
	}
	return p.SessionActivity[a] > p.SessionActivity[b]
}

// tmuxToGoVersionMatches decides whether a tmuxtogo already on the target is the
// one this launcher would install.
//
// `tmuxtogo --version` prints something like "tmuxtogo version v0.1.0", so compare
// the version token rather than the whole line. Two deliberate non-matches:
// "latest" is unpinned and could be anything, and a "dev" build carries no
// identity at all — in both cases the honest answer is "I cannot tell", and the
// safe action is to install the one we do know.
func tmuxToGoVersionMatches(reported, want string) bool {
	if reported == "" || want == "" || want == "latest" {
		return false
	}
	tok := versionToken(reported)
	if tok == "" || tok == "dev" {
		return false
	}
	return tok == strings.TrimSpace(want)
}

// versionToken pulls the vX.Y.Z (or bare word) out of a --version line.
func versionToken(line string) string {
	fields := strings.Fields(strings.TrimSpace(line))
	for i := len(fields) - 1; i >= 0; i-- {
		f := strings.TrimSpace(fields[i])
		if f == "" {
			continue
		}
		if strings.HasPrefix(f, "v") || f == "dev" {
			return f
		}
	}
	if len(fields) > 0 {
		return fields[len(fields)-1]
	}
	return ""
}

// adoptable drops instances started by another tmuxtogo-launch (--launcher-auth).
// Such a tmuxtogo is disposable: it dies with the launcher that started it, and
// only that launcher's saved key can sign a browser in to it, so riding it
// would break the moment that launcher exits. This launcher starts its own.
// verbose says so on w.
func adoptable(insts []instance, verbose bool, w io.Writer) []instance {
	var out []instance
	for _, in := range insts {
		if in.LauncherAuth {
			if verbose {
				fmt.Fprintf(w, "not adopting pid %d: it belongs to another tmuxtogo-launch and stops with it\n", in.PID)
			}
			continue
		}
		out = append(out, in)
	}
	return out
}
