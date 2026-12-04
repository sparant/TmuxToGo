package launch

// Fixture for connectivity_lint_test.go: the side paths item 284's first fix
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

// A redial outside rung 2.
func (s *supervisor) redial(ctx context.Context) {
	c, _ := net.DialTimeout("tcp", "example:22", time.Second)
	_, _ = ssh.Dial("tcp", "example:22", nil)
	_ = c
}

// A client with its own dialer outside the rungs.
func healthClient() *http.Client {
	d := &net.Dialer{}
	return &http.Client{Transport: &http.Transport{DialContext: d.DialContext}}
}

func probeAgain(ctx context.Context) {
	var d net.Dialer
	_, _ = d.DialContext(ctx, "tcp", "127.0.0.1:1")
}

var dialHook = net.Dial
