package webtty

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPastePathForPane(t *testing.T) {
	t.Setenv("TMUXTOGO_PATH_MAP", "/home/you/Projects=/workspace")
	cases := []struct{ local, paneMap, want string }{
		// No pane map: the tmux host's view (TMUXTOGO_PATH_MAP reversed).
		{"/workspace/.tmuxtogo-paste/a.png", "", "/home/you/Projects/.tmuxtogo-paste/a.png"},
		// A container pane that mounts ~/Projects at /workspace.
		{"/workspace/.tmuxtogo-paste/a.png", "/home/you/Projects=/workspace", "/workspace/.tmuxtogo-paste/a.png"},
		// A pane map that does not cover the path leaves the host path.
		{"/workspace/.tmuxtogo-paste/a.png", "/srv=/data", "/home/you/Projects/.tmuxtogo-paste/a.png"},
		// Outside every map: unchanged.
		{"/tmp/p/a.png", "", "/tmp/p/a.png"},
		// Boundary: /workspacex is not under /workspace.
		{"/workspacex/a.png", "", "/workspacex/a.png"},
	}
	for _, c := range cases {
		if got := PastePathForPane(c.local, c.paneMap); got != c.want {
			t.Errorf("PastePathForPane(%q, %q) = %q, want %q", c.local, c.paneMap, got, c.want)
		}
	}
}

func TestPasteImageExt(t *testing.T) {
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	jpg := []byte("\xff\xd8\xff\xe0\x00\x10JFIF\x00")
	gif := []byte("GIF89a\x01\x00\x01\x00")
	webp := []byte("RIFF\x24\x00\x00\x00WEBPVP8 ")
	for in, want := range map[string]string{string(png): "png", string(jpg): "jpg", string(gif): "gif", string(webp): "webp", "hello": "", "<svg/>": ""} {
		if got := PasteImageExt([]byte(in)); got != want {
			t.Errorf("PasteImageExt(%q) = %q, want %q", in[:4], got, want)
		}
	}
}

func TestPasteImageDir(t *testing.T) {
	d := t.TempDir()
	t.Setenv("TMUXTOGO_PASTE_DIR", "")
	t.Setenv("TMUXTOGO_SAVE_DIR", d)
	got, err := PasteImageDir()
	if err != nil || got != filepath.Join(d, ".tmuxtogo-paste") {
		t.Fatalf("PasteImageDir() = %q, %v", got, err)
	}
	t.Setenv("TMUXTOGO_PASTE_DIR", filepath.Join(d, "own"))
	if got, err := PasteImageDir(); err != nil || got != filepath.Join(d, "own") {
		t.Fatalf("with TMUXTOGO_PASTE_DIR: %q, %v", got, err)
	}
	// A container with nothing declared refuses.
	t.Setenv("TMUXTOGO_PASTE_DIR", "")
	t.Setenv("TMUXTOGO_SAVE_DIR", "")
	t.Setenv("TMUXTOGO_IN_CONTAINER", "1")
	if got, err := PasteImageDir(); err == nil {
		t.Fatalf("undeclared container: got %q, want refusal", got)
	}
}

func TestPrunePasteDir(t *testing.T) {
	d := t.TempDir()
	now := time.Now()
	old := now.Add(-48 * time.Hour)
	write := func(name string, mt time.Time) {
		p := filepath.Join(d, name)
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		_ = os.Chtimes(p, mt, mt)
	}
	write("paste-old.png", old)
	write("paste-new.png", now)
	write("notes.txt", old) // not ours: never touched
	PrunePasteDir(d, now)
	for name, want := range map[string]bool{"paste-old.png": false, "paste-new.png": true, "notes.txt": true} {
		_, err := os.Stat(filepath.Join(d, name))
		if (err == nil) != want {
			t.Errorf("%s present=%v, want %v", name, err == nil, want)
		}
	}
}
