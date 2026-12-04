package launch

// Fixture for listeners_lint_test.go: the allowed shape. Parsed only.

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

func freeLocalPort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	defer l.Close()
	return 0, err
}

func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	_ = listenerGone(nil)
}
