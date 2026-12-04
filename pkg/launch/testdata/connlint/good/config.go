package launch

// Fixture: a port probe. Parsed only.

func freeLocalPort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	defer l.Close()
	return 0, err
}
