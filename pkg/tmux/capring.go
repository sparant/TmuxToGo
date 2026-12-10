package tmux

// The captures' RING (worklist item 231): at most N unpinned captures are kept, like
// the clipboard ring (ring.go); pinned captures never drop out and do not count.
//
// State, shared through tmux like the clipboard ring's and read in the same command
// list (ringOptionsArgs), so it rides Layout.Ring:
//
//	@ttg_cap_size  the limit N (default CapRingDefaultSize, clamped to CapRingMin..Max)
//	@ttg_cap_pins  the pinned captures' buffer names, comma separated (a capture name
//	              never holds a comma)
//
// Which capture drops is decided by the last-used order the pages already keep (the
// state blob's `recent` section, captureCache.accessed / SplitManager.mruWalkOrder),
// not by a second list: a capture ranks by its window's recency there, the window of
// the capture being made ranks first (making a capture is a use of its window), ties
// go by capture time (newest kept), and captures of windows that no longer exist rank
// last. The SERVER prunes, once, as a capture is stored (and when the limit is
// lowered), so two pages can never prune twice or disagree.

import (
	"encoding/json"
	"sort"
	"strconv"
	"strings"
)

const (
	CapRingDefaultSize = 10
	CapRingMinSize     = 1
	CapRingMaxSize     = 50

	capSizeOption = "@ttg_cap_size"
	capPinsOption = "@ttg_cap_pins"
)

func clampCapSize(n int) int {
	if n < CapRingMinSize {
		return CapRingMinSize
	}
	if n > CapRingMaxSize {
		return CapRingMaxSize
	}
	return n
}

// parseCapRing reads the two option values into st (CapSize, CapPins).
func parseCapRing(st *RingState, size, pins string) {
	st.CapSize = CapRingDefaultSize
	if n, err := strconv.Atoi(strings.TrimSpace(size)); err == nil {
		st.CapSize = clampCapSize(n)
	}
	st.CapPins = parseCapPins(pins)
}

func parseCapPins(v string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, n := range strings.Split(strings.TrimSpace(v), ",") {
		if _, _, _, ok := ParseCaptureName(n); ok && !seen[n] {
			seen[n] = true
			out = append(out, n)
		}
	}
	return out
}

// readCapRing reads the captures' ring with the clipboard ring's own read.
func (c *Controller) readCapRing() (RingState, error) { return c.ReadRing() }

func (c *Controller) writeCapPins(names []string) error {
	if len(names) == 0 {
		return c.unsetOption(capPinsOption)
	}
	return c.setOption(capPinsOption, strings.Join(names, ","))
}

// capInfo is one capture buffer, as the prune ranks it.
type capInfo struct {
	name     string
	windowID string
	ms       int64
}

// CaptureDrops is the prune rule, pure: which captures go so that at most `limit`
// unpinned ones stay. recency maps a window id to its last-used sequence (higher =
// more recent; absent = never used); live is the set of windows that exist (nil:
// unknown, every window counts as live); top is the window ranked above all others
// (the one a capture is being made of; "" for none).
func CaptureDrops(caps []capInfo, pinned map[string]bool, limit int, recency map[string]int64, live map[string]bool, top string) []string {
	type ranked struct {
		capInfo
		class int // 0 top, 1 live, 2 gone
		seq   int64
	}
	var list []ranked
	for _, c := range caps {
		if pinned[c.name] {
			continue
		}
		r := ranked{capInfo: c, class: 1, seq: recency[c.windowID]}
		switch {
		case top != "" && c.windowID == top:
			r.class = 0
		case live != nil && !live[c.windowID]:
			r.class = 2
		}
		list = append(list, r)
	}
	if len(list) <= limit {
		return nil
	}
	sort.SliceStable(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if a.class != b.class {
			return a.class < b.class
		}
		if a.seq != b.seq {
			return a.seq > b.seq
		}
		if a.ms != b.ms {
			return a.ms > b.ms
		}
		return a.name > b.name
	})
	out := make([]string, 0, len(list)-limit)
	for _, r := range list[limit:] {
		out = append(out, r.name)
	}
	return out
}

// windowRecency reads the last-used order the pages record: the `recent` section of
// the state blob this connection reads (its view profile's, then the seed's, then
// @ttg_state; stateReadOrder), as window id -> sequence. Entries that are not window
// ids (a mark's, a capture view's) are left out.
func (c *Controller) windowRecency() map[string]int64 {
	out := map[string]int64{}
	for _, o := range c.stateReadOrder() {
		raw, err := c.readOption(o)
		if err != nil || strings.TrimSpace(raw) == "" || !json.Valid([]byte(raw)) {
			continue
		}
		var blob struct {
			Recent struct {
				Windows [][2]json.RawMessage `json:"windows"`
			} `json:"recent"`
		}
		if json.Unmarshal([]byte(raw), &blob) != nil {
			return out
		}
		for _, e := range blob.Recent.Windows {
			var id string
			var seq int64
			if json.Unmarshal(e[0], &id) != nil || json.Unmarshal(e[1], &seq) != nil {
				continue
			}
			if strings.HasPrefix(id, "@") {
				out[id] = seq
			}
		}
		return out
	}
	return out
}

