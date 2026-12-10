package webtty

// Writes of the two UI state blobs (a view profile's @ttg_state_<key>, and
// @ttg_common_state). The server owns each blob's sequence number, its "rev" (item 308).
//
// A write that carries "casBase" (the rev it was built on; 0 for nothing stored) is
// stored only if that is the stored rev, as rev casBase+1, and is answered with a
// TmuxStateResult: accepted with the new rev, or refused with the stored blob, which
// the page merges its own changes onto and sends again. "casId" names the write in the
// answer. "casAfter" is the casId of this connection's previous write of the same blob,
// for a write sent before that one was answered: it is refused when that one was, since
// its casBase may then match a rev somebody else made.
//
// A write without casBase (a page older than this) keeps the rule it had: stored only
// when its own rev is past the stored one, otherwise dropped; no answer.
//
// Both go through a compare-and-swap in the tmux server (tmux.Controller
// .CompareAndSetGlobalOption), so two tmuxtogo processes on one tmux server cannot both
// win with the same rev.

import (
	"bytes"
	"encoding/json"
	"log"
	"strings"
	"sync"
)

const stateSwapTries = 8

// stateWriteMu orders the state writes of this process's connections (each has its own
// controller), so they do not lose swaps to each other.
var stateWriteMu sync.Mutex

type stateSwapper interface {
	ExactGlobalOption(name string) (string, error)
	CompareAndSetGlobalOption(name, old, val string) (bool, error)
}

type stateWritten struct {
	id string
	ok bool
}

// stateResult is the TmuxStateResult payload.
type stateResult struct {
	Option string          `json:"option"` // "state" or "common"
	ID     string          `json:"id"`
	OK     bool            `json:"ok"`
	Rev    int64           `json:"rev"`             // the stored rev after this answer
	State  json.RawMessage `json:"state,omitempty"` // refused: the stored blob, if any
	Error  string          `json:"error,omitempty"` // refused for a reason retrying at once would not change
}

// stateRev is the "rev" of a state blob (0 when absent or not a blob).
func stateRev(raw string) int64 {
	var b struct {
		Rev float64 `json:"rev"`
	}
	if json.Unmarshal([]byte(strings.TrimSpace(raw)), &b) != nil {
		return 0
	}
	return int64(b.Rev)
}

type casWrite struct {
	fields  map[string]json.RawMessage
	base    int64
	id      string
	after   string
	claimed int64 // the page's own rev: used only when nothing with a rev is stored
}

// parseCasWrite reads a based write; ok is false for a write without casBase.
func parseCasWrite(payload []byte) (w casWrite, ok bool) {
	if json.Unmarshal(payload, &w.fields) != nil {
		return casWrite{}, false
	}
	raw, has := w.fields["casBase"]
	if !has || json.Unmarshal(raw, &w.base) != nil {
		return casWrite{}, false
	}
	json.Unmarshal(w.fields["casId"], &w.id)
	json.Unmarshal(w.fields["casAfter"], &w.after)
	w.claimed = stateRev(string(payload))
	delete(w.fields, "casBase")
	delete(w.fields, "casId")
	delete(w.fields, "casAfter")
	return w, true
}

// blob is the value to store: the write's sections with the rev the server gave it.
func (w casWrite) blob(rev int64) (string, error) {
	b, err := json.Marshal(rev)
	if err != nil {
		return "", err
	}
	w.fields["rev"] = b
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(w.fields); err != nil {
		return "", err
	}
	return strings.TrimSuffix(out.String(), "\n"), nil
}

// handleStateWrite stores one state blob write into opt. kind is what the answer calls
// the blob, limit its size cap. It never returns an error: that would close the
// connection (an oversized flush became a reconnect loop).
func (wt *WebTTY) handleStateWrite(kind, opt string, limit int, payload []byte) error {
	w, based := parseCasWrite(payload)
	refuse := func(reason string) {
		log.Printf("dropping %s write: %s", opt, reason)
		if based {
			wt.answerStateWrite(stateResult{Option: kind, ID: w.id, Error: reason})
		}
	}
	// Validated before writing: the read side silently drops a non-JSON value, which
	// would void the shared state for every client with no error anywhere.
	if len(payload) > limit {
		refuse("too big")
		return nil
	}
	if !json.Valid(payload) {
		refuse("payload is not valid JSON")
		return nil
	}

	stateWriteMu.Lock()
	defer stateWriteMu.Unlock()

	read := func() (string, error) { return "", nil }
	swap := func(_, val string) (bool, error) { return true, wt.tmuxCtrl.SetGlobalOption(opt, val) }
	if s, ok := wt.tmuxCtrl.(stateSwapper); ok {
		read = func() (string, error) { return s.ExactGlobalOption(opt) }
		swap = func(old, val string) (bool, error) { return s.CompareAndSetGlobalOption(opt, old, val) }
	} else if rd, ok := wt.tmuxCtrl.(interface{ GlobalOption(string) (string, error) }); ok {
		read = func() (string, error) { return rd.GlobalOption(opt) } // a test double
	}

	chainBroken := based && w.after != "" && wt.stateWrites[kind] != (stateWritten{w.after, true})
	done := func(ok bool) {
		if wt.stateWrites == nil {
			wt.stateWrites = map[string]stateWritten{}
		}
		wt.stateWrites[kind] = stateWritten{w.id, ok}
	}
	for try := 0; try < stateSwapTries; try++ {
		cur, err := read()
		if err != nil {
			if based {
				done(false)
				refuse("read failed: " + err.Error())
				return nil
			}
			cur = ""
		}
		curRev := stateRev(cur)
		val := string(payload)
		rev := stateRev(val)
		if based {
			if chainBroken || w.base != curRev {
				done(false)
				res := stateResult{Option: kind, ID: w.id, Rev: curRev}
				if s := strings.TrimSpace(cur); s != "" && json.Valid([]byte(s)) {
					res.State = json.RawMessage(s)
				}
				wt.answerStateWrite(res)
				return nil
			}
			rev = curRev + 1
			if curRev == 0 && w.claimed > rev {
				rev = w.claimed // a seed keeps the rev the page's cache had reached
			}
			if val, err = w.blob(rev); err != nil {
				done(false)
				refuse(err.Error())
				return nil
			}
		} else if curRev > 0 && curRev >= rev {
			return nil // built on an older blob: the page adopts the stored one
		}
		won, err := swap(cur, val)
		if err != nil {
			if based {
				done(false)
			}
			refuse("write failed (ignored, pane kept): " + err.Error())
			return nil
		}
		if won {
			if based {
				done(true)
				wt.answerStateWrite(stateResult{Option: kind, ID: w.id, OK: true, Rev: rev})
			}
			return nil
		}
		// Another process wrote between the read and the swap: judge against its blob.
	}
	if based {
		done(false)
	}
	refuse("the stored value kept changing")
	return nil
}

func (wt *WebTTY) answerStateWrite(res stateResult) {
	data, err := json.Marshal(res)
	if err == nil {
		err = wt.masterWrite(append([]byte{TmuxStateResult}, data...))
	}
	if err != nil {
		log.Printf("failed to answer a %s state write: %v", res.Option, err)
	}
}
