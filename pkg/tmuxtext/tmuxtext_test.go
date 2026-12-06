package tmuxtext

import "testing"

func TestJSON(t *testing.T) {
	for _, tc := range []struct{ printed, want string }{
		// tmux 3.4's printing of the values on the right.
		{`{"a":"\$HOME \${X} \$_y $1 $ $é $\$ab"}`, `{"a":"$HOME ${X} $_y $1 $ $é $$ab"}`},
		{`{"a":"\\\$x"}`, `{"a":"\\$x"}`},
		{`["/p/\$a"]`, `["/p/$a"]`},
		// Printed as stored (other versions).
		{`{"a":"$HOME \\$x \\\\$y"}`, `{"a":"$HOME \\$x \\\\$y"}`},
		{``, ``},
		{`not json \$x`, `not json \$x`},
	} {
		if got := JSON(tc.printed); got != tc.want {
			t.Errorf("JSON(%s) = %s, want %s", tc.printed, got, tc.want)
		}
	}
}
