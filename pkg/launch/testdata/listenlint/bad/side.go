package launch

// Fixture for listeners_lint_test.go: the side paths item 284's first fix
// had. Parsed only, never compiled.

// A heal hook outside the ladder re-making service listeners.
func (m *ServiceManager) Heal() {
	for _, f := range m.fwd {
		_ = m.listenService(f.svc, f.addr)
	}
}

// A services sync (the page's List) repairing listeners.
func (m *ServiceManager) List(ctx context.Context) ([]ServiceInfo, error) {
	m.Relisten(ctx)
	return nil, nil
}

// The front's own re-listen on an accept error.
func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	for {
		if _, err := l.Accept(); err != nil {
			l = s.relistenFront(ctx, l.Addr().String(), l, err)
			l2, _ := net.Listen("tcp", "127.0.0.1:0")
			_ = l2
		}
	}
}

// Not listener-making: names starting with "listener" pass.
func (s *supervisor) other(err error) bool { return listenerGone(err) }
