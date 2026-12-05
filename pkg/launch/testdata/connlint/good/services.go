package launch

// Fixture for connectivity_lint_test.go: the services configuration. Parsed only.

func (m *ServiceManager) Sync(want []Service) {
	for _, s := range want {
		_ = m.listenService(newGrant("configuration"), s, "")
	}
}

func (m *ServiceManager) listenService(g Grant, s Service, addr string) error {
	_, err := m.listen(g, "tcp", addr)
	return err
}

func dialErr(ctx context.Context, addr string) error {
	var d net.Dialer
	_, err := d.DialContext(ctx, "tcp", addr)
	return err
}
