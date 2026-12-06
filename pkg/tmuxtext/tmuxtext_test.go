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

func TestPrintedAndEscapes(t *testing.T) {
	for _, tc := range []struct{ printed, want string }{
		{`w\$HOME \${X} \$_y $1 $ $é`, `w$HOME ${X} $_y $1 $ $é`},
		{`a\\$b`, `a\$b`},
		{`$\$ab`, `$$ab`},
		{`none`, `none`},
		{``, ``},
	} {
		if got := Printed(tc.printed); got != tc.want {
			t.Errorf("Printed(%q) = %q, want %q", tc.printed, got, tc.want)
		}
	}
	if !Escapes("\\$a\n") || Escapes("$a\n") || Escapes("") {
		t.Error("Escapes: only the escaped answer counts")
	}
}
