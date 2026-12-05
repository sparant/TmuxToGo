package launch

// Fixture for connectivity_lint_test.go: the side paths item 284's first fix
// had, as they would have to be written now. Parsed only, never compiled.

// A heal hook outside the ladder re-making service listeners.
func (m *ServiceManager) Heal() {
	for _, f := range m.fwd {
		_ = m.listenService(newGrant("heal"), f.svc, f.addr)
	}
}

// A services sync (the page's List) repairing listeners under a literal grant.
func (m *ServiceManager) List(ctx context.Context) ([]ServiceInfo, error) {
	m.Relisten(ctx, Grant{why: "list"})
	return nil, nil
}

// The front's own re-listen on an accept error.
func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	for {
		if _, err := l.Accept(); err != nil {
			l = s.relistenFront(ctx, newGrant("front"), l.Addr().String(), l, err)
			l2, _ := net.Listen("tcp", "127.0.0.1:0")
			_ = l2
		}
	}
}

// A redial outside rung 2.
func (s *supervisor) redial(ctx context.Context) {
	c, _ := net.DialTimeout("tcp", "example:22", time.Second)
	_, _ = ssh.Dial("tcp", "example:22", nil)
	_ = c
}

// A command that dials when it finds no connection (the lazy dial).
func (t *Transport) Run(ctx context.Context, remote string) {
	launch.ConnectOnce(t, "lazy").Run(ctx, remote)
}

// A grant kept for later.
type keeper struct{ g Grant }

var spare = newGrant("kept")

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
