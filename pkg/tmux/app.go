package tmux

import (
	"encoding/json"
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

// recogniseActive fills layout.ActivePaneApp for the active pane of the active window.
func (c *Controller) recogniseActive(layout *Layout) {
	c.appMu.Lock()
	if c.appProbe == nil {
		c.appProbe = NewAppProbe()
	}
	probe := c.appProbe
	c.appMu.Unlock()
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
