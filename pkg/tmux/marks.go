package tmux

// Scrollback marks, kept in tmux.
//
// All marks live in ONE server-scoped user option, @webtmux-marks, holding a
// compact JSON array (one object per mark; the page owns their shape, the server
// only reads each one's "id"). The option is read with the layout, so every
// browser sees the same marks after a refresh, and a change made in one reaches
// the others on their next layout push.
//
// Why on the layout push and not a message of its own: the push is already
// delta-gated per connection (webtty/layout_delta.go sends the layout in full
// only when something other than an activity clock changed), so the marks cost
// bytes only when they change or the layout does, like the @wt_state blob beside
// them; and the list is small (MaxMarks marks, a few hundred bytes each, capped
// at MaxMarksBytes). The read shares one tmux command list with @wt_state.
//
// Writes are PATCHES (put these marks, remove those ids) applied under a lock to
// what tmux holds, never a whole-list replace, so two browsers marking at once
// do not undo each other.

import (
	"encoding/json"
	"sync"
)

// marksMu serialises PatchMarks. Package-level, not per Controller: every browser
// connection has a Controller of its own, and they all patch the same option.
var marksMu sync.Mutex

// MarksOption is the tmux server option that holds the marks.
const MarksOption = "@webtmux-marks"

const (
	// MaxMarks mirrors the page's MAX_MARKS: the oldest marks go first.
	MaxMarks = 100
	// MaxMarksBytes keeps the option under one argv element (Linux caps one at
	// 128 KiB) and the layout push small; the oldest marks go until it fits.
	MaxMarksBytes = 96 * 1024
)

// applyMarksPatch applies a patch to the marks cur holds (a JSON array, or empty
// for none) and returns the new array — in order, oldest first — or "" when no
// marks are left. A put replaces the mark with its id, or is appended; entries
// that are not objects with a string id are ignored.
func applyMarksPatch(cur string, put []json.RawMessage, remove []string) string {
	type entry struct {
		id  string
		raw json.RawMessage
	}
	idOf := func(raw json.RawMessage) (string, bool) {
		var m struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(raw, &m) != nil || m.ID == "" {
			return "", false
		}
		return m.ID, true
	}
	var entries []entry
	var have []json.RawMessage
	if cur != "" && json.Unmarshal([]byte(cur), &have) == nil {
		for _, raw := range have {
			if id, ok := idOf(raw); ok {
				entries = append(entries, entry{id, raw})
			}
		}
	}
	gone := make(map[string]bool, len(remove))
	for _, id := range remove {
		gone[id] = true
	}
	kept := entries[:0]
	for _, e := range entries {
		if !gone[e.id] {
			kept = append(kept, e)
		}
	}
	entries = kept
	for _, raw := range put {
		id, ok := idOf(raw)
		if !ok || gone[id] {
			continue
		}
		raw = append(json.RawMessage(nil), raw...)
		replaced := false
		for i := range entries {
			if entries[i].id == id {
				entries[i].raw = raw
				replaced = true
				break
			}
		}
		if !replaced {
			entries = append(entries, entry{id, raw})
		}
	}
	for len(entries) > MaxMarks {
		entries = entries[1:]
	}
	for {
		if len(entries) == 0 {
			return ""
		}
		out := make([]json.RawMessage, len(entries))
		for i, e := range entries {
			out[i] = e.raw
		}
		data, err := json.Marshal(out)
		if err != nil {
			return ""
		}
		if len(data) <= MaxMarksBytes {
			return string(data)
		}
		entries = entries[1:]
	}
}

// PatchMarks applies a patch to the marks option. Serialised, because it reads
// the option and writes it back.
func (c *Controller) PatchMarks(put []json.RawMessage, remove []string) error {
	marksMu.Lock()
	defer marksMu.Unlock()
	cur, err := c.runTmux("show-options", "-sqv", MarksOption)
	if err != nil {
		return err
	}
	next := applyMarksPatch(trimNL(cur), put, remove)
	if next == "" {
		_, err = c.runTmux("set-option", "-su", MarksOption)
		return err
	}
	_, err = c.runTmux("set-option", "-s", MarksOption, next)
	return err
}

func trimNL(s string) string {
	for len(s) > 0 && (s[len(s)-1] == '\n' || s[len(s)-1] == '\r') {
		s = s[:len(s)-1]
	}
	return s
}
