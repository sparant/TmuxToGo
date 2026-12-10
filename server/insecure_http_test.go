package server

import (
	"strings"
	"testing"

	"tmuxtogo/utils"
)

// Plain HTTP is refused on any address other machines can reach, unless the
// listener is TLS, a Unix socket, or the operator opted out explicitly.
func TestValidateRefusesPlainHTTPOffLoopback(t *testing.T) {
	cases := []struct {
		name    string
		opts    Options
		wantErr bool
	}{
		{"default loopback v4", Options{Address: "127.0.0.1"}, false},
		{"loopback v6", Options{Address: "::1"}, false},
		{"localhost name", Options{Address: "localhost"}, false},
		{"other loopback", Options{Address: "127.0.0.2"}, false},
		{"all interfaces", Options{Address: "0.0.0.0"}, true},
		{"all interfaces v6", Options{Address: "::"}, true},
		{"empty address", Options{Address: ""}, true},
		{"lan ip", Options{Address: "192.168.1.5"}, true},
		{"tailscale ip", Options{Address: "100.91.102.61"}, true},
		{"hostname", Options{Address: "myhost"}, true},
		{"tls on all interfaces", Options{Address: "0.0.0.0", EnableTLS: true}, false},
		{"unix socket", Options{Address: "0.0.0.0", UnixSocket: "/tmp/w.sock"}, false},
		{"explicit opt-out", Options{Address: "0.0.0.0", AllowInsecureHTTP: true}, false},
	}
	for _, c := range cases {
		err := c.opts.Validate()
		if (err != nil) != c.wantErr {
			t.Errorf("%s: Validate() = %v, wantErr %v", c.name, err, c.wantErr)
		}
		if err != nil && !strings.Contains(err.Error(), "--allow-insecure-http") {
			t.Errorf("%s: error should name the opt-out flag, got %q", c.name, err)
		}
	}
}

func TestAllowInsecureHTTPFlagExists(t *testing.T) {
	o := &Options{}
	_, mappings, err := utils.GenerateFlags(o)
	if err != nil {
		t.Fatal(err)
	}
	if mappings["allow-insecure-http"] != "AllowInsecureHTTP" {
		t.Errorf("--allow-insecure-http must set Options.AllowInsecureHTTP, got %q", mappings["allow-insecure-http"])
	}
}
