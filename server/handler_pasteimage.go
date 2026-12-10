package server

import (
	"bufio"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"tmuxtogo/webtty"
)

// pasteImageReply is what the browser gets back. Path is what it pastes into
// the pane; File is where the bytes actually are (tmuxtogo's view), reported so
// a path that the program then cannot open can be explained.
type pasteImageReply struct {
	OK    bool   `json:"ok"`
	Path  string `json:"path,omitempty"`
	File  string `json:"file,omitempty"`
	Bytes int64  `json:"bytes,omitempty"`
	Error string `json:"error,omitempty"`
}

// handlePasteImage stores one pasted image on the machine tmux runs on and
// answers with the path to paste into the window's active pane. The body is the
// raw image (what the browser's clipboard holds); ?win= names the window, whose
// active pane decides which filesystem the path is written in. See
// webtty/pasteimage.go for why an image paste is a path paste.
//
// Gated exactly like an upload: it writes a file on the far machine, which is
// "act on this machine", and it types into a pane.
func (server *Server) handlePasteImage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeTransferJSON(w, http.StatusMethodNotAllowed, pasteImageReply{Error: "image paste expects POST"})
		return
	}
	if ok, why := server.transferAllowed(); !ok {
		if !server.options.PermitWrite {
			why = "This tmuxtogo is read-only (started without -w), so it will not paste into a pane."
		}
		writeTransferJSON(w, http.StatusForbidden, pasteImageReply{Error: why})
		return
	}

	dir, err := webtty.PasteImageDir()
	if err != nil {
		writeTransferJSON(w, http.StatusOK, pasteImageReply{Error: err.Error()})
		return
	}
	now := time.Now()
	webtty.PrunePasteDir(dir, now)

	body := bufio.NewReader(http.MaxBytesReader(w, r.Body, webtty.PasteImageMaxBytes+1))
	head, _ := body.Peek(512)
	ext := webtty.PasteImageExt(head)
	if ext == "" {
		writeTransferJSON(w, http.StatusOK, pasteImageReply{
			Error: "the clipboard held something that is not a PNG, JPEG, GIF or WebP image",
		})
		return
	}

	tmp, err := os.CreateTemp(dir, ".tmuxtogo-paste-*")
	if err != nil {
		writeTransferJSON(w, http.StatusOK, pasteImageReply{Error: fmt.Sprintf("could not write into %s: %v", dir, err)})
		return
	}
	tmpName := tmp.Name()
	n, copyErr := io.Copy(tmp, body)
	closeErr := tmp.Close()
	if copyErr == nil && n > webtty.PasteImageMaxBytes {
		copyErr = fmt.Errorf("the image is larger than %d MB", webtty.PasteImageMaxBytes>>20)
	}
	if copyErr != nil || closeErr != nil {
		os.Remove(tmpName)
		e := copyErr
		if e == nil {
			e = closeErr
		}
		writeTransferJSON(w, http.StatusOK, pasteImageReply{Error: fmt.Sprintf("the image did not arrive whole: %v", e)})
		return
	}
	// 0644, not CreateTemp's 0600: the reader is the program in the pane, which
	// may run as a different user (a container's uid) than tmuxtogo does.
	if err := os.Chmod(tmpName, 0o644); err != nil {
		log.Printf("paste-image: could not set permissions on %s: %v", tmpName, err)
	}
	local := filepath.Join(dir, webtty.PasteImageName(now, ext))
	if err := os.Rename(tmpName, local); err != nil {
		os.Remove(tmpName)
		writeTransferJSON(w, http.StatusOK, pasteImageReply{Error: fmt.Sprintf("could not put the image in place: %v", err)})
		return
	}

	paneMap := ""
	if win := r.URL.Query().Get("win"); win != "" {
		if m, err := server.captureStore.PanePathMap(win); err == nil {
			paneMap = m
		} else {
			log.Printf("paste-image: could not read @ttg_path_map for %s: %v", win, err)
		}
	}
	path := webtty.PastePathForPane(local, paneMap)
	log.Printf("paste-image: %d bytes -> %s (pasted as %s)", n, local, path)
	writeTransferJSON(w, http.StatusOK, pasteImageReply{OK: true, Path: path, File: local, Bytes: n})
}
