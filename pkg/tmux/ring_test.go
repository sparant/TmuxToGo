package tmux

import (
	"fmt"
	"strings"
	"testing"
)

func ringController() (*Controller, *fakeBuffers) {
	f := newFakeBuffers()
	return newControllerWithRunner("s", false, "", f.run), f
}

func bufText(f *fakeBuffers, name string) (string, bool) {
	t, ok := f.text[name]
	return t, ok
}

func TestReadRingDefaultsWhenUnset(t *testing.T) {
	c, _ := ringController()
	st, err := c.ReadRing()
	if err != nil || st.Size != 10 || st.Next != 1 || st.Pins == nil || len(st.Pins) != 0 {
		t.Fatalf("defaults: %v %#v", err, st)
	}
}

func TestParseRingStateClampsAndFilters(t *testing.T) {
	st := parseRingState("99", "60", "ab1,bad id,ab1,zz9,")
	if st.Size != 50 || st.Next != 1 || strings.Join(st.Pins, ",") != "ab1,zz9" {
		t.Fatalf("parse: %#v", st)
	}
	if st := parseRingState("2", "3", ""); st.Size != 5 || st.Next != 3 {
		t.Fatalf("min size: %#v", st)
	}
	if st := parseRingState("x", "x", "x!"); st.Size != 10 || st.Next != 1 || len(st.Pins) != 0 {
		t.Fatalf("junk: %#v", st)
	}
}

func TestSetSlotWritesTheNamedBufferAndMovesTheWriteSlot(t *testing.T) {
	c, f := ringController()
	ref, err := c.SetSlot(3, "hello", 4)
	if err != nil || ref.Name != "ttg-clip-03" {
		t.Fatalf("SetSlot: %v %#v", err, ref)
	}
	if got, _ := bufText(f, "ttg-clip-03"); got != "hello" {
		t.Fatalf("slot text %q", got)
	}
	if f.opts["@ttg_clip_next"] != "4" {
		t.Fatalf("write slot %q", f.opts["@ttg_clip_next"])
	}
	// Overwriting the same slot replaces, never doubles.
	if _, err := c.SetSlot(3, "again", 0); err != nil || len(f.bufs) != 1 {
		t.Fatalf("overwrite: %v %#v", err, f.bufs)
	}
	if f.opts["@ttg_clip_next"] != "4" {
		t.Fatalf("next 0 must leave the write slot alone, got %q", f.opts["@ttg_clip_next"])
	}
}

func TestSetSlotRefusesOutsideTheRingAndBadText(t *testing.T) {
	c, _ := ringController()
	if _, err := c.SetSlot(0, "x", 0); err == nil {
		t.Fatal("slot 0 must be refused")
	}
	if _, err := c.SetSlot(11, "x", 0); err == nil {
		t.Fatal("slot past the size must be refused")
	}
	if _, err := c.SetSlot(1, "", 0); err == nil {
		t.Fatal("empty text must be refused")
	}
	if _, err := c.SetSlot(1, strings.Repeat("x", MaxSharedBuffer+1), 0); err == nil {
		t.Fatal("oversize text must be refused")
	}
}

func TestClearSlotAndClearRingLeavePinnedAlone(t *testing.T) {
	c, f := ringController()
	c.SetSlot(1, "a", 2)
	c.SetSlot(2, "b", 3)
	c.SetSlot(3, "c", 4)
	f.run("set-buffer", "-b", "ttg-pin-k1", "--", "pinned")
	f.run("set-buffer", "--", "someone else's yank")
	if err := c.ClearSlot(2); err != nil {
		t.Fatal(err)
	}
	if _, ok := bufText(f, "ttg-clip-02"); ok {
		t.Fatal("slot 2 should be gone")
	}
	if err := c.ClearRing(); err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"ttg-clip-01", "ttg-clip-03"} {
		if _, ok := bufText(f, n); ok {
			t.Fatalf("%s should be gone", n)
		}
	}
	if _, ok := bufText(f, "ttg-pin-k1"); !ok {
		t.Fatal("clear all must not touch Pinned")
	}
	if _, ok := bufText(f, "buffer0"); !ok {
		t.Fatal("clear all must not touch buffers that are not slots")
	}
	if err := c.ClearSlot(2); err != nil {
		t.Fatalf("clearing an empty slot is not an error: %v", err)
	}
}

