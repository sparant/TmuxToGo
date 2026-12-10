package main

// `tmuxtogo-launch integrations` and the one-line prompt at launch: a front end
// over pkg/integrations (the stoplight hooks a machine needs; see
// integrations/README.md). The logic takes its transport, streams and the
// integration set as arguments so the tests need no machine.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"text/tabwriter"

	"tmuxtogo/pkg/integrations"
	"tmuxtogo/pkg/launch"
)

// integrationsUI is what the commands read and write.
type integrationsUI struct {
	Out, Err io.Writer
	In       *bufio.Reader
	// Interactive: stdin is a terminal, so questions can be asked.
	Interactive bool
	// Answered is told after each read from the person (the stamper's hook).
	Answered func()
}

func (u integrationsUI) readLine() (string, bool) {
	line, err := u.In.ReadString('\n')
	if u.Answered != nil {
		u.Answered()
	}
	return strings.TrimSpace(line), err == nil || line != ""
}

func (u integrationsUI) confirm(question string) bool {
	fmt.Fprintf(u.Out, "%s [y/N] ", question)
	l, _ := u.readLine()
	switch strings.ToLower(l) {
	case "y", "yes":
		return true
	}
	return false
}

// launcherConfig is ~/.config/tmuxtogo-launch/launcher.json.
type launcherConfig struct {
	Integrations string `json:"integrations,omitempty"` // "ask" (default) or "off"
}

func loadLauncherConfig(dir string) launcherConfig {
	var c launcherConfig
	if b, err := os.ReadFile(filepath.Join(dir, "launcher.json")); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	return c
}

// integrationsMode is the flag if given, else the config file, else "ask".
func integrationsMode(flagValue, configDir string) string {
	if flagValue != "" {
		return flagValue
	}
	if m := loadLauncherConfig(configDir).Integrations; m == "off" || m == "ask" {
		return m
	}
	return "ask"
}

// ---- the command ----

type integrationsArgs struct {
	Action  string // status, apply, update, remove
	IDs     []string
	Host    string
	Yes     bool
	DryRun  bool
	SSH     bool
	Verbose bool
}

const integrationsUsage = `usage: tmuxtogo-launch integrations <status|apply|update|remove> [ids…] [--host <ssh-target>] [--yes] [--dry-run]

  status   what each stoplight integration's state is on the machine
  apply    set up what is missing or out of date (update is the same)
  remove   take the integration's changes out again
`

func parseIntegrationsArgs(argv []string, usageOut io.Writer) (*integrationsArgs, error) {
	a := &integrationsArgs{}
	fs := flag.NewFlagSet("tmuxtogo-launch integrations", flag.ContinueOnError)
	fs.SetOutput(usageOut)
	fs.Usage = func() { fmt.Fprint(usageOut, integrationsUsage) }
	fs.StringVar(&a.Host, "host", "", "ssh target (default: this machine)")
	fs.BoolVar(&a.Yes, "yes", false, "do not ask before applying or removing")
	fs.BoolVar(&a.DryRun, "dry-run", false, "show the changes and make none")
	fs.BoolVar(&a.SSH, "ssh", false, "connect over SSH even when the host is this machine")
	fs.BoolVar(&a.Verbose, "verbose", false, "echo ssh command lines")
	// Flags may come before, between or after the action and the ids.
	var words []string
	for rest := argv; ; {
		if err := fs.Parse(rest); err != nil {
			return nil, err
		}
		if fs.NArg() == 0 {
			break
		}
		words = append(words, fs.Arg(0))
		rest = fs.Args()[1:]
	}
	if len(words) == 0 {
		fs.Usage()
		return nil, errors.New("integrations needs an action: status, apply, update or remove")
	}
	a.Action, a.IDs = words[0], words[1:]
	switch a.Action {
	case "status", "apply", "update", "remove":
	default:
		return nil, fmt.Errorf("unknown integrations action %q (status, apply, update, remove)", a.Action)
	}
	if a.Action == "update" {
		a.Action = "apply" // the script brings the machine to the carried version
	}
	if a.Action == "status" && (a.Yes || a.DryRun) {
		return nil, errors.New("--yes and --dry-run do not apply to status")
	}
	return a, nil
}

func notifyContext() (context.Context, context.CancelFunc) {
	return signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
}

