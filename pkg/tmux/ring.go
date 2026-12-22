package tmux

// The clipboard RING and the PINNED list, shared through tmux.
//
// Ring slot k is the paste buffer `ttg-clip-<kk>` (two digits), so every browser —
// and plain tmux — sees the same ring. The write slot and the size are tmux SERVER
// options, @ttg_clip_next (1-based) and @ttg_clip_size. A pinned entry is the buffer
// `ttg-pin-<id>`, outside the ring and open-ended, in the order the option
// @ttg_pin_order lists its ids. Shrinking the size drops the highest slots.
//
// The first time a ring-aware server runs, the newest N buffers that are not slots,
// pins or captures are copied into slots (newest in slot 1) and the old buffers are
// left alone; @ttg_clip_migrated records it was done.
//
// Named buffers are exempt from tmux's buffer-limit, which is wanted here: a slot
// must stay until it is overwritten or cleared.

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

const (
	RingSlotPrefix = "ttg-clip-"
	PinPrefix      = "ttg-pin-"

	RingDefaultSize = 10
	RingMinSize     = 5
	RingMaxSize     = 50

	clipSizeOption     = "@ttg_clip_size"
	clipNextOption     = "@ttg_clip_next"
	clipMigratedOption = "@ttg_clip_migrated"
	pinOrderOption     = "@ttg_pin_order"
)

// pinIDPattern keeps a pin id safe to put in a buffer name and the order option.
var pinIDPattern = regexp.MustCompile(`^[a-z0-9]{1,24}$`)

// ringMu serialises every read-modify-write of the ring options (and migration)
// across all controllers in this process.
var ringMu sync.Mutex

// RingState is what the layout push carries beside the buffer list.
type RingState struct {
	Size int      `json:"size"`
	Next int      `json:"next"` // 1-based write slot
	Pins []string `json:"pins"` // pinned ids, in order
	// The captures' ring (capring.go): its limit and the pinned captures' buffer names.
	CapSize int      `json:"capSize"`
	CapPins []string `json:"capPins"`
}

// SlotBufferName is the paste buffer of ring slot k.
func SlotBufferName(k int) string { return fmt.Sprintf("%s%02d", RingSlotPrefix, k) }

// IsRingBuffer reports whether a buffer name belongs to the ring or Pinned.
func IsRingBuffer(name string) bool {
	return strings.HasPrefix(name, RingSlotPrefix) || strings.HasPrefix(name, PinPrefix)
}

func clampRingSize(n int) int {
	if n < RingMinSize {
		return RingMinSize
	}
	if n > RingMaxSize {
		return RingMaxSize
	}
	return n
}

// parseRingState reads the three option values (any may be empty = unset).
func parseRingState(size, next, order string) RingState {
	st := RingState{Size: RingDefaultSize, Next: 1, Pins: []string{}}
	if n, err := strconv.Atoi(strings.TrimSpace(size)); err == nil {
		st.Size = clampRingSize(n)
	}
	if n, err := strconv.Atoi(strings.TrimSpace(next)); err == nil && n >= 1 && n <= st.Size {
		st.Next = n
	}
	seen := map[string]bool{}
	for _, id := range strings.Split(strings.TrimSpace(order), ",") {
		if pinIDPattern.MatchString(id) && !seen[id] {
			seen[id] = true
			st.Pins = append(st.Pins, id)
		}
	}
	return st
}

// ringOptionsArgs is the command list that reads the ring's options and the
// captures' ring's (capring.go), each followed by a marker line (no option value
// can contain it), as the layout read does.
func ringOptionsArgs() []string {
	return []string{
		"show-options", "-sqv", clipSizeOption, ";", "display-message", "-p", layoutSplit, ";",
		"show-options", "-sqv", clipNextOption, ";", "display-message", "-p", layoutSplit, ";",
		"show-options", "-sqv", pinOrderOption, ";", "display-message", "-p", layoutSplit, ";",
		"show-options", "-sqv", capSizeOption, ";", "display-message", "-p", layoutSplit, ";",
		"show-options", "-sqv", capPinsOption,
	}
}

// ReadRing returns the ring's shared state (defaults for what is unset).
func (c *Controller) ReadRing() (RingState, error) {
	out, err := c.runTmux(ringOptionsArgs()...)
	if err != nil {
		return RingState{}, err
	}
	return parseRingOutput(out), nil
}

