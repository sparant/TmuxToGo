package launch

// Adopt an already-running tmuxtogo.
//
// Never start a second tmuxtogo when the box already has one. This is the common
// case, not the exception: tmuxtogo is normally already running on these
// machines. Adopt mode skips deploy, session creation and launch entirely — the
// launcher's whole job becomes the tunnel plus the browser.

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type instance struct {
	PID       int
	Cmdline   []string
	Env       map[string]string
	ExeSHA    string
	PIDNS     string
	NetNS     string // network namespace (readlink /proc/<pid>/ns/net)
	KeySHA    string // sha256 of its $TMUXTOGO_LAUNCH_KEY, "" for none (own.go)
	Cgroup    string
	UptimeSec int
	// Build is what the running file's own --version says; ExeMTime is that
	// file's modification time, the date to show when Build carries none.
	Build    buildID
	ExeMTime time.Time

	// parsed out of Cmdline / Env
	Port          int
	Address       string
	Path          string // --url-path value, the secret path
	Credential    string
	NoAuth        bool
	LauncherAuth  bool // started by a tmuxtogo-launch; see adoptable
	Session       string
	Containerized bool
	Container     string // best-effort container id/name from the cgroup line
}

// parse pulls the interesting flags straight out of /proc/<pid>/cmdline. This
// beats ss/lsof: no extra dependency, and no privileges are needed to read your
// own processes.
func (i *instance) parse(selfPIDNS string) {
	get := func(idx int) string {
		if idx < len(i.Cmdline) {
			return i.Cmdline[idx]
		}
		return ""
	}
	for n, arg := range i.Cmdline {
		key, inline, hasInline := strings.Cut(arg, "=")
		val := func() string {
			if hasInline {
				return inline
			}
			return get(n + 1)
		}
		switch key {
		case "-p", "--port":
			i.Port, _ = strconv.Atoi(val())
		case "-a", "--address":
			i.Address = val()
		case "--url-path",
			// tmuxtogo v0.3.0 renamed --path (short form -m) to --url-path. A
			// tmuxtogo started before that still says --path in its command line,
			// and this is reading that line, not passing a flag.
			"--path", "-m":
			i.Path = val()
		case "-c", "--credential":
			i.Credential = val()
		case "--no-auth":
			i.NoAuth = true
		case "--launcher-auth":
			i.LauncherAuth = true
		}
	}
	// The environment is the other half: a user-set GOTTY_CREDENTIAL, and the
	// TMUXTOGO_SESSION that a wrapper command hides from argv.
	if c := i.Env["GOTTY_CREDENTIAL"]; c != "" && i.Credential == "" {
		i.Credential = c
	}
	i.Session = i.Env["TMUXTOGO_SESSION"]

	// The instance may be inside a container — and on a box running the
	// production deploy, it is. pgrep still finds it (same uid), but everything
	// read from /proc is then container-relative: -a 0.0.0.0 is the in-container
	// bind (published only to host loopback), -p matches the host port only by
	// coincidence of the port mapping, and /proc/<pid>/exe is the container's
	// binary, so the sha never matches.
	if selfPIDNS != "" && i.PIDNS != "" && i.PIDNS != selfPIDNS {
		i.Containerized = true
		i.Container = containerFromCgroup(i.Cgroup)
	}
}

// containerFromCgroup extracts a container id from a cgroup line such as
// 0::/docker/1a2b3c… or …/docker-1a2b3c….scope. Best effort; naming the
// container is a nicety in the report, never load-bearing.
func containerFromCgroup(line string) string {
	_, path, ok := strings.Cut(line, "::")
	if !ok {
		path = line
	}
	seg := path[strings.LastIndex(path, "/")+1:]
	seg = strings.TrimSuffix(seg, ".scope")
	seg = strings.TrimPrefix(seg, "docker-")
	seg = strings.TrimPrefix(seg, "cri-containerd-")
	if len(seg) >= 12 && !strings.ContainsAny(seg, ".:") {
		return seg[:12]
	}
	return ""
}

// secretPath is the --url-path value normalised to a leading and trailing slash,
// matching what tmuxtogo serves.
func (i *instance) secretPath() string {
	p := strings.Trim(i.Path, "/")
	if p == "" {
		return "/"
	}
	return "/" + p + "/"
}

// credentialRecoverable reports whether we can tell the user the password.
// Recovery works in exactly two cases: -c user:pass on the command line, or a
// user-set GOTTY_CREDENTIAL. The default auto-generated password is created
// in-process and printed to stdout at startup — it is never in the environment
// and is NOT recoverable.
func (i *instance) needsCredential() bool { return !i.NoAuth }
func (i *instance) credentialRecoverable() bool {
	return i.Credential != ""
}