func TestSetNextValidates(t *testing.T) {
	c, f := ringController()
	if err := c.SetNext(7); err != nil || f.opts["@ttg_clip_next"] != "7" {
		t.Fatalf("SetNext: %v %q", err, f.opts["@ttg_clip_next"])
	}
	if err := c.SetNext(11); err == nil {
		t.Fatal("past the size must be refused")
	}
	if f.opts["@ttg_clip_next"] != "7" {
		t.Fatal("a refused move changes nothing")
	}
}

func TestSetSizeShrinkDropsTheHighestSlotsAndWrapsNext(t *testing.T) {
	c, f := ringController()
	for k := 1; k <= 10; k++ {
		c.SetSlot(k, fmt.Sprintf("t%d", k), 0)
	}
	c.SetNext(9)
	if err := c.SetSize(6); err != nil {
		t.Fatal(err)
	}
	if f.opts["@ttg_clip_size"] != "6" {
		t.Fatalf("size %q", f.opts["@ttg_clip_size"])
	}
	for k := 1; k <= 10; k++ {
		_, ok := bufText(f, SlotBufferName(k))
		if (k <= 6) != ok {
			t.Fatalf("slot %d present=%v after shrinking to 6", k, ok)
		}
	}
	if f.opts["@ttg_clip_next"] != "1" {
		t.Fatalf("write slot fell off the end, want 1 got %q", f.opts["@ttg_clip_next"])
	}
	// Growing keeps everything; the size is clamped.
	if err := c.SetSize(99); err != nil || f.opts["@ttg_clip_size"] != "50" {
		t.Fatalf("grow: %v %q", err, f.opts["@ttg_clip_size"])
	}
	if err := c.SetSize(1); err != nil || f.opts["@ttg_clip_size"] != "5" {
		t.Fatalf("min: %v %q", err, f.opts["@ttg_clip_size"])
	}
}

func TestPinMovesTheSlotIntoTheOrderedPinnedList(t *testing.T) {
	c, f := ringController()
	c.SetSlot(2, "keep me", 3)
	ref, err := c.PinSlot(2, "abc1")
	if err != nil || ref.Name != "ttg-pin-abc1" {
		t.Fatalf("PinSlot: %v %#v", err, ref)
	}
	if got, _ := bufText(f, "ttg-pin-abc1"); got != "keep me" {
		t.Fatalf("pin text %q", got)
	}
	if _, ok := bufText(f, "ttg-clip-02"); ok {
		t.Fatal("pinning must empty the slot")
	}
	if f.opts["@ttg_pin_order"] != "abc1" {
		t.Fatalf("order %q", f.opts["@ttg_pin_order"])
	}
	c.SetSlot(4, "second", 0)
	if _, err := c.PinSlot(4, "zz2"); err != nil {
		t.Fatal(err)
	}
	st, _ := c.ReadRing()
	if strings.Join(st.Pins, ",") != "abc1,zz2" {
		t.Fatalf("pins %v", st.Pins)
	}
	if _, err := c.PinSlot(4, "abc1"); err == nil {
		t.Fatal("a taken pin id must be refused")
	}
	if _, err := c.PinSlot(5, "fresh"); err == nil {
		t.Fatal("pinning an empty slot must fail")
	}
	if _, err := c.PinSlot(1, "Bad Id"); err == nil {
		t.Fatal("an unsafe id must be refused")
	}
}