// parseRingOutput reads the answer to ringOptionsArgs.
func parseRingOutput(out string) RingState {
	parts := strings.Split(out, layoutSplit+"\n")
	for len(parts) < 5 {
		parts = append(parts, "")
	}
	st := parseRingState(parts[0], parts[1], parts[2])
	parseCapRing(&st, parts[3], parts[4])
	return st
}

func (c *Controller) setOption(name, value string) error {
	_, err := c.runTmux("set-option", "-s", name, value)
	return err
}

func (c *Controller) unsetOption(name string) error {
	_, err := c.runTmux("set-option", "-su", name)
	return err
}

func (c *Controller) readOption(name string) (string, error) {
	out, err := c.runTmux("show-options", "-sqv", name)
	return trimNL(out), err
}

// bufferRefNamed finds one buffer in a fresh list.
func (c *Controller) bufferRefNamed(name string) (BufferRef, error) {
	refs, err := c.ListBuffers()
	if err != nil {
		return BufferRef{}, err
	}
	for _, r := range refs {
		if r.Name == name {
			return r, nil
		}
	}
	return BufferRef{}, fmt.Errorf("no buffer %s after set", name)
}

func (c *Controller) putBuffer(name, text string) (BufferRef, error) {
	if text == "" {
		return BufferRef{}, fmt.Errorf("empty buffer")
	}
	if len(text) > MaxSharedBuffer {
		return BufferRef{}, fmt.Errorf("buffer too large to share (%d bytes, cap %d)", len(text), MaxSharedBuffer)
	}
	if err := c.setBuffer(name, text); err != nil {
		return BufferRef{}, err
	}
	return c.bufferRefNamed(name)
}

// SetSlot stores text in ring slot `slot` and, when next >= 1, moves the write
// slot there in the same step (a copy: write, then advance).
func (c *Controller) SetSlot(slot int, text string, next int) (BufferRef, error) {
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.ReadRing()
	if err != nil {
		return BufferRef{}, err
	}
	if slot < 1 || slot > st.Size {
		return BufferRef{}, fmt.Errorf("slot %d is outside the ring (1-%d)", slot, st.Size)
	}
	ref, err := c.putBuffer(SlotBufferName(slot), text)
	if err != nil {
		return BufferRef{}, err
	}
	if next >= 1 && next <= st.Size {
		if err := c.setOption(clipNextOption, strconv.Itoa(next)); err != nil {
			return ref, err
		}
	}
	return ref, nil
}

// ClearSlot empties one ring slot.
func (c *Controller) ClearSlot(slot int) error {
	if slot < 1 || slot > RingMaxSize {
		return fmt.Errorf("slot %d is outside the ring", slot)
	}
	return c.DeleteBuffer(SlotBufferName(slot))
}

// ClearRing empties every ring slot. Pinned is never touched.
func (c *Controller) ClearRing() error {
	refs, err := c.ListBuffers()
	if err != nil {
		return err
	}
	var first error
	for _, r := range refs {
		if strings.HasPrefix(r.Name, RingSlotPrefix) {
			if err := c.DeleteBuffer(r.Name); err != nil && first == nil {
				first = err
			}
		}
	}
	return first
}

// SetNext moves the write slot.
func (c *Controller) SetNext(slot int) error {
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.ReadRing()
	if err != nil {
		return err
	}
	if slot < 1 || slot > st.Size {
		return fmt.Errorf("slot %d is outside the ring (1-%d)", slot, st.Size)
	}
	return c.setOption(clipNextOption, strconv.Itoa(slot))
}

// SetSize changes the ring's size (clamped). Slots above the new size are
// deleted, and the write slot wraps to 1 if it fell off the end.
func (c *Controller) SetSize(n int) error {
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.ReadRing()
	if err != nil {
		return err
	}
	size := clampRingSize(n)
	if err := c.setOption(clipSizeOption, strconv.Itoa(size)); err != nil {
		return err
	}
	if size < st.Size {
		for k := size + 1; k <= st.Size; k++ {
			if err := c.DeleteBuffer(SlotBufferName(k)); err != nil {
				return err
			}
		}
		if st.Next > size {
			return c.setOption(clipNextOption, "1")
		}
	}
	return nil
}

func validPinID(id string) bool { return pinIDPattern.MatchString(id) }

func (c *Controller) writePinOrder(ids []string) error {
	if len(ids) == 0 {
		return c.unsetOption(pinOrderOption)
	}
	return c.setOption(pinOrderOption, strings.Join(ids, ","))
}