// report describes what is about to be adopted, plus any warnings.
func (i *instance) report(local bool, adv advisor) []string {
	lines := []string{}
	desc := fmt.Sprintf("adopting tmuxtogo pid %d on port %d", i.PID, i.Port)
	if i.Session != "" {
		desc += fmt.Sprintf(", session %q", i.Session)
	}
	if i.UptimeSec > 0 {
		desc += ", up " + humanAge(time.Duration(i.UptimeSec)*time.Second)
	}
	if i.Containerized {
		if i.Container != "" {
			desc += fmt.Sprintf(" (in container %s)", i.Container)
		} else {
			desc += " (in a container)"
		}
	}
	lines = append(lines, desc)
	// A 0.0.0.0 bind means that instance is exposed on the box's network, not
	// just loopback — but only if the value means what it says. In a container
	// it is the in-container bind and says nothing about host exposure.
	if i.Address == "0.0.0.0" || i.Address == "::" {
		if i.Containerized {
			// Informational: the launcher reaches it through the SSH tunnel either
			// way, and cannot see how docker published the port, so all it can
			// honestly do is say where that question is answered.
			via := "           Nothing to do: this connection goes through SSH."
			if local {
				via = "           Nothing to do: this connection goes to it over loopback."
			}
			lines = append(lines,
				"  network: informational — it listens on all interfaces INSIDE its container;",
				"           how the container publishes the port decides who else can reach it.",
				via)
		} else {
			lines = append(lines, "  WARNING: bound to "+i.Address+" — reachable from the box's network, not just loopback")
		}
	}
	if i.NoAuth && strings.Trim(i.Path, "/") == "" {
		lines = append(lines, "  WARNING: --no-auth with no secret path — any local user on that box can reach this shell")
	}
	if i.needsCredential() {
		if i.credentialRecoverable() {
			lines = append(lines, "  login: "+loginLine(i.Credential))
		} else {
			lines = append(lines, "  login: the browser will ask for a password this launcher cannot read —")
			lines = append(lines, withAdvice("         it was printed by the terminal that started that tmuxtogo", " (", adv.say(AdviceUnreadablePassword, ""), ")"))
		}
	}
	return lines
}

func describeInstances(insts []instance) string {
	var parts []string
	for _, i := range insts {
		parts = append(parts, fmt.Sprintf("pid %d port %d", i.PID, i.Port))
	}
	return strings.Join(parts, ", ")
}

// loginLine renders a basic-auth "user:pass" as what to type at the browser's
// prompt. Split on the FIRST colon: a password may contain one, a user may not.
func loginLine(cred string) string {
	user, pass, ok := strings.Cut(cred, ":")
	if !ok {
		return "password " + cred
	}
	return "user " + user + ", password " + pass
}

// verifyListener tells which of several tmuxtogo processes carrying one port
// number answers on the target's 127.0.0.1:<port>, the address the tunnel
// reaches: each is asked for its own secret path with its own credential, and
// the one that gets a page is the listener. Processes in other network
// namespaces (another container's tmuxtogo, a test harness) bind the same number
// where the tunnel never goes, and get a 401 or a 404 there. A process whose
// password cannot be read cannot be asked; if every one that could be asked was
// refused and exactly one could not, it is that one. nil when it cannot tell.
func verifyListener(ctx context.Context, tr Transport, port int, members []instance) *instance {
	vctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	var dial func(context.Context) (net.Conn, error)
	if tr.Local() {
		var d net.Dialer
		dial = func(ctx context.Context) (net.Conn, error) { return d.DialContext(ctx, "tcp", addr) }
	} else {
		att, err := tr.Start(vctx, AttemptSpec{Grant: newGrant("setup before the ladder: adopt discovery's one forward"), ForwardTo: addr})
		if err != nil {
			return nil
		}
		defer func() { att.Kill(); _ = att.Wait() }()
		dial = att.Dial
	}
	client := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			DialContext:       func(ctx context.Context, _, _ string) (net.Conn, error) { return dial(ctx) },
			DisableKeepAlives: true,
		},
	}
	defer client.CloseIdleConnections()
	var answered, unasked []int
	for n, m := range members {
		if m.needsCredential() && !m.credentialRecoverable() {
			unasked = append(unasked, n)
			continue
		}
		req, err := http.NewRequestWithContext(vctx, http.MethodGet, "http://"+addr+m.secretPath(), nil)
		if err != nil {
			continue
		}
		req.Header.Set(probeHeader, "adopt")
		if m.Credential != "" {
			user, pass, _ := strings.Cut(m.Credential, ":")
			req.SetBasicAuth(user, pass)
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil // the port does not answer at all: nothing to tell them apart by
		}
		resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			answered = append(answered, n)
		}
	}
	switch {
	case len(answered) > 0:
		// Several that answer reach the same listener the same way: any will do.
		return &members[answered[0]]
	case len(unasked) == 1:
		return &members[unasked[0]]
	}
	return nil
}
