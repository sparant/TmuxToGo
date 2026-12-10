package integrations

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// The machine's state file records what has been applied and what the user
// declined ("never on this machine"), so the phone and the desktop agree.
const stateRel = ".local/state/tmuxtogo/integrations.json"

// MachineState is the content of ~/.local/state/tmuxtogo/integrations.json.
type MachineState struct {
	Applied  map[string]AppliedRecord `json:"applied"`
	Declined []string                 `json:"declined"`
}

// AppliedRecord says when, by which launcher and at which version an integration was applied.
type AppliedRecord struct {
	Version string `json:"version"`
	By      string `json:"by"`
	At      string `json:"at"`
}

// IsDeclined reports whether id was declined on this machine.
func (m MachineState) IsDeclined(id string) bool {
	for _, d := range m.Declined {
		if d == id {
			return true
		}
	}
	return false
}

// State reads the machine's state file; a missing file is an empty state.
func (s *Set) State(ctx context.Context, t Transport) (MachineState, error) {
	out, _, err := s.run(ctx, t, "read state", `cat "$HOME/`+stateRel+`" 2>/dev/null || true`)
	if err != nil {
		return MachineState{}, err
	}
	var st MachineState
	if strings.TrimSpace(out) != "" {
		if err := json.Unmarshal([]byte(out), &st); err != nil {
			return MachineState{}, fmt.Errorf("state file %s is not valid: %w", stateRel, err)
		}
	}
	if st.Applied == nil {
		st.Applied = map[string]AppliedRecord{}
	}
	return st, nil
}

func (s *Set) writeState(ctx context.Context, t Transport, st MachineState) error {
	sort.Strings(st.Declined)
	data, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	cmd := `f="$HOME/` + stateRel + `"; mkdir -p "$(dirname "$f")" && cat > "$f.tmp" && mv "$f.tmp" "$f"`
	return s.runStdin(ctx, t, "write state", cmd, bytes.NewReader(data))
}

// Decline records "never on this machine" for id.
func (s *Set) Decline(ctx context.Context, t Transport, id string) error {
	if _, err := s.Load(id); err != nil {
		return err
	}
	st, err := s.State(ctx, t)
	if err != nil {
		return err
	}
	if st.IsDeclined(id) {
		return nil
	}
	st.Declined = append(st.Declined, id)
	return s.writeState(ctx, t, st)
}

// Undecline takes id off the declined list.
func (s *Set) Undecline(ctx context.Context, t Transport, id string) error {
	st, err := s.State(ctx, t)
	if err != nil {
		return err
	}
	var keep []string
	for _, d := range st.Declined {
		if d != id {
			keep = append(keep, d)
		}
	}
	if len(keep) == len(st.Declined) {
		return nil
	}
	st.Declined = keep
	return s.writeState(ctx, t, st)
}
