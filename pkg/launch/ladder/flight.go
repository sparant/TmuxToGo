package ladder

import "sync"

// Flight keeps at most one operation in flight per key (a rung, or a live
// feed's window id): a newer run takes the key over and the older run's
// answer is dropped. A retry for a key replaces the pending one; it never adds
// a second.
type Flight[K comparable] struct {
	mu   sync.Mutex
	runs map[K]RunID
}

// Begin claims key for run. It returns the run it superseded (0 if none). A
// run older than the current holder does not take the key (ok false).
func (f *Flight[K]) Begin(key K, run RunID) (superseded RunID, ok bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.runs == nil {
		f.runs = map[K]RunID{}
	}
	cur := f.runs[key]
	if run < cur {
		return 0, false
	}
	f.runs[key] = run
	if cur == run {
		return 0, true
	}
	return cur, true
}

// Finish releases key if run still holds it, and reports whether run's answer
// counts (false: a newer run took the key; drop the answer).
func (f *Flight[K]) Finish(key K, run RunID) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.runs[key] != run {
		return false
	}
	delete(f.runs, key)
	return true
}

// InFlight returns how many keys have an operation in flight.
func (f *Flight[K]) InFlight() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.runs)
}

// Holder returns the run holding key (0 none).
func (f *Flight[K]) Holder(key K) RunID {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.runs[key]
}
