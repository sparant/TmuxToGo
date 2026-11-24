package integrations

import (
	"bufio"
	"bytes"
	"fmt"
	"regexp"
	"strings"
)

// Manifest is an integration's manifest file: key: value lines, # comments.
type Manifest struct {
	ID      string // folder name too
	Name    string // for people
	Version string // dotted numbers; the payload this build carries
	Summary string // one line, for people
	// Requires lists tools that must be on the PATH; any missing means not-applicable.
	Requires []string
	// Applies is a shell test; false means not-applicable. Defaults to "true".
	Applies string
}

var (
	idRE      = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)
	versionRE = regexp.MustCompile(`^[0-9]+(\.[0-9]+)*$`)
)

// ParseManifest reads a manifest. Unknown or repeated keys are errors, loudly: a
// misspelt key in a contributed manifest must not be silently ignored.
func ParseManifest(data []byte) (Manifest, error) {
	var m Manifest
	seen := map[string]bool{}
	sc := bufio.NewScanner(bytes.NewReader(data))
	n := 0
	for sc.Scan() {
		n++
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			return m, fmt.Errorf("manifest line %d: want \"key: value\", got %q", n, line)
		}
		key, val = strings.TrimSpace(key), strings.TrimSpace(val)
		if seen[key] {
			return m, fmt.Errorf("manifest line %d: key %q given twice", n, key)
		}
		seen[key] = true
		switch key {
		case "id":
			m.ID = val
		case "name":
			m.Name = val
		case "version":
			m.Version = val
		case "summary":
			m.Summary = val
		case "requires":
			m.Requires = strings.Fields(val)
		case "applies":
			m.Applies = val
		default:
			return m, fmt.Errorf("manifest line %d: unknown key %q (known: id, name, version, summary, requires, applies)", n, key)
		}
	}
	for _, k := range []string{"id", "name", "version", "summary"} {
		if !seen[k] || map[string]string{"id": m.ID, "name": m.Name, "version": m.Version, "summary": m.Summary}[k] == "" {
			return m, fmt.Errorf("manifest: %q is required", k)
		}
	}
	if !idRE.MatchString(m.ID) {
		return m, fmt.Errorf("manifest: id %q must be lower-case letters, digits and hyphens", m.ID)
	}
	if !versionRE.MatchString(m.Version) {
		return m, fmt.Errorf("manifest: version %q must be dotted numbers, like 1 or 1.2", m.Version)
	}
	for _, r := range m.Requires {
		if !regexp.MustCompile(`^[A-Za-z0-9._+-]+$`).MatchString(r) {
			return m, fmt.Errorf("manifest: requires %q is not a plain tool name", r)
		}
	}
	if m.Applies == "" {
		m.Applies = "true"
	}
	return m, nil
}
