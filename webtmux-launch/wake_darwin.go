//go:build darwin

package main

import "syscall"

// macOS records the time of the last wake in the kern.waketime sysctl (a
// struct timeval); it changes on each wake from sleep. Read through package
// syscall: no cgo, so the launcher stays a static binary.
//
// Not yet confirmed on a Mac (item 98, task 2.4), so the wall-clock
// heuristic still runs beside it there (exact is false).
func newWakeDetector() (woke func() bool, exact bool) {
	last, err := syscall.Sysctl("kern.waketime")
	if err != nil {
		return nil, false
	}
	return func() bool {
		now, err := syscall.Sysctl("kern.waketime")
		if err != nil || now == last {
			return false
		}
		last = now
		return true
	}, false
}
