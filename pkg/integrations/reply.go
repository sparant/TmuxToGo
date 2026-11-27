package integrations

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// The integrations calls as one JSON envelope, for a front-end that cannot take
// Go values (the iPhone app binds this through gomobile and hands the JSON to
// Swift). Do runs one operation; every outcome, a failure included, is a Reply,
// and Reply.JSON never fails:
//
//	check            {"ok":true,"results":[{id,name,state,…}, …]}
//	show changes     {"ok":true,"changes":"<unified diff>"}   (nothing is changed)
//	show removal     {"ok":true,"changes":"<unified diff>"}
//	apply, remove    {"ok":true,"results":[the one result]}
//	decline          "never on this machine", kept on the machine: {"ok":true}
//	undecline        {"ok":true}
//	a failure        {"ok":false,"error":"…"}
//
// A result's state is one of the State values.

// The operations Do knows.
const (
	OpCheck         = "check"
	OpChanges       = "show changes"
	OpChangesRemove = "show removal"
	OpApply         = "apply"
	OpRemove        = "remove"
	OpDecline       = "decline"
	OpUndecline     = "undecline"
)

// ReplyResult is a Result as JSON.
type ReplyResult struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	State     string   `json:"state"`
	Carried   string   `json:"carried"`
	Installed string   `json:"installed"`
	Detail    []string `json:"detail"`
	Declined  bool     `json:"declined"`
	Skipped   string   `json:"skipped"`
	Error     string   `json:"error"`
}

// Reply is one call's outcome.
type Reply struct {
	OK      bool          `json:"ok"`
	Error   string        `json:"error"`
	Results []ReplyResult `json:"results"`
	Changes string        `json:"changes"`
}

// ReplyOf is r as JSON.
func ReplyOf(r Result) ReplyResult {
	out := ReplyResult{
		ID: r.ID, Name: r.Name, State: string(r.State), Carried: r.Carried, Installed: r.Installed,
		Detail: r.Detail, Declined: r.Declined, Skipped: r.Skipped,
	}
	if out.Detail == nil {
		out.Detail = []string{}
	}
	if r.Err != nil {
		out.Error = r.Err.Error()
	}
	return out
}

// Failed is the reply for a call that could not run (no connection, ...).
func Failed(err error) Reply { return Reply{Error: err.Error()} }

// JSON is the envelope. Results is never null.
func (r Reply) JSON() string {
	if r.Results == nil {
		r.Results = []ReplyResult{}
	}
	b, err := json.Marshal(r)
	if err != nil {
		return `{"ok":false,"error":"could not encode the result","results":[],"changes":""}`
	}
	return string(b)
}

// Summary is one line for a log: "ok", "failed: …", or each result's id=state.
func (r Reply) Summary() string {
	if !r.OK {
		return "failed: " + r.Error
	}
	if len(r.Results) == 0 {
		return "ok"
	}
	parts := make([]string, 0, len(r.Results))
	for _, x := range r.Results {
		p := x.ID + "=" + x.State
		if x.Error != "" {
			p += " (" + x.Error + ")"
		}
		parts = append(parts, p)
	}
	return strings.Join(parts, ", ")
}

// Do runs one operation (Op*) on the machine t reaches; id names the
// integration (unused by check) and by is what an apply records as the launcher
// that did it. OK is set when no error came back.
func (s *Set) Do(ctx context.Context, t Transport, op, id, by string) Reply {
	r := s.do(ctx, t, op, id, by)
	r.OK = r.Error == ""
	return r
}

func (s *Set) do(ctx context.Context, t Transport, op, id, by string) Reply {
	one := func(res Result, err error) Reply {
		if err != nil {
			return Failed(err)
		}
		return Reply{Results: []ReplyResult{ReplyOf(res)}}
	}
	diff := func(d string, err error) Reply {
		if err != nil {
			return Failed(err)
		}
		return Reply{Changes: d}
	}
	done := func(err error) Reply {
		if err != nil {
			return Failed(err)
		}
		return Reply{}
	}
	switch op {
	case OpCheck:
		var out Reply
		for _, r := range s.Check(ctx, t) {
			out.Results = append(out.Results, ReplyOf(r))
		}
		if len(out.Results) == 1 && out.Results[0].ID == "" && out.Results[0].Error != "" {
			// Check could not even list the integrations.
			return Reply{Error: out.Results[0].Error}
		}
		return out
	case OpChanges:
		return diff(s.Changes(ctx, t, id))
	case OpChangesRemove:
		return diff(s.ChangesRemove(ctx, t, id))
	case OpApply:
		return one(s.Apply(ctx, t, id, by))
	case OpRemove:
		return one(s.Remove(ctx, t, id))
	case OpDecline:
		return done(s.Decline(ctx, t, id))
	case OpUndecline:
		return done(s.Undecline(ctx, t, id))
	}
	return Failed(fmt.Errorf("unknown integrations operation %q", op))
}