// liveWindows is every window id on the server, or nil when tmux would not say.
func (c *Controller) liveWindows() map[string]bool {
	out, err := c.runTmux("list-windows", "-a", "-F", "#{window_id}")
	if err != nil {
		return nil
	}
	live := map[string]bool{}
	for _, l := range strings.Split(out, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			live[l] = true
		}
	}
	if len(live) == 0 {
		return nil // "no windows" is not news to act on
	}
	return live
}

// PruneCaptures applies the captures' ring: unpinned captures beyond the limit are
// deleted, least recently used window first. made names the capture just stored (its
// window ranks first; "" when none was). Pins whose capture is gone are dropped from
// the pin list. Returns the deleted buffers' names.
func (c *Controller) PruneCaptures(made string) ([]string, error) {
	ringMu.Lock()
	defer ringMu.Unlock()
	return c.pruneCapturesLocked(made)
}

func (c *Controller) pruneCapturesLocked(made string) ([]string, error) {
	st, err := c.readCapRing()
	if err != nil {
		return nil, err
	}
	refs, err := c.ListBuffers()
	if err != nil {
		return nil, err
	}
	var caps []capInfo
	have := map[string]bool{}
	for _, r := range refs {
		if w, ms, _, ok := ParseCaptureName(r.Name); ok {
			caps = append(caps, capInfo{name: r.Name, windowID: w, ms: ms})
			have[r.Name] = true
		}
	}
	pinned := map[string]bool{}
	keepPins := make([]string, 0, len(st.CapPins))
	for _, p := range st.CapPins {
		if have[p] {
			pinned[p] = true
			keepPins = append(keepPins, p)
		}
	}
	if len(keepPins) != len(st.CapPins) {
		if err := c.writeCapPins(keepPins); err != nil {
			return nil, err
		}
	}
	top := ""
	if w, _, _, ok := ParseCaptureName(made); ok {
		top = w
	}
	unpinned := len(caps) - len(keepPins)
	if unpinned <= st.CapSize {
		return nil, nil
	}
	drops := CaptureDrops(caps, pinned, st.CapSize, c.windowRecency(), c.liveWindows(), top)
	var gone []string
	for _, n := range drops {
		if n == made {
			continue // never the capture being made
		}
		if _, err := c.runTmux("delete-buffer", "-b", n); err != nil {
			return gone, err
		}
		gone = append(gone, n)
	}
	return gone, nil
}

// SetCapSize changes the captures' limit (clamped) and prunes to it at once, as the
// clipboard ring's SetSize drops the slots above a smaller size.
func (c *Controller) SetCapSize(n int) error {
	ringMu.Lock()
	defer ringMu.Unlock()
	if err := c.setOption(capSizeOption, strconv.Itoa(clampCapSize(n))); err != nil {
		return err
	}
	_, err := c.pruneCapturesLocked("")
	return err
}

// PinCapture keeps a capture out of the ring: it never drops and does not count.
func (c *Controller) PinCapture(name string) error {
	if _, _, _, ok := ParseCaptureName(name); !ok {
		return errNotCapture(name)
	}
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.readCapRing()
	if err != nil {
		return err
	}
	for _, p := range st.CapPins {
		if p == name {
			return nil
		}
	}
	return c.writeCapPins(append(st.CapPins, name))
}

// UnpinCapture returns a capture to the ring. It is not pruned now: the ring is
// applied at the next capture (or limit change), so unpinning never deletes at once.
func (c *Controller) UnpinCapture(name string) error {
	if _, _, _, ok := ParseCaptureName(name); !ok {
		return errNotCapture(name)
	}
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.readCapRing()
	if err != nil {
		return err
	}
	keep := make([]string, 0, len(st.CapPins))
	for _, p := range st.CapPins {
		if p != name {
			keep = append(keep, p)
		}
	}
	if len(keep) == len(st.CapPins) {
		return nil
	}
	return c.writeCapPins(keep)
}

type notCaptureError string

func (e notCaptureError) Error() string {
	return "refused: " + strconv.Quote(string(e)) + " is not a capture name"
}

func errNotCapture(name string) error { return notCaptureError(name) }