// integrationsCommand is `tmuxtogo-launch integrations …` (argv after the word).
func integrationsCommand(argv []string) int {
	a, err := parseIntegrationsArgs(argv, os.Stderr)
	if err != nil {
		if err != flag.ErrHelp {
			fmt.Fprintln(os.Stderr, "tmuxtogo-launch: "+err.Error())
		}
		return 2
	}
	oargs := []string{}
	if a.SSH {
		oargs = append(oargs, "--ssh")
	}
	if a.Verbose {
		oargs = append(oargs, "--verbose")
	}
	if a.Host != "" {
		oargs = append(oargs, a.Host)
	}
	o, err := launch.ParseArgs(oargs, os.Stderr)
	if err != nil {
		fmt.Fprintln(os.Stderr, "tmuxtogo-launch: "+err.Error())
		return 2
	}
	var d launch.Deps
	if err := chooseTransport(o, &d); err != nil {
		fmt.Fprintln(os.Stderr, "tmuxtogo-launch: "+err.Error())
		return 1
	}
	ctx, stop := notifyContext()
	defer stop()
	defer d.Transport.Shutdown(context.Background())
	ui := integrationsUI{Out: os.Stdout, Err: os.Stderr, In: bufio.NewReader(os.Stdin),
		Interactive: stdinIsTerminal(), Answered: answeredPrompt}
	// A one-shot subcommand: no session and no ladder, so its commands connect.
	t := launch.ConnectOnce(d.Transport, "tmuxtogo-launch integrations")
	if err := runIntegrations(ctx, integrations.Default, t, ui, a); err != nil {
		fmt.Fprintln(os.Stderr, "tmuxtogo-launch: "+err.Error())
		return 1
	}
	return 0
}

func runIntegrations(ctx context.Context, set *integrations.Set, t launch.Transport, ui integrationsUI, a *integrationsArgs) error {
	by := "tmuxtogo-launch " + Version
	if a.Action == "status" {
		rs := checkAll(ctx, set, t, a.IDs)
		verified := verifyAll(ctx, set, t, rs)
		fmt.Fprint(ui.Out, statusTable(rs, verified))
		for _, r := range rs {
			if r.Err != nil {
				return fmt.Errorf("%s: %v", r.ID, r.Err)
			}
		}
		return nil
	}
	rs := checkAll(ctx, set, t, a.IDs)
	var todo []integrations.Result
	for _, r := range rs {
		switch {
		case r.Err != nil:
			return fmt.Errorf("%s: %v", r.ID, r.Err)
		case r.State == integrations.NotApplicable:
			fmt.Fprintf(ui.Out, "%s: does not apply to this machine%s\n", r.ID, detailSuffix(r))
		case a.Action == "apply" && len(a.IDs) == 0 && r.State != integrations.Missing && r.State != integrations.Outdated:
			// Default selection: only what is missing or out of date. A
			// modified or broken one is changed only when named.
			fmt.Fprintf(ui.Out, "%s: %s, left alone (name it to apply anyway)\n", r.ID, r.State)
		case a.Action == "apply" && (r.State == integrations.Current || r.State == integrations.Newer):
			fmt.Fprintf(ui.Out, "%s: %s, nothing to do\n", r.ID, r.State)
		case a.Action == "remove" && (r.State == integrations.Missing):
			fmt.Fprintf(ui.Out, "%s: not set up, nothing to remove\n", r.ID)
		default:
			todo = append(todo, r)
		}
	}
	if len(todo) == 0 {
		return nil
	}
	// Show every change first, then ask once.
	for _, r := range todo {
		var diff string
		var err error
		if a.Action == "remove" {
			diff, err = set.ChangesRemove(ctx, t, r.ID)
		} else {
			diff, err = set.Changes(ctx, t, r.ID)
		}
		if err != nil {
			return fmt.Errorf("%s: %w", r.ID, errTail(err))
		}
		fmt.Fprintf(ui.Out, "== %s (%s)\n%s", r.ID, r.State, withNewline(diff))
	}
	if a.DryRun {
		fmt.Fprintln(ui.Out, "dry run: nothing changed")
		return nil
	}
	if !a.Yes {
		if !ui.Interactive {
			return errors.New("there is no terminal to ask; add --yes to go ahead")
		}
		if !ui.confirm("Apply these changes?") {
			fmt.Fprintln(ui.Out, "nothing changed")
			return nil
		}
	}
	var failed []string
	appliedAny := false
	for _, r := range todo {
		var res integrations.Result
		var err error
		if a.Action == "remove" {
			res, err = set.Remove(ctx, t, r.ID)
		} else {
			res, err = set.Apply(ctx, t, r.ID, by)
		}
		switch {
		case err != nil:
			fmt.Fprintf(ui.Out, "%s: FAILED: %v\n", r.ID, err)
			failed = append(failed, r.ID)
		case res.Skipped != "":
			fmt.Fprintf(ui.Out, "%s: %s\n", r.ID, res.Skipped)
		case a.Action == "remove":
			fmt.Fprintf(ui.Out, "%s: removed\n", r.ID)
		default:
			fmt.Fprintf(ui.Out, "%s: applied (%s)\n", r.ID, res.Carried)
			appliedAny = true
			// Applying by hand takes back an earlier "never on this machine".
			if r.Declined {
				_ = set.Undecline(ctx, t, r.ID)
			}
		}
	}
	if appliedAny {
		fmt.Fprint(ui.Out, takesEffectNote)
	}
	if len(failed) > 0 {
		return fmt.Errorf("failed: %s", strings.Join(failed, ", "))
	}
	return nil
}

// errTail keeps a StepError's stderr tail visible (its Error() carries it).
func errTail(err error) error { return err }

func withNewline(s string) string {
	if s == "" || strings.HasSuffix(s, "\n") {
		return s
	}
	return s + "\n"
}

