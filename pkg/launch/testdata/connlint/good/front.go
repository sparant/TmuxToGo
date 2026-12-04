package launch

// Fixture for connectivity_lint_test.go: rung 1's own listens. Parsed only.

func listenFront(port int) (net.Listener, error) { return net.Listen("tcp", "127.0.0.1:1") }

func (s *supervisor) listenFrontAgain(ctx context.Context) error {
	listen := func(addr string) (net.Listener, error) { return net.Listen("tcp", addr) }
	_, err := listen("127.0.0.1:1")
	return err
}

func (s *supervisor) run(ctx context.Context) error {
	_, err := listenFront(1)
	return err
}
