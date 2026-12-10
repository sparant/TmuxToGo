package tmux

import (
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"
)

func cap231(w string, ms int64) capInfo {
	n, _ := CaptureName(w, ms, "x")
	return capInfo{name: n, windowID: w, ms: ms}
}

func names(cs ...capInfo) []string {
	out := []string{}
	for _, c := range cs {
		out = append(out, c.name)
	}
	return out
}

func TestCaptureDropsLeastRecentWindowFirstOldestWithin(t *testing.T) {
	a1, a2 := cap231("@1", 1000000000001), cap231("@1", 1000000000002)
	b1, b2 := cap231("@2", 1000000000003), cap231("@2", 1000000000004)
	caps := []capInfo{a1, a2, b1, b2}
	rec := map[string]int64{"@1": 9, "@2": 3} // @1 used more recently, though its captures are older
	got := CaptureDrops(caps, nil, 3, rec, nil, "")
	if !reflect.DeepEqual(got, names(b1)) {
		t.Fatalf("limit 3: drops %v, want the oldest of the least recent window", got)
	}
	got = CaptureDrops(caps, nil, 1, rec, nil, "")
	sort.Strings(got)
	want := names(a1, b1, b2)
	sort.Strings(want)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("limit 1: drops %v, want all but the newest of @1", got)
	}
	if got := CaptureDrops(caps, nil, 4, rec, nil, ""); got != nil {
		t.Fatalf("at the limit nothing drops, got %v", got)
	}
}

func TestCaptureDropsPinnedNeitherDropNorCount(t *testing.T) {
	a1, a2, a3 := cap231("@1", 1000000000001), cap231("@1", 1000000000002), cap231("@1", 1000000000003)
	pinned := map[string]bool{a1.name: true}
	if got := CaptureDrops([]capInfo{a1, a2, a3}, pinned, 2, nil, nil, ""); got != nil {
		t.Fatalf("two unpinned within a limit of 2: drops %v", got)
	}
	if got := CaptureDrops([]capInfo{a1, a2, a3}, pinned, 1, nil, nil, ""); !reflect.DeepEqual(got, names(a2)) {
		t.Fatalf("limit 1: drops %v, want the oldest unpinned (never the pinned)", got)
	}
}

func TestCaptureDropsGoneWindowsFirstAndMadeWindowTop(t *testing.T) {
	g := cap231("@7", 1000000000009) // newest, but its window is gone
	a := cap231("@1", 1000000000001)
	b := cap231("@2", 1000000000002)
	live := map[string]bool{"@1": true, "@2": true}
	rec := map[string]int64{"@7": 100, "@1": 5, "@2": 1}
	if got := CaptureDrops([]capInfo{g, a, b}, nil, 2, rec, live, ""); !reflect.DeepEqual(got, names(g)) {
		t.Fatalf("drops %v, want the gone window's capture first", got)
	}
	// The window a capture is being made of ranks first, whatever the recency says.
	if got := CaptureDrops([]capInfo{a, b}, nil, 1, rec, live, "@2"); !reflect.DeepEqual(got, names(a)) {
		t.Fatalf("drops %v, want the made window kept", got)
	}
	// Equal recency (never used): newest capture kept.
	if got := CaptureDrops([]capInfo{a, b}, nil, 1, nil, live, ""); !reflect.DeepEqual(got, names(a)) {
		t.Fatalf("ties: drops %v, want the older capture", got)
	}
}

// capFake is the buffers fake plus list-windows.
func capFake(windows ...string) (*Controller, *fakeBuffers) {
	f := newFakeBuffers()
	run := func(args ...string) (string, error) {
		if len(args) > 0 && args[0] == "list-windows" {
			return strings.Join(windows, "\n") + "\n", nil
		}
		return f.run(args...)
	}
	return newControllerWithRunner("s", false, "", run), f
}

func addCap(f *fakeBuffers, w string, ms int64) string {
	n, _ := CaptureName(w, ms, "win")
	f.clock++
	f.bufs = append([]BufferRef{{Name: n, Created: f.clock, Size: 1}}, f.bufs...)
	f.text[n] = "x"
	return n
}

func TestReadRingCarriesTheCaptureRing(t *testing.T) {
	c, f := capFake()
	st, err := c.ReadRing()
	if err != nil || st.CapSize != 10 || st.CapPins == nil || len(st.CapPins) != 0 {
		t.Fatalf("defaults: %v %#v", err, st)
	}
	good, _ := CaptureName("@3", 1000000000000, "a")
	f.opts["@ttg_cap_size"] = "99"
	f.opts["@ttg_cap_pins"] = good + ",nonsense," + good
	st, _ = c.ReadRing()
	if st.CapSize != 50 || !reflect.DeepEqual(st.CapPins, []string{good}) {
		t.Fatalf("clamped/filtered: %#v", st)
	}
	f.opts["@ttg_cap_size"] = "0"
	if st, _ = c.ReadRing(); st.CapSize != 1 {
		t.Fatalf("min: %d", st.CapSize)
	}
}