func detailSuffix(r integrations.Result) string {
	if len(r.Detail) == 0 {
		return ""
	}
	return " (" + strings.Join(r.Detail, "; ") + ")"
}

func checkAll(ctx context.Context, set *integrations.Set, t launch.Transport, ids []string) []integrations.Result {
	return set.Check(ctx, t, ids...)
}

// verifyAll runs verify.sh for each integration that is set up; the answer per
// id is "yes", "no" or "-" (not set up, or nothing to verify).
func verifyAll(ctx context.Context, set *integrations.Set, t launch.Transport, rs []integrations.Result) map[string]string {
	out := map[string]string{}
	for _, r := range rs {
		out[r.ID] = "-"
		if r.Err != nil || (r.State != integrations.Current && r.State != integrations.Outdated && r.State != integrations.Modified) {
			continue
		}
		v, err := set.Verify(ctx, t, r.ID)
		switch {
		case err != nil:
			out[r.ID] = "-"
		case v.OK:
			out[r.ID] = "yes"
		default:
			out[r.ID] = "no"
		}
	}
	return out
}

// statusTable is plain text, one row a integration, with no colour.
func statusTable(rs []integrations.Result, verified map[string]string) string {
	var b strings.Builder
	w := tabwriter.NewWriter(&b, 0, 4, 2, ' ', 0)
	fmt.Fprintln(w, "INTEGRATION\tSTATE\tINSTALLED\tCARRIED\tVERIFIED\tDETAIL")
	for _, r := range rs {
		state, inst, det := string(r.State), r.Installed, strings.Join(r.Detail, "; ")
		if r.Err != nil {
			state, det = "error", r.Err.Error()
		}
		if r.Declined {
			state += " (declined)"
		}
		if inst == "" {
			inst = "-"
		}
		carried := r.Carried
		if carried == "" {
			carried = "-"
		}
		v := verified[r.ID]
		if v == "" {
			v = "-"
		}
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%s\t%s\n", r.ID, state, inst, carried, v, det)
	}
	w.Flush()
	return b.String()
}

// ---- the prompt at launch ----

// stoplightPhrase: "bash is missing, claude is out of date".
func stoplightPhrase(rs []integrations.Result) string {
	var parts []string
	for _, r := range rs {
		switch r.State {
		case integrations.Missing:
			parts = append(parts, r.ID+" is missing")
		case integrations.Outdated:
			parts = append(parts, r.ID+" is out of date")
		}
	}
	return strings.Join(parts, ", ")
}

// takesEffectNote follows every successful apply (user, 2026-12-10): the hooks load when a shell or
// Claude Code starts, so open ones keep the old setup; and people with their own containers or
// setups get the manual steps (the app links the same section).
const takesEffectNote = "stoplights: these take effect in new tmux windows only. Restart open shells and Claude Code sessions,\n" +
	"  or run `source ~/.bashrc` in an open shell. Your own containers or setup? Set them up by hand:\n  " + manualSetupURL + "\n"

// manualSetupURL is the stoplights setup section of the docs on GitHub.
const manualSetupURL = "https://github.com/sparant/TmuxToGo/blob/local-main/docs/stoplights.md#setting-up-the-busyworking-stoplights"

// launchPrompt offers, once, to set up what the machine lacks. It runs only on
// a terminal and with mode "ask", never fails the launch, and a "never" is
// stored on the machine (Decline) so the phone sees it too.
func launchPrompt(ctx context.Context, set *integrations.Set, t launch.Transport, ui integrationsUI, mode, by string) {
	if mode == "off" || !ui.Interactive {
		return
	}
	var offer []integrations.Result
	for _, r := range set.Check(ctx, t) {
		if r.Err != nil || r.Declined {
			continue
		}
		if r.State == integrations.Missing || r.State == integrations.Outdated {
			offer = append(offer, r)
		}
	}
	if len(offer) == 0 {
		return
	}
	fmt.Fprintf(ui.Out, "Stoplights: %s. [a]pply  [s]kip  [n]ever on this machine\n> ", stoplightPhrase(offer))
	line, _ := ui.readLine()
	switch strings.ToLower(line) {
	case "a", "apply":
		applied := false
		for _, r := range offer {
			if _, err := set.Apply(ctx, t, r.ID, by); err != nil {
				fmt.Fprintf(ui.Err, "stoplights: %s: %v\n", r.ID, err)
			} else {
				fmt.Fprintf(ui.Out, "stoplights: %s applied\n", r.ID)
				applied = true
			}
		}
		if applied {
			fmt.Fprint(ui.Out, takesEffectNote)
		}
	case "n", "never":
		for _, r := range offer {
			if err := set.Decline(ctx, t, r.ID); err != nil {
				fmt.Fprintf(ui.Err, "stoplights: could not record the choice for %s: %v\n", r.ID, err)
			}
		}
		fmt.Fprintln(ui.Out, "stoplights: not asking again on this machine (tmuxtogo-launch integrations apply, to change your mind)")
	default:
		fmt.Fprintln(ui.Out, "stoplights: skipped this time")
	}
}
