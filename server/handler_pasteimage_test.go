package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var tinyPNG = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00")

func postPaste(t *testing.T, s *Server, body []byte) (int, pasteImageReply) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/paste/image", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	s.handlePasteImage(rec, req)
	var out pasteImageReply
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("reply is not JSON: %q", rec.Body.String())
	}
	return rec.Code, out
}

func TestPasteImageStoresAndAnswersPath(t *testing.T) {
	dir := t.TempDir()
	s := transferServer(t, dir, true)
	t.Setenv("TMUXTOGO_PASTE_DIR", "")
	t.Setenv("TMUXTOGO_PATH_MAP", "/home/you/Projects="+dir)
	_, out := postPaste(t, s, tinyPNG)
	if !out.OK {
		t.Fatalf("paste refused: %s", out.Error)
	}
	if !strings.HasPrefix(out.File, filepath.Join(dir, ".tmuxtogo-paste")+"/paste-") || !strings.HasSuffix(out.File, ".png") {
		t.Fatalf("file = %q", out.File)
	}
	got, err := os.ReadFile(out.File)
	if err != nil || !bytes.Equal(got, tinyPNG) {
		t.Fatalf("stored bytes differ (%v)", err)
	}
	if fi, _ := os.Stat(out.File); fi.Mode().Perm() != 0o644 {
		t.Errorf("mode = %v, want 0644", fi.Mode().Perm())
	}
	// No window: the path is in the tmux host's view.
	want := "/home/you/Projects/.tmuxtogo-paste/" + filepath.Base(out.File)
	if out.Path != want {
		t.Errorf("path = %q, want %q", out.Path, want)
	}
}

func TestPasteImageRefusesNonImage(t *testing.T) {
	s := transferServer(t, t.TempDir(), true)
	_, out := postPaste(t, s, []byte("just some text"))
	if out.OK || out.Error == "" {
		t.Fatalf("non-image accepted: %+v", out)
	}
}

func TestPasteImageRefusesReadOnly(t *testing.T) {
	s := transferServer(t, t.TempDir(), false)
	code, out := postPaste(t, s, tinyPNG)
	if code != http.StatusForbidden || out.OK || !strings.Contains(out.Error, "read-only") {
		t.Fatalf("read-only server pasted: %d %+v", code, out)
	}
}
