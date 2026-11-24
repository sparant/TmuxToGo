package ladder

import "testing"

func TestFlightLeavesOneRefreshPerKey(t *testing.T) {
	var f Flight[string]
	// A reconnect storm: runs 1..5 each refresh windows @1 and @2.
	for run := RunID(1); run <= 5; run++ {
		for _, key := range []string{"@1", "@2"} {
			sup, ok := f.Begin(key, run)
			if !ok {
				t.Fatalf("run %d refused %s", run, key)
			}
			if run > 1 && sup != run-1 {
				t.Errorf("run %d on %s superseded %d, want %d", run, key, sup, run-1)
			}
		}
	}
	if n := f.InFlight(); n != 2 {
		t.Errorf("%d refreshes in flight, want one per key (2)", n)
	}
	// Older runs' answers are dropped; an older run cannot take the key back.
	for run := RunID(1); run < 5; run++ {
		if f.Finish("@1", run) {
			t.Errorf("run %d's answer for @1 counted", run)
		}
	}
	if _, ok := f.Begin("@1", 3); ok {
		t.Error("an older run took @1 back")
	}
	if h := f.Holder("@1"); h != 5 {
		t.Errorf("holder %d", h)
	}
	if !f.Finish("@1", 5) || f.InFlight() != 1 {
		t.Errorf("run 5's answer not counted or key not released")
	}
	// A retry for the same run replaces, never adds.
	if sup, ok := f.Begin("@2", 5); !ok || sup != 0 || f.InFlight() != 1 {
		t.Errorf("retry: superseded %d ok %v in flight %d", sup, ok, f.InFlight())
	}
}
