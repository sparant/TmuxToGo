package server

import (
	"strings"
	"testing"
)

func TestSanitizeProfileKey(t *testing.T) {
	cases := []struct {
		name, in, want string
	}{
		{"default desktop", "desktop-default", "desktop-default"},
		{"default iphone", "iphone-default", "iphone-default"},
		{"digits and hyphens in the name", "desktop-work-2", "desktop-work-2"},
		{"longest platform", "abcdefghijklmnop-x", "abcdefghijklmnop-x"},
		{"longest name", "desktop-" + strings.Repeat("a", 24), "desktop-" + strings.Repeat("a", 24)},
		{"empty", "", ""},
		{"upper case", "Desktop-default", ""},
		{"upper case name", "desktop-Work", ""},
		{"missing name", "desktop-", ""},
		{"missing platform", "-default", ""},
		{"no separator", "desktop", ""},
		{"name starts with hyphen", "desktop--x", ""},
		{"platform too long", "abcdefghijklmnopq-x", ""},
		{"name too long", "desktop-" + strings.Repeat("a", 25), ""},
		{"space", "desktop-my work", ""},
		{"semicolon", "desktop-a;kill-server", ""},
		{"dollar", "desktop-$x", ""},
		{"quote", "desktop-a'b", ""},
		{"backtick", "desktop-`x`", ""},
		{"newline", "desktop-a\nb", ""},
		{"trailing newline", "desktop-a\n", ""},
		{"underscore", "desktop-a_b", ""},
	}
	for _, tc := range cases {
		if got := sanitizeProfileKey(tc.in); got != tc.want {
			t.Errorf("%s: sanitizeProfileKey(%q) = %q, want %q", tc.name, tc.in, got, tc.want)
		}
	}
}