func TestUnpinClearPinnedAndOrderPins(t *testing.T) {
	c, f := ringController()
	for i, id := range []string{"a1", "b2", "c3"} {
		c.SetSlot(i+1, "text "+id, 0)
		if _, err := c.PinSlot(i+1, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.OrderPins([]string{"c3", "a1", "ghost"}); err != nil {
		t.Fatal(err)
	}
	if f.opts["@ttg_pin_order"] != "c3,a1,b2" {
		t.Fatalf("order %q (ghosts dropped, unlisted kept at the end)", f.opts["@ttg_pin_order"])
	}
	if err := c.Unpin("a1"); err != nil {
		t.Fatal(err)
	}
	if _, ok := bufText(f, "ttg-pin-a1"); ok || f.opts["@ttg_pin_order"] != "c3,b2" {
		t.Fatalf("unpin: %q", f.opts["@ttg_pin_order"])
	}
	c.SetSlot(1, "ring stays", 0)
	if err := c.ClearPinned(); err != nil {
		t.Fatal(err)
	}
	if _, ok := f.opts["@ttg_pin_order"]; ok {
		t.Fatal("the order option should be unset")
	}
	for _, n := range []string{"ttg-pin-b2", "ttg-pin-c3"} {
		if _, ok := bufText(f, n); ok {
			t.Fatalf("%s should be gone", n)
		}
	}
	if _, ok := bufText(f, "ttg-clip-01"); !ok {
		t.Fatal("clear Pinned must not touch the ring")
	}
	if err := c.Unpin("a1"); err != nil {
		t.Fatalf("unpinning one already gone is not an error: %v", err)
	}
	if err := c.Unpin("!"); err == nil {
		t.Fatal("bad id")
	}
}

func TestMigrationCopiesTheNewestBuffersIntoSlotsOnce(t *testing.T) {
	c, f := ringController()
	// Oldest first (the fake lists newest first, so each set goes on top).
	for _, txt := range []string{"old1", "old2", "old3", "old4", "old5", "old6", "old7"} {
		f.run("set-buffer", "--", txt)
	}
	f.run("set-buffer", "-b", "tmuxtogo-cap-w1-1731942000123-x", "--", "a capture")
	f.run("set-buffer", "-b", "ttg-pin-q1", "--", "a pin")
	f.opts["@ttg_clip_size"] = "5"
	if err := c.MigrateRing(); err != nil {
		t.Fatal(err)
	}
	for k, want := range map[int]string{1: "old7", 2: "old6", 3: "old5", 4: "old4", 5: "old3"} {
		if got, _ := bufText(f, SlotBufferName(k)); got != want {
			t.Fatalf("slot %d = %q, want %q (newest in slot 1)", k, got, want)
		}
	}
	if _, ok := bufText(f, "buffer0"); !ok {
		t.Fatal("the old buffers are left alone")
	}
	if f.opts["@ttg_clip_migrated"] != "1" {
		t.Fatal("migration must record itself")
	}
	if f.opts["@ttg_clip_next"] != "1" {
		t.Fatalf("a full ring wraps the write slot, got %q", f.opts["@ttg_clip_next"])
	}
	// A second controller on the same server does nothing more.
	sets := f.count("set-buffer")
	c2 := newControllerWithRunner("s", false, "", f.run)
	f.run("set-buffer", "--", "later yank")
	sets++
	if err := c2.MigrateRing(); err != nil || f.count("set-buffer") != sets {
		t.Fatalf("second migration wrote: %v", err)
	}
}

func TestMigrationPartialFillSetsTheWriteSlotAfterTheLastOne(t *testing.T) {
	c, f := ringController()
	f.run("set-buffer", "--", "one")
	f.run("set-buffer", "--", "two")
	if err := c.MigrateRing(); err != nil {
		t.Fatal(err)
	}
	if got, _ := bufText(f, "ttg-clip-01"); got != "two" {
		t.Fatalf("slot 1 = %q", got)
	}
	if f.opts["@ttg_clip_next"] != "3" {
		t.Fatalf("next %q", f.opts["@ttg_clip_next"])
	}
}

func TestMigrationOnAnEmptyServerStillMarksItself(t *testing.T) {
	c, f := ringController()
	if err := c.MigrateRing(); err != nil || f.opts["@ttg_clip_migrated"] != "1" {
		t.Fatalf("empty: %v %v", err, f.opts)
	}
	if _, ok := f.opts["@ttg_clip_next"]; ok {
		t.Fatal("nothing migrated: the write slot is left at its default")
	}
}

func TestIsRingBuffer(t *testing.T) {
	for n, want := range map[string]bool{"ttg-clip-01": true, "ttg-pin-x": true, "buffer0": false, "tmuxtogo-cap-w1-1-x": false} {
		if IsRingBuffer(n) != want {
			t.Fatalf("%s", n)
		}
	}
}
