package webtty

import (
	"encoding/json"
	"strings"
	"testing"

	"tmuxtogo/pkg/tmux"
)

// The contract under test: while only activity clocks move, the poller sends
// only the clocks that moved; anything else that changes sends the layout in
// full; nothing changing sends nothing. And the full layout is still whole —
// the clocks are taken out of the comparison, never out of what is sent.

func deltaLayout(act1, act9 string) *tmux.Layout {
	return &tmux.Layout{
		SessionName: "services",
		Windows: []tmux.Window{
			{ID: "@1", Name: "logs", Activity: act1, Panes: []tmux.Pane{{ID: "%1"}}},
			{ID: "@2", Name: "shell", Activity: "100"},
		},
		AllWindows: []tmux.WindowRef{
			{ID: "@1", Session: "services", Name: "logs", Activity: act1},
			{ID: "@2", Session: "services", Name: "shell", Activity: "100"},
			{ID: "@9", Session: "editors", Name: "claude", Activity: act9},
		},
		AllActivity: map[string]string{"@1": act1, "@2": "100", "@9": act9},
		State:       json.RawMessage(`{"rev":4,"recentTabs":["@1","@2","@9"]}`),
	}
}

func TestLayoutChangesSendsOnlyMovedActivity(t *testing.T) {
	wt, m, ctrl := newFailingWebTTY(t, deltaLayout("100", "50"))
	frames := func() [][]byte { return m.sent() }

	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	if got := frames(); len(got) != 1 || got[0][0] != TmuxLayoutUpdate {
		t.Fatalf("first send must be the full layout, got %q", got)
	}

	// Nothing changed: nothing goes out.
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	if got := frames(); len(got) != 1 {
		t.Fatalf("an unchanged layout sent %d more frames", len(got)-1)
	}

	// Two clocks move: one small frame naming just those windows.
	ctrl.layout = deltaLayout("107", "60")
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	got := frames()
	if len(got) != 2 || got[1][0] != TmuxActivityUpdate {
		t.Fatalf("moved clocks must send a TmuxActivityUpdate, got %q", got)
	}
	var changed map[string]string
	if err := json.Unmarshal(got[1][1:], &changed); err != nil {
		t.Fatal(err)
	}
	if want := map[string]string{"@1": "107", "@9": "60"}; len(changed) != 2 ||
		changed["@1"] != want["@1"] || changed["@9"] != want["@9"] {
		t.Fatalf("activity frame %v, want %v", changed, want)
	}

	// The baseline moved with it: the same clocks again send nothing.
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	if got := frames(); len(got) != 2 {
		t.Fatalf("clocks already sent were sent again: %q", got[2:])
	}

	// Something other than a clock changes: the full layout, clocks included.
	l := deltaLayout("108", "60")
	l.Windows[1].Name = "renamed"
	ctrl.layout = l
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	got = frames()
	if len(got) != 3 || got[2][0] != TmuxLayoutUpdate {
		t.Fatalf("a rename must send the full layout, got %q", got[2:])
	}
	var full tmux.Layout
	if err := json.Unmarshal(got[2][1:], &full); err != nil {
		t.Fatal(err)
	}
	if full.AllActivity["@1"] != "108" || full.Windows[0].Activity != "108" || full.AllWindows[0].Activity != "108" {
		t.Fatalf("the full layout lost its activity clocks: %+v", full)
	}
}

func TestLayoutChangesNeverEditsTheSharedLayout(t *testing.T) {
	l := deltaLayout("100", "50")
	wt, _, _ := newFailingWebTTY(t, l)
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	if l.AllActivity["@1"] != "100" || l.Windows[0].Activity != "100" || l.AllWindows[0].Activity != "100" {
		t.Fatalf("splitting the clocks out edited the controller's layout: %+v", l)
	}
}

func TestLayoutChangesSendsFullWhenAWindowComesOrGoes(t *testing.T) {
	wt, m, ctrl := newFailingWebTTY(t, deltaLayout("100", "50"))
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	// A window gone from the activity map alone (the directory unchanged) is
	// still something a delta cannot say.
	l := deltaLayout("100", "50")
	delete(l.AllActivity, "@9")
	l.AllWindows[2].Activity = ""
	ctrl.layout = l
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	if got := m.sent(); len(got) != 2 || got[1][0] != TmuxLayoutUpdate {
		t.Fatalf("a window leaving the clocks must send the full layout, got %q", got)
	}
}

func TestFullLayoutSendResetsTheBaseline(t *testing.T) {
	wt, m, ctrl := newFailingWebTTY(t, deltaLayout("100", "50"))
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	// A command's afterCmd sends the full layout with new clocks…
	ctrl.layout = deltaLayout("101", "50")
	if err := wt.SendTmuxLayout(); err != nil {
		t.Fatal(err)
	}
	// …so the poller, seeing the same, has nothing to add.
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	if got := m.sent(); len(got) != 2 {
		t.Fatalf("the poller re-sent what a full send already delivered: %q", got[2:])
	}
}

// A pane title changing — a TUI's spinner, about once a second — is not a
// layout change: titles are not sent, so nothing goes out.
func TestLayoutChangesIgnorePaneTitles(t *testing.T) {
	titled := func(title string) *tmux.Layout {
		l := deltaLayout("100", "50")
		l.Windows[0].Panes[0].Title = title
		return l
	}
	wt, m, ctrl := newFailingWebTTY(t, titled("◑ spinner-title"))
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	ctrl.layout = titled("◐ spinner-title")
	if err := wt.SendTmuxLayoutChanges(); err != nil {
		t.Fatal(err)
	}
	got := m.sent()
	if len(got) != 1 {
		t.Fatalf("a title change sent %d more frames", len(got)-1)
	}
	if strings.Contains(string(got[0]), "spinner-title") {
		t.Errorf("the layout carries the pane title: %s", got[0])
	}
}
