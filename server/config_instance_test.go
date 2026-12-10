package server

import (
	"net/http/httptest"
	"strings"
	"testing"

	"tmuxtogo/pkg/launchauth"
)

func TestInstanceIDKeepsOnlyDigits(t *testing.T) {
	cases := map[string]string{"8090": "8090", "": "", "80';alert(1)//": "801"}
	for in, want := range cases {
		if got := instanceID(in); got != want {
			t.Errorf("instanceID(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestConfigServesInstanceID(t *testing.T) {
	s := &Server{options: &Options{Port: "8090"}}
	rec := httptest.NewRecorder()
	s.handleConfig(rec, httptest.NewRequest("GET", "/config.js", nil))
	if body := rec.Body.String(); !strings.Contains(body, "var tmuxtogo_instance = '8090';") {
		t.Fatalf("config.js lacks tmuxtogo_instance:\n%s", body)
	}
}

func TestConfigServesLaunchTokenOnlyUnderLauncherAuth(t *testing.T) {
	s := &Server{options: &Options{Port: "8090"}}
	rec := httptest.NewRecorder()
	s.handleConfig(rec, httptest.NewRequest("GET", "/config.js", nil))
	if body := rec.Body.String(); !strings.Contains(body, "var tmuxtogo_launch_token = '';") {
		t.Fatalf("config.js without --launcher-auth should serve an empty token:\n%s", body)
	}
	k, err := launchauth.NewKey()
	if err != nil {
		t.Fatal(err)
	}
	s = &Server{options: &Options{Port: "8090", LauncherAuth: true, LaunchKey: &k}}
	rec = httptest.NewRecorder()
	s.handleConfig(rec, httptest.NewRequest("GET", "/config.js", nil))
	if body := rec.Body.String(); !strings.Contains(body, "var tmuxtogo_launch_token = '"+k.PageSocketToken()+"';") {
		t.Fatalf("config.js lacks the launch token:\n%s", body)
	}
}
