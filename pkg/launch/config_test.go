package launch

import (
	"testing"
	"time"
)

func TestNewKeyForgetsTheSignIn(t *testing.T) {
	c := &targetConfig{SignedIn: time.Now().Unix(), LocalPort: freePortForTest(t)}
	if _, err := c.ensure(0); err != nil {
		t.Fatal(err)
	}
	if c.SignedIn != 0 {
		t.Error("a fresh key must reset SignedIn: no cookie is signed with it")
	}
}

func freePortForTest(t *testing.T) int {
	p, err := freeLocalPort()
	if err != nil {
		t.Fatal(err)
	}
	return p
}
