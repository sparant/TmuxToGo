//go:build linux

package main

import (
	"syscall"
	"time"
	"unsafe"
)

// Linux says how long it has been suspended: CLOCK_BOOTTIME counts time
// asleep and CLOCK_MONOTONIC does not, so their difference grows by exactly
// each suspend. A kernel fact, not a guess from the wall clock, which NTP
// can step.
const (
	clockMonotonic = 1
	clockBoottime  = 7
)

func clockNow(id int) (time.Duration, bool) {
	var ts syscall.Timespec
	if _, _, e := syscall.Syscall(syscall.SYS_CLOCK_GETTIME, uintptr(id), uintptr(unsafe.Pointer(&ts)), 0); e != 0 {
		return 0, false
	}
	return time.Duration(ts.Nano()), true
}

// suspended is the total time this machine has been suspended since boot.
func suspended() (time.Duration, bool) {
	mono, ok1 := clockNow(clockMonotonic)
	boot, ok2 := clockNow(clockBoottime)
	return boot - mono, ok1 && ok2
}

// newWakeDetector reports, each time it is called, whether the machine was
// suspended since the last call (for at least wakeMinSuspend; the two clock
// reads are not atomic, so smaller differences are noise). nil when the
// kernel cannot say (then the wall-clock heuristic is used).
func newWakeDetector() (woke func() bool, exact bool) {
	last, ok := suspended()
	if !ok {
		return nil, false
	}
	return func() bool {
		now, ok := suspended()
		if !ok {
			return false
		}
		woke := now-last >= wakeMinSuspend
		if woke || now < last {
			last = now
		}
		return woke
	}, true
}
