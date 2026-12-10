package main

import (
	"context"
	"strings"
	"testing"
)

// The tunnel must be its own connection: no mux, whatever ~/.ssh/config says,
// with the fast keepalives. ssh takes the FIRST value for an option, so the
// setup mux options must not appear at all.
func TestTunnelCommandUsesItsOwnConnection(t *testing.T) {
	r := &sshRunner{target: "box", controlPath: "/tmp/cm-test"}
	for _, remote := range []string{"", "tmuxtogo …"} {
		args := strings.Join(r.TunnelCommand(context.Background(), 1111, "127.0.0.1:2222", remote).Args, " ")
		for _, want := range []string{"ControlPath=none", "ControlMaster=no", "ServerAliveInterval=5", "ServerAliveCountMax=3", "ExitOnForwardFailure=yes"} {
			if !strings.Contains(args, want) {
				t.Errorf("tunnel (remote=%q) lacks %s: %s", remote, want, args)
			}
		}
		for _, bad := range []string{"ControlMaster=auto", "ControlPersist", "/tmp/cm-test"} {
			if strings.Contains(args, bad) {
				t.Errorf("tunnel (remote=%q) rides the setup mux (%s): %s", remote, bad, args)
			}
		}
	}
	if !strings.Contains(strings.Join(r.TunnelCommand(context.Background(), 1, "127.0.0.1:2", "").Args, " "), " -N box") {
		t.Error("adopt mode's tunnel must be a bare -N forward")
	}
}
