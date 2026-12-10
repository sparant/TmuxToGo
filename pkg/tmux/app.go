package tmux

import (
	"encoding/json"
	"errors"
	"log"
	"time"
)

// Controller glue for app recognition (appkey.go, foreground.go, apprules.go).

// SetAppLayerRules gives this connection the app layer of recognition rules (the
// connected app passes them over the host bridge). They are tried after this
// server's rules and before the built-ins. Validated: a bad rule is refused
// with the reason and the previous layer stays.
func (c *Controller) SetAppLayerRules(in []Rule) error {
	r, err := CompileRules(in)
	if err != nil {
		return err
	}
	c.layoutMu.Lock()
	c.appLayer = r
	c.appLayerGen++
	c.layoutMu.Unlock()
	return nil
}

// SetServerAppRules replaces this server's rules (file + live copy, appkey rules
// doc in apprules.go) and refreshes the layout so the new answer shows at once.
func (c *Controller) SetServerAppRules(in []Rule) error {
	blob, err := ServerRules.Set(in)
	if err != nil {
		return err
	}
	if err := c.SetGlobalOption(AppRulesOption, blob); err != nil {
		return err
	}
	return nil
}

// appRulesNow returns the layered rules (server's, then the app's) and a
// generation that changes when either does.
func (c *Controller) appRulesNow() ([]Rule, uint64) {
	c.appMu.Lock()
	defer c.appMu.Unlock()
	c.mirrorServices()
	srv, gen := ServerRules.Current()
	// No file: the option is the source. Read it at most every 5 s.
	if !ServerRules.HasFile() && time.Since(c.optionRead) > 5*time.Second {
		c.optionRead = time.Now()
		if raw, err := c.GlobalOption(AppRulesOption); err == nil {
			ServerRules.AdoptLive(raw)
			srv, gen = ServerRules.Current()
		}
	} else if ServerRules.HasFile() && c.mirroredGen != gen {
		// The file is the source; the option is its live copy.
		c.mirroredGen = gen
		if blob, err := rulesJSON(srv); err == nil {
			_ = c.SetGlobalOption(AppRulesOption, blob)
		}
	}
	c.layoutMu.RLock()
	extra, egen := c.appLayer, c.appLayerGen
	c.layoutMu.RUnlock()
	if len(extra) == 0 {
		return srv, gen<<20 | egen
	}
	all := make([]Rule, 0, len(srv)+len(extra))
	all = append(append(all, srv...), extra...)
	return all, gen<<20 | egen
}

// probeNow is this controller's probe, made on first use.
func (c *Controller) probeNow() *AppProbe {
	c.appMu.Lock()
	defer c.appMu.Unlock()
	if c.appProbe == nil {
		c.appProbe = NewAppProbe()
	}
	return c.appProbe
}

// ErrNoActivePane: a trace was asked for with no active pane in the layout.
var ErrNoActivePane = errors.New("no active pane")

// AppTrace answers one trace request (TmuxAppTraceRequest): the active pane's argv read
// fresh, traced against this server's applications (or, when hasServer, the server
// applications the editor sent instead, for this answer only) and then the app's own
// (mine), both as drafts where they came from the editor. The argv lives only in the
// returned trace; nothing is cached, stored or logged.
func (c *Controller) AppTrace(mine, server []Application, hasServer bool) (AppTrace, error) {
	l := c.GetLayout()
	var pane *Pane
	if l != nil {
		for wi := range l.Windows {
			w := &l.Windows[wi]
			if w.ID != l.ActiveWinID {
				continue
			}
			for pi := range w.Panes {
				if w.Panes[pi].ID == l.ActivePaneID {
					pane = &w.Panes[pi]
				}
			}
		}
	}
	if pane == nil {
		return AppTrace{}, ErrNoActivePane
	}
	argv, source := c.probeNow().Argv(*pane)
	// The editor is looking: the next refresh recognises afresh rather than
	// reusing the last answer.
	c.recogForce.Store(true)
	var rules []Rule
	if hasServer {
		rules = DraftRules(server, "server")
	} else {
		rules, _ = ServerRules.Current()
	}
	rules = append(append([]Rule(nil), rules...), DraftRules(mine, "mine")...)
	if source == "name" {
		argv = nil // detectApp falls back to the name and the title itself
	}
	t := detectApp(argv, source, *pane, rules)
	return t, nil
}

// SetSequenceGroups replaces this server's applications and the app's groups (the
// sequences file's "applications" and "seqGroups", with the "appRules" mirror) and
// refreshes the option's live copy.
func (c *Controller) SetSequenceGroups(apps []Application, groups json.RawMessage) error {
	blob, err := ServerRules.SetApplications(apps, groups)
	if err != nil {
		return err
	}
	return c.SetGlobalOption(AppRulesOption, blob)
}

// recogKey is what a recognition depends on that a refresh can see.
type recogKey struct {
	paneID  string
	pid     int
	command string
	title   string // the title rule's key (apptitle.go), never the title
	rules   uint64
}

// recogniseActive fills layout.ActivePaneApp for the active pane of the active window.
//
// It recognises (AppProbe.Recognise: one /proc read in the normal case, the argv
// only when that changed) only when the active pane, its pid, its command, the key
// its title names (apptitle.go) or the rules in force differ from the last time, or a trace asked for it (AppTrace).
// Otherwise the last answer is reused: a refresh is not a reason to look again
// (item 246), and the layout watcher's ttg-panes subscription refreshes as soon as
// a pane's command or pid changes.
func (c *Controller) recogniseActive(layout *Layout) {
	for _, w := range layout.Windows {
		if w.ID != layout.ActiveWinID {
			continue
		}
		for _, p := range w.Panes {
			if p.ID != layout.ActivePaneID {
				continue
			}
			rules, gen := c.appRulesNow()
			k := recogKey{paneID: p.ID, pid: p.PID, command: p.Command, title: titleKey(p.Title), rules: gen}
			force := c.recogForce.Swap(false)
			c.recogMu.Lock()
			defer c.recogMu.Unlock()
			if c.recogValid && c.recogKey == k && !force {
				info := c.recogInfo
				layout.ActivePaneApp = &info
				return
			}
			info := c.probeNow().Recognise(p, rules, gen)
			c.recognised.Add(1)
			if !c.recogValid || c.recogInfo.Key != info.Key || c.recogInfo.Source != info.Source {
				// The diagnostic (item 279): the key and the signal that named it, never
				// the command line or the title.
				log.Printf("app: %s via %s (pane %s)", info.Key, info.Source, p.ID)
			}
			c.recogKey, c.recogInfo, c.recogValid = k, info, true
			layout.ActivePaneApp = &info
			return
		}
	}
}

// SetServerSequences replaces this server's layer of sequences (the sequences file's
// "sequences" and "groups" keys). Every client sees it on its next layout push.
func (c *Controller) SetServerSequences(seqs, groups json.RawMessage) error {
	return ServerSequences.Set(seqs, groups)
}
