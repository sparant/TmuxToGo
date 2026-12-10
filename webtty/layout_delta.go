package webtty

import (
	"encoding/json"
	"fmt"
	"sync"

	"tmuxtogo/pkg/tmux"
)

// layoutSent is what this connection's browser holds of the layout: the last
// layout sent in full, split into its activity clocks and everything else.
//
// Why split: #{window_activity} is a per-second clock for every window on the
// tmux server. While any window anywhere prints — a log tail, a build, an agent
// at work — it moves every second, and with it the layout JSON. Sent whole, that
// was the entire layout (every window of every session, the @ttg_state blob) once
// a second to every connection, which is most of what an idle page cost on the
// wire. The clocks now go as a TmuxActivityUpdate naming only the windows whose
// clock moved; the layout goes in full only when something else in it changed.
type layoutSent struct {
	// mu is held across the comparison AND the write, so the baseline always
	// describes the last frame the browser received, in the order it received it.
	mu       sync.Mutex
	rest     []byte            // JSON of the layout with every activity clock removed
	activity map[string]string // window id -> #{window_activity}
	valid    bool              // false until a full layout has been sent
}

// splitActivity returns the layout's JSON with the activity clocks taken out,
// and the clocks themselves keyed by window id. The layout is shared with the
// controller and other connections, so it is copied, never edited.
func splitActivity(l *tmux.Layout) ([]byte, map[string]string, error) {
	activity := make(map[string]string, len(l.AllActivity)+len(l.Windows))
	for _, w := range l.Windows {
		if w.Activity != "" {
			activity[w.ID] = w.Activity
		}
	}
	// The server-wide map wins over the session list: the two come from separate
	// list-windows calls in one refresh, and the browser applies one value per id.
	for id, a := range l.AllActivity {
		activity[id] = a
	}

	rest := *l
	rest.AllActivity = nil
	rest.Windows = make([]tmux.Window, len(l.Windows))
	for i, w := range l.Windows {
		w.Activity = ""
		rest.Windows[i] = w
	}
	if l.AllWindows != nil {
		rest.AllWindows = make([]tmux.WindowRef, len(l.AllWindows))
		for i, w := range l.AllWindows {
			w.Activity = ""
			rest.AllWindows[i] = w
		}
	}
	data, err := json.Marshal(&rest)
	return data, activity, err
}

// activityChanges is what changed from was to now, or ok=false when the two do
// not cover the same windows — a window came or went, which a delta cannot say
// and the full layout will.
func activityChanges(was, now map[string]string) (changed map[string]string, ok bool) {
	if len(was) != len(now) {
		return nil, false
	}
	changed = map[string]string{}
	for id, a := range now {
		old, had := was[id]
		if !had {
			return nil, false
		}
		if old != a {
			changed[id] = a
		}
	}
	return changed, true
}

// SendTmuxLayout sends the current tmux layout to the client, in full.
func (wt *WebTTY) SendTmuxLayout() error {
	return wt.sendLayout(true)
}

// SendTmuxLayoutChanges sends what changed since the last layout this client
// was sent: the full layout if anything but activity clocks changed, a
// TmuxActivityUpdate if only clocks moved, nothing if nothing did.
func (wt *WebTTY) SendTmuxLayoutChanges() error {
	return wt.sendLayout(false)
}

func (wt *WebTTY) sendLayout(full bool) error {
	if wt.tmuxCtrl == nil {
		return nil
	}
	layout := wt.tmuxCtrl.GetLayout()
	if layout == nil {
		return nil
	}

	rest, activity, err := splitActivity(layout)
	if err != nil {
		return fmt.Errorf("failed to marshal tmux layout: %w", err)
	}

	s := &wt.layoutSent
	s.mu.Lock()
	defer s.mu.Unlock()

	if !full && s.valid && string(rest) == string(s.rest) {
		changed, ok := activityChanges(s.activity, activity)
		if ok {
			if len(changed) == 0 {
				return nil
			}
			data, err := json.Marshal(changed)
			if err != nil {
				return fmt.Errorf("failed to marshal tmux activity: %w", err)
			}
			if err := wt.masterWrite(append([]byte{TmuxActivityUpdate}, data...)); err != nil {
				return err
			}
			s.activity = activity
			return nil
		}
	}

	data, err := json.Marshal(layout)
	if err != nil {
		return fmt.Errorf("failed to marshal tmux layout: %w", err)
	}
	if err := wt.masterWrite(append([]byte{TmuxLayoutUpdate}, data...)); err != nil {
		return err
	}
	s.rest, s.activity, s.valid = rest, activity, true
	return nil
}
