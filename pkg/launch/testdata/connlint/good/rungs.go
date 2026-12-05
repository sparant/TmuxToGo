package launch

// Fixture for connectivity_lint_test.go: a rung's rebuild makes the grant, and
// what it calls is handed it. Parsed only.

func (r listenerRung) Rebuild(ctx context.Context, _ ladder.RunID) error {
	return r.s.relisten(ctx, newGrant("rung 1 rebuild"))
}

func (s *supervisor) relisten(ctx context.Context, g Grant) error {
	_, err := s.services.Relisten(ctx, g)
	return err
}

func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	_ = listenerGone(nil)
}

// The zero value grants nothing, so naming it is free.
func refused() Grant { return Grant{} }

// Per-request traffic over the ladder's connection: a channel on the attempt.
func (s *supervisor) health(ctx context.Context) {
	c, _ := s.current().att.Dial(ctx)
	_ = c
}
