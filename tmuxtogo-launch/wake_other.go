//go:build !linux && !darwin

package main

// newWakeDetector: no OS source here; the wall-clock heuristic alone.
func newWakeDetector() (woke func() bool, exact bool) { return nil, false }
