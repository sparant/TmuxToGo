package webtty

// Pasting an IMAGE into a pane.
//
// A terminal paste is text. tmux's buffers are text, the bracketed-paste
// protocol is text, and nothing a browser can send down the websocket reaches a
// program as "an image". Programs that accept pasted images get them some other
// way, and Claude Code — the case this was written for — gets them two ways:
//
//  1. Ctrl+V makes it read the OS clipboard of the machine IT runs on (xclip /
//     wl-paste on Linux, osascript on macOS). Through tmuxtogo that machine is
//     the far end: a headless box, often a container, with no clipboard at all.
//     The image is on the laptop in front of you. This route can never work.
//  2. A PASTED PATH: when a paste is an absolute path to an existing
//     .png/.jpg/.jpeg/.gif/.webp file, it reads the file and turns the paste
//     into an [Image #N] attachment (verified against Claude Code 2.1.332 inside
//     tmux 3.3a: the path must be ABSOLUTE and exist in Claude's own filesystem;
//     a relative path or one it cannot open stays as plain text).
//
// So the image paste is: the browser uploads the clipboard image, tmuxtogo writes
// it to a file on the machine tmux runs on, and the browser pastes that file's
// PATH. In a plain shell that is what dropping a file on a Mac terminal does; in
// Claude Code it is an image paste.
//
// The hard part is the word "path", because three filesystems can be involved:
//
//	tmuxtogo's own   where the file is written (the tmuxtogo container sees
//	                /workspace)
//	the tmux host's the paths tmux reports (/home/you/Projects) — tmuxtogo maps
//	                its own paths back to these with TMUXTOGO_PATH_MAP reversed
//	the pane's      what the PROGRAM in the pane sees: a pane running
//	                `docker exec` into a container that mounts ~/Projects at
//	                /workspace needs /workspace/…, not the host path
//
// Only the pane can know the third, so it says so with the tmux option
// @ttg_path_map ("host=pane[,…]", set on the pane, window, session or globally —
// see tmux.CaptureStore.PanePathMap). A pane that sets none is assumed to see
// the tmux host's filesystem.

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// PasteImageMaxBytes caps one pasted image. A full-resolution retina screenshot
// is a few MB; anything near this is not a clipboard image anyone meant to paste.
const PasteImageMaxBytes = 32 << 20

// pasteImageMaxAge is how long a pasted image is kept. The program reads the file
// the moment the path is pasted (Claude Code copies it into the conversation), so
// the file is only a hand-off; a day covers a paste that sits unsent in a prompt.
const pasteImageMaxAge = 24 * time.Hour

// pasteImageSubdir is the directory, under the save directory, pastes land in.
const pasteImageSubdir = ".tmuxtogo-paste"

// PasteImageExt names the image type from the first bytes of the upload, or ""
// when it is not one a program would take as an image. Sniffed, never trusted
// from the request: the extension is what makes Claude Code treat the path as an
// image, and a lying extension makes it reject the file.
func PasteImageExt(head []byte) string {
	switch http.DetectContentType(head) {
	case "image/png":
		return "png"
	case "image/jpeg":
		return "jpg"
	case "image/gif":
		return "gif"
	case "image/webp":
		return "webp"
	}
	return ""
}

// PasteImageDir is the directory (in tmuxtogo's own filesystem) pasted images are
// written to, created if missing: TMUXTOGO_PASTE_DIR when set, else
// <save directory>/.tmuxtogo-paste. Errors with the sentence to show when there is
// none — the same refusal a save gets in a container nobody declared a shared
// directory for, for the same reason: a file written into the image is a file no
// program in any pane can open.
func PasteImageDir() (string, error) {
	dir := strings.TrimSpace(os.Getenv("TMUXTOGO_PASTE_DIR"))
	if dir == "" {
		base := fallbackSaveDir("")
		if base == "" {
			return "", errors.New("tmuxtogo runs in a container with no shared directory, so a pasted image " +
				"would land where no program can read it — set TMUXTOGO_SAVE_DIR (or TMUXTOGO_PASTE_DIR) to a mounted directory")
		}
		dir = filepath.Join(base, pasteImageSubdir)
	}
	dir = filepath.Clean(dir)
	if !filepath.IsAbs(dir) {
		return "", fmt.Errorf("TMUXTOGO_PASTE_DIR must be an absolute path, not %s", dir)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("could not create %s for pasted images: %v", dir, err)
	}
	return dir, nil
}

// PasteImageName is a fresh file name for one paste: sortable by time, unique
// across browsers pasting in the same second.
func PasteImageName(now time.Time, ext string) string {
	var b [3]byte
	_, _ = rand.Read(b[:])
	return fmt.Sprintf("paste-%s-%s.%s", now.Format("20060102-150405"), hex.EncodeToString(b[:]), ext)
}

// PrunePasteDir removes pasted images older than the keep window. Only files
// this feature names (paste-*) and its own temp files are touched, so a
// TMUXTOGO_PASTE_DIR pointed at a directory with other things in it loses none of
// them.
func PrunePasteDir(dir string, now time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !(strings.HasPrefix(name, "paste-") || strings.HasPrefix(name, ".tmuxtogo-paste-")) {
			continue
		}
		info, err := e.Info()
		if err != nil || now.Sub(info.ModTime()) < pasteImageMaxAge {
			continue
		}
		_ = os.Remove(filepath.Join(dir, name))
	}
}

// PastePathForPane turns the path tmuxtogo wrote (its own filesystem) into the
// path the program in the pane should be given: back to the tmux host's view
// through TMUXTOGO_PATH_MAP reversed, then into the pane's view through the
// pane's @ttg_path_map (paneMap, "" for none).
func PastePathForPane(local, paneMap string) string {
	host := local
	fwd := configuredPathMap()
	rev := make([]pathMapping, 0, len(fwd))
	for _, m := range fwd {
		rev = append(rev, pathMapping{from: m.to, to: m.from})
	}
	host, _ = applyPathMap(rev, host)
	if paneMap == "" {
		return host
	}
	p, _ := applyPathMap(parsePathMap(paneMap), host)
	return p
}
