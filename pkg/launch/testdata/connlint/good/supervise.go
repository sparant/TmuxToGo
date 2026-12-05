package launch

// Fixture for connectivity_lint_test.go: rung 1's setup. Parsed only.

func (s *supervisor) run(ctx context.Context) error {
	_, err := listenFront(newGrant("rung 1 setup"), 1)
	return err
}
