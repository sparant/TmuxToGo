package tmux

import (
	"encoding/json"
	"errors"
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
		c.appProbe.probe.tmux = c.runTmux // same socket as every other command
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
	var rules []Rule
	if hasServer {
		rules = DraftRules(server, "server")
	} else {
		rules, _ = ServerRules.Current()
	}
	rules = append(append([]Rule(nil), rules...), DraftRules(mine, "mine")...)
	t := Trace(argv, rules)
	t.Source = source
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

// recogniseActive fills layout.ActivePaneApp for the active pane of the active window.
func (c *Controller) recogniseActive(layout *Layout) {
	probe := c.probeNow()
	for _, w := range layout.Windows {
		if w.ID != layout.ActiveWinID {
			continue
		}
		for _, p := range w.Panes {
			if p.ID == layout.ActivePaneID {
				rules, gen := c.appRulesNow()
				info := probe.Recognise(p, rules, gen)
				layout.ActivePaneApp = &info
				return
			}
		}
	}
}

// SetServerSequences replaces this server's layer of sequences (the sequences file's
// "sequences" and "groups" keys). Every client sees it on its next layout push.
func (c *Controller) SetServerSequences(seqs, groups json.RawMessage) error {
	return ServerSequences.Set(seqs, groups)
}