func TestPruneCapturesReadsThePageRecencyAndKeepsPins(t *testing.T) {
	c, f := capFake("@1", "@2", "@3")
	f.opts = map[string]string{}
	f.opts["@ttg_cap_size"] = "2"
	a := addCap(f, "@1", 1000000000001)
	b := addCap(f, "@2", 1000000000002)
	pinnedOld := addCap(f, "@3", 1000000000000)
	f.opts["@ttg_cap_pins"] = pinnedOld
	// The page's last-used order: @2 most recent, then @1; @3 never.
	f.opts["@ttg_state"] = `{"recent":{"seq":9,"windows":[["@1",4],["@2",8],["cap:3",9]]}}`
	made := addCap(f, "@3", 1000000000005)
	gone, err := c.PruneCaptures(made)
	if err != nil || !reflect.DeepEqual(gone, []string{a}) {
		t.Fatalf("pruned %v (%v), want the capture of the least recent window @1", gone, err)
	}
	for _, n := range []string{b, pinnedOld, made} {
		if _, ok := f.text[n]; !ok {
			t.Fatalf("%s must stay", n)
		}
	}
}

func TestPruneCapturesDropsStalePinsAndNothingUnderTheLimit(t *testing.T) {
	c, f := capFake("@1")
	f.opts = map[string]string{"@ttg_cap_pins": "tmuxtogo-cap-w1-1000000000000-gone"}
	a := addCap(f, "@1", 1000000000001)
	gone, err := c.PruneCaptures(a)
	if err != nil || len(gone) != 0 {
		t.Fatalf("under the limit: %v %v", gone, err)
	}
	if _, ok := f.opts["@ttg_cap_pins"]; ok {
		t.Fatalf("a pin whose capture is gone must be dropped: %q", f.opts["@ttg_cap_pins"])
	}
}

func TestSetCapSizePrunesAtOnceAndPinUnpin(t *testing.T) {
	c, f := capFake("@1")
	f.opts = map[string]string{}
	var all []string
	for i := 0; i < 5; i++ {
		all = append(all, addCap(f, "@1", int64(1000000000000+i)))
	}
	if err := c.PinCapture(all[0]); err != nil || f.opts["@ttg_cap_pins"] != all[0] {
		t.Fatalf("pin: %v %q", err, f.opts["@ttg_cap_pins"])
	}
	if err := c.PinCapture("not-a-capture"); err == nil {
		t.Fatal("pinning a non-capture must be refused")
	}
	if err := c.SetCapSize(2); err != nil || f.opts["@ttg_cap_size"] != "2" {
		t.Fatalf("size: %v %q", err, f.opts["@ttg_cap_size"])
	}
	left := []string{}
	for _, n := range all {
		if _, ok := f.text[n]; ok {
			left = append(left, n)
		}
	}
	if !reflect.DeepEqual(left, []string{all[0], all[3], all[4]}) {
		t.Fatalf("left %v: want the pinned one and the two newest", left)
	}
	// Unpinning returns it to the ring without deleting anything now.
	if err := c.UnpinCapture(all[0]); err != nil {
		t.Fatal(err)
	}
	if _, ok := f.opts["@ttg_cap_pins"]; ok {
		t.Fatal("unpin must clear the pin list")
	}
	if _, ok := f.text[all[0]]; !ok {
		t.Fatal("unpin must not delete")
	}
	if err := c.SetCapSize(999); err != nil || f.opts["@ttg_cap_size"] != fmt.Sprint(CapRingMaxSize) {
		t.Fatalf("clamp: %v %q", err, f.opts["@ttg_cap_size"])
	}
}

func TestWindowRecencyFollowsTheProfileReadOrder(t *testing.T) {
	c, f := capFake()
	f.opts = map[string]string{
		"@ttg_state":       `{"recent":{"windows":[["@1",1]]}}`,
		"@ttg_state_phone": `{"recent":{"windows":[["@2",7],["mark:x",9]]}}`,
	}
	c.SetStateProfile("phone", "")
	if got := c.windowRecency(); !reflect.DeepEqual(got, map[string]int64{"@2": 7}) {
		t.Fatalf("recency %v: want the profile's own, windows only", got)
	}
}
