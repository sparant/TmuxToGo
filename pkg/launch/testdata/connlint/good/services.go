package launch

// Fixture for connectivity_lint_test.go: the allowed shape. Parsed only.

func (s *supervisor) relisten(ctx context.Context) error {
	if err := s.listenFrontAgain(ctx); err != nil {
		return err
	}
	_, err := s.services.Relisten(ctx)
	return err
}

func (m *ServiceManager) Sync(want []Service) {
	for _, s := range want {
		_ = m.listenService(s, "")
	}
}

func (m *ServiceManager) listenService(s Service, addr string) error {
	_, err := m.listen("tcp", addr)
	return err
}

func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	_ = listenerGone(nil)
}

func dialErr(ctx context.Context, addr string) error {
	var d net.Dialer
	_, err := d.DialContext(ctx, "tcp", addr)
	return err
}

// Per-request traffic over the ladder's connection: a channel on the attempt.
func (s *supervisor) health(ctx context.Context) {
	c, _ := s.current().att.Dial(ctx)
	_ = c
}