// PinSlot MOVES ring slot `slot` to the pinned entry `id`: the text is copied to
// ttg-pin-<id>, appended to the pin order, and the slot's buffer is deleted.
func (c *Controller) PinSlot(slot int, id string) (BufferRef, error) {
	if !validPinID(id) {
		return BufferRef{}, fmt.Errorf("invalid pin id")
	}
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.ReadRing()
	if err != nil {
		return BufferRef{}, err
	}
	if slot < 1 || slot > st.Size {
		return BufferRef{}, fmt.Errorf("slot %d is outside the ring (1-%d)", slot, st.Size)
	}
	for _, p := range st.Pins {
		if p == id {
			return BufferRef{}, fmt.Errorf("pin %s already exists", id)
		}
	}
	text, err := c.ReadBuffer(SlotBufferName(slot))
	if err != nil {
		return BufferRef{}, fmt.Errorf("slot %d is empty", slot)
	}
	ref, err := c.putBuffer(PinPrefix+id, text)
	if err != nil {
		return BufferRef{}, err
	}
	if err := c.writePinOrder(append(st.Pins, id)); err != nil {
		return ref, err
	}
	return ref, c.DeleteBuffer(SlotBufferName(slot))
}

// Unpin removes one pinned entry (its buffer and its place in the order).
func (c *Controller) Unpin(id string) error {
	if !validPinID(id) {
		return fmt.Errorf("invalid pin id")
	}
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.ReadRing()
	if err != nil {
		return err
	}
	keep := make([]string, 0, len(st.Pins))
	for _, p := range st.Pins {
		if p != id {
			keep = append(keep, p)
		}
	}
	if err := c.DeleteBuffer(PinPrefix + id); err != nil {
		return err
	}
	return c.writePinOrder(keep)
}

// ClearPinned removes every pinned entry. The ring is never touched.
func (c *Controller) ClearPinned() error {
	ringMu.Lock()
	defer ringMu.Unlock()
	refs, err := c.ListBuffers()
	if err != nil {
		return err
	}
	var first error
	for _, r := range refs {
		if strings.HasPrefix(r.Name, PinPrefix) {
			if err := c.DeleteBuffer(r.Name); err != nil && first == nil {
				first = err
			}
		}
	}
	if err := c.unsetOption(pinOrderOption); err != nil && first == nil {
		first = err
	}
	return first
}

// OrderPins sets the pin order. Ids that are not currently pinned are ignored, and
// pinned ids the list leaves out keep their place at the end.
func (c *Controller) OrderPins(ids []string) error {
	ringMu.Lock()
	defer ringMu.Unlock()
	st, err := c.ReadRing()
	if err != nil {
		return err
	}
	have := map[string]bool{}
	for _, p := range st.Pins {
		have[p] = true
	}
	out := make([]string, 0, len(st.Pins))
	for _, id := range ids {
		if have[id] {
			out = append(out, id)
			delete(have, id)
		}
	}
	for _, p := range st.Pins {
		if have[p] {
			out = append(out, p)
		}
	}
	return c.writePinOrder(out)
}

// MigrateRing copies the newest existing buffers into ring slots, once per tmux
// server (@ttg_clip_migrated). Captures, slots and pins are not clips and are left
// out; the old buffers stay. A failure leaves it unmarked, so it is tried again.
func (c *Controller) MigrateRing() error {
	if c.ringMigrated.Load() {
		return nil
	}
	ringMu.Lock()
	defer ringMu.Unlock()
	done, err := c.readOption(clipMigratedOption)
	if err != nil {
		return err
	}
	if done != "" {
		c.ringMigrated.Store(true)
		return nil
	}
	st, err := c.ReadRing()
	if err != nil {
		return err
	}
	refs, err := c.ListBuffers()
	if err != nil {
		return err
	}
	slot := 1
	for _, r := range refs { // newest first
		if slot > st.Size {
			break
		}
		if IsRingBuffer(r.Name) || IsCaptureName(r.Name) || r.Size == 0 || r.Size > MaxSharedBuffer {
			continue
		}
		text, err := c.ReadBuffer(r.Name)
		if err != nil || text == "" {
			continue
		}
		if _, err := c.putBuffer(SlotBufferName(slot), text); err != nil {
			return err
		}
		slot++
	}
	if slot > 1 && slot <= st.Size {
		if err := c.setOption(clipNextOption, strconv.Itoa(slot)); err != nil {
			return err
		}
	} else if slot > st.Size {
		if err := c.setOption(clipNextOption, "1"); err != nil {
			return err
		}
	}
	if err := c.setOption(clipMigratedOption, "1"); err != nil {
		return err
	}
	c.ringMigrated.Store(true)
	return nil
}
