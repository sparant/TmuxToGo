package launch

import (
	"bytes"
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// The user's box (2026-11-17): one tmuxtogo in a container publishing 8090 for
// session "services", and test harnesses in containers of their own each running
// a tmuxtogo that binds 8090 in its own network namespace, session "dev". pgrep
// on the box sees them all (rootless containers run as the user). The old menu
// listed one row per process: "the same port, with different sessions".
const userBoxProbe = probeNothingRunning + `TTGL_SELFPIDNS=pid:[4026531836]
TTGL_SELFNETNS=net:[4026531840]
TTGL_PID=1100
TTGL_CMDLINE=1100 /usr/local/bin/tmuxtogo -w -p 8090 -a 0.0.0.0 -c me:secret /usr/local/bin/attach.sh
TTGL_ENVIRON=1100 TMUXTOGO_SESSION=services
TTGL_PIDNS=1100 pid:[4026532101]
TTGL_NETNS=1100 net:[4026532104]
TTGL_ETIME=1100 600000
TTGL_PID=2200
TTGL_CMDLINE=2200 /src/tmuxtogo-test -w -p 8090 -a 0.0.0.0 --allow-insecure-http -c wt:wt /src/screenshots/harness/attach.sh
TTGL_ENVIRON=2200 TMUXTOGO_SESSION=dev
TTGL_PIDNS=2200 pid:[4026532201]
TTGL_NETNS=2200 net:[4026532204]
TTGL_ETIME=2200 40
TTGL_PID=2300
TTGL_CMDLINE=2300 /src/tmuxtogo-test -w -p 8090 -a 0.0.0.0 --allow-insecure-http -c wt:wt /src/screenshots/harness/attach.sh
TTGL_ENVIRON=2300 TMUXTOGO_SESSION=dev
TTGL_PIDNS=2300 pid:[4026532301]
TTGL_NETNS=2300 net:[4026532304]
TTGL_ETIME=2300 90
`

type countingChooser struct {
	asked  int
	labels []string
	answer int
}

func (c *countingChooser) Choose(title string, labels []string, hint string) (int, error) {
	c.asked++
	c.labels = labels
	return c.answer, nil
}
func (c *countingChooser) Confirm(string, string) (bool, error) { return false, nil }

func TestOneInstanceWithManySessionsIsNoQuestion(t *testing.T) {
	p := parseProbe(userBoxProbe)
	if len(p.Instances) != 3 {
		t.Fatalf("%d processes parsed", len(p.Instances))
	}
	c := &countingChooser{}
	var log bytes.Buffer
	// The tunnel's 127.0.0.1:8090 answers for the published one only.
	verify := func(port int, members []instance) *instance {
		for n := range members {
			if members[n].Session == "services" {
				return &members[n]
			}
		}
		return nil
	}
	got, err := chooseInstance(p.Instances, 0, c, nil, instancePick{selfNetNS: p.SelfNetNS, verify: verify, out: &log})
	if err != nil || got == nil {
		t.Fatalf("got %+v, %v", got, err)
	}
	if c.asked != 0 {
		t.Fatalf("one port is one instance: asked with %q", c.labels)
	}
	if got.PID != 1100 || got.Session != "services" {
		t.Fatalf("took pid %d (session %q), want the one that answers on the port", got.PID, got.Session)
	}
	if !strings.Contains(log.String(), "port 8090: 3 tmuxtogo processes") || !strings.Contains(log.String(), "answers on the target's 127.0.0.1:8090") {
		t.Errorf("the log must say which and why:\n%s", log.String())
	}
}

func TestOnePortWithoutVerifyTakesTheLongestRunning(t *testing.T) {
	p := parseProbe(userBoxProbe)
	c := &countingChooser{}
	got, _ := chooseInstance(p.Instances, 0, c, nil, instancePick{selfNetNS: p.SelfNetNS})
	if c.asked != 0 || got.PID != 1100 {
		t.Fatalf("asked %d, took %d", c.asked, got.PID)
	}
}

func TestTheProcessOnTheTargetItselfWinsItsPort(t *testing.T) {
	insts := []instance{
		{PID: 1, Port: 8090, NetNS: "net:[9]", UptimeSec: 999999},
		{PID: 2, Port: 8090, NetNS: "net:[1]", UptimeSec: 5},
	}
	c := &countingChooser{}
	got, _ := chooseInstance(insts, 0, c, nil, instancePick{selfNetNS: "net:[1]",
		verify: func(int, []instance) *instance { t.Fatal("no verify needed"); return nil }})
	if c.asked != 0 || got.PID != 2 {
		t.Fatalf("asked %d, took pid %d; want the one in the target's own network namespace", c.asked, got.PID)
	}
}

func TestTwoPortsAskAndTheAnswerIsRemembered(t *testing.T) {
	insts := []instance{
		{PID: 10, Port: 8090, Session: "services", UptimeSec: 7200},
		{PID: 11, Port: 8090, Session: "dev"}, // another container's, same number
		{PID: 20, Port: 9000, Session: "scratch"},
	}
	var saved *rememberedInstance
	pick := instancePick{remember: func(r rememberedInstance) { saved = &r }}
	c := &countingChooser{answer: 1}
	got, err := chooseInstance(insts, 0, c, nil, pick)
	if err != nil || got.Port != 9000 {
		t.Fatalf("got %+v, %v", got, err)
	}
	if c.asked != 1 || len(c.labels) != 2 {
		t.Fatalf("one row per port: %d rows %q", len(c.labels), c.labels)
	}
	if !strings.HasPrefix(c.labels[0], "port 8090 (pid 10") || !strings.HasPrefix(c.labels[1], "port 9000 (pid 20") {
		t.Errorf("rows: %q", c.labels)
	}
	if saved == nil || *saved != (rememberedInstance{Port: 9000, Ports: "8090,9000"}) {
		t.Fatalf("remembered %+v", saved)
	}

	// The same ports next time: no question, the same answer.
	again := &countingChooser{}
	var log bytes.Buffer
	got, _ = chooseInstance(insts, 0, again, nil, instancePick{remembered: saved, out: &log})
	if again.asked != 0 || got.Port != 9000 {
		t.Fatalf("asked %d, took %d", again.asked, got.Port)
	}
	if !strings.Contains(log.String(), "as last time: using port 9000") {
		t.Errorf("log: %s", log.String())
	}

	// A changed set (another instance on 9100) asks again.
	changed := append(insts, instance{PID: 30, Port: 9100})
	third := &countingChooser{}
	if _, err := chooseInstance(changed, 0, third, nil, instancePick{remembered: saved}); err != nil {
		t.Fatal(err)
	}
	if third.asked != 1 {
		t.Fatalf("a changed set of instances must ask again")
	}
}

func TestGroupedSessionsAreNeverCandidates(t *testing.T) {
	probe := probeNothingRunning + `TTGL_SESSION=3 1 100 services
TTGL_SESSION=3 0 300 web-v-a1b2c3
TTGL_SESSION=3 0 200 web-k9x8
TTGL_SESSION=1 0 50 notes
TTGL_SESSIONGROUP=1|services|services
TTGL_SESSIONGROUP=1|services|web-v-a1b2c3
TTGL_SESSIONGROUP=1|services|web-k9x8
TTGL_SESSIONGROUP=0||notes
`
	p := parseProbe(probe)
	if strings.Join(p.Sessions, ",") != "services,notes" {
		t.Fatalf("sessions %v: the split region's and the view's sessions must not be candidates", p.Sessions)
	}
	// tmux attach's own pick would have taken the most recent: a view's session.
	name, _, _ := pickSession("", p, nil)
	if strings.HasPrefix(name, "web-") {
		t.Fatalf("picked %q", name)
	}
	// A renamed base keeps its group's old name: not taken for a derived one.
	renamed := parseProbe(probeNothingRunning + "TTGL_SESSION=3 0 100 svc\nTTGL_SESSION=3 0 300 web-v-1\n" +
		"TTGL_SESSIONGROUP=1|services|svc\nTTGL_SESSIONGROUP=1|services|web-v-1\n")
	if strings.Join(renamed.Sessions, ",") != "svc" {
		t.Fatalf("renamed base: %v", renamed.Sessions)
	}
}

// verifyListener asks each process for its own page on the port the tunnel
// reaches: only the listener's own path and credential get one.
func TestVerifyListenerFindsTheOneThatAnswers(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, pw, ok := r.BasicAuth()
		if !ok || u != "me" || pw != "secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.URL.Path != "/sekrit/" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
	}))
	defer srv.Close()
	_, ps, _ := net.SplitHostPort(srv.Listener.Addr().String())
	port, _ := strconv.Atoi(ps)
	members := []instance{
		{PID: 2200, Port: port, Credential: "wt:wt"},
		{PID: 1100, Port: port, Credential: "me:secret", Path: "sekrit"},
		{PID: 2300, Port: port, NoAuth: true},
	}
	tr := &testTransport{target: "localhost", local: true}
	got := verifyListener(context.Background(), tr, port, members)
	if got == nil || got.PID != 1100 {
		t.Fatalf("got %+v, want pid 1100", got)
	}
	// Only one could not be asked (its password is unreadable) and every other
	// was refused: that one.
	members = []instance{{PID: 2200, Port: port, Credential: "wt:wt"}, {PID: 1100, Port: port}}
	if got := verifyListener(context.Background(), tr, port, members); got == nil || got.PID != 1100 {
		t.Fatalf("got %+v, want the one that could not be asked", got)
	}
}
