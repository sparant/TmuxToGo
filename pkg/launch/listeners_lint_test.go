package launch

// Connectivity is repaired only by the ladder (item 284; user 2026-12-04: "We
// don't want to get back to the state where an error triggers a random
// patchwork of fix attempts"). Every local listener the session needs is rung
// 1's declared connectivity (rungs.go): it is made at setup or for a changed
// configuration, and made again only by rung 1's rebuild. This lint keeps it
// so: in this package's code, every call that makes (or makes again) a
// listener — a callee named listen…/relisten… (net.Listen, the listen hooks,
// listenService, Relisten, …; not listener…) — must come from a caller on the
// list below, each with its reason. A new caller fails the test until it is
// listed here with a reason a reviewer accepts.

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// allowedListens is caller → callee → why. Callers are "Type.Method" or
// "func"; a callee is the called name (net.Listen is "Listen").
var allowedListens = map[string]map[string]string{
	// Setup the rung owns: the browser's port, once, when the launcher starts.
	"supervisor.run": {"listenFront": "setup: the browser's port at start"},
	"listenFront":    {"Listen": "setup: the browser's port at start"},
	// Rung 1's rebuild and its parts.
	"listenerRung.Rebuild":        {"relisten": "rung 1's rebuild"},
	"supervisor.relisten":         {"listenFrontAgain": "rung 1's rebuild: the browser's port", "Relisten": "rung 1's rebuild: the services' listeners"},
	"supervisor.listenFrontAgain": {"Listen": "rung 1's rebuild: the browser's port", "listen": "rung 1's rebuild: the browser's port (test hook)"},
	"ServiceManager.Relisten":     {"listenService": "rung 1's rebuild: a service's listener"},
	// The one place a service listener is made: for the configuration (Sync)
	// and for rung 1's rebuild (Relisten), never anywhere else.
	"ServiceManager.Sync":          {"listenService": "configuration: a service added, moved or flipped"},
	"ServiceManager.listenService": {"listen": "makes the service listener", "listenPublic": "makes a public service's listener"},
	"ServiceManager.listenPublic":  {"listen": "a public service's stable port"},
	// Port probes: bind and close at once; never a session listener.
	"freeLocalPort": {"Listen": "port probe: bind, read the port, close"},
	"localPortFree": {"Listen": "port probe: bind, close"},
}

// isListenCall says whether a callee name makes a listener.
func isListenCall(name string) bool {
	n := strings.TrimPrefix(strings.ToLower(name), "re")
	return strings.HasPrefix(n, "listen") && !strings.HasPrefix(n, "listener")
}

// listenViolations lists the listener-making calls in dir's non-test Go files
// whose caller → callee pair is not allowed.
func listenViolations(t *testing.T, dir string, allowed map[string]map[string]string) []string {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Fatalf("no Go files in %s: the lint would pass blind", dir)
	}
	fset := token.NewFileSet()
	var bad []string
	for _, path := range files {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		src, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		f, err := parser.ParseFile(fset, path, src, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range f.Decls {
			fd, ok := d.(*ast.FuncDecl)
			if !ok || fd.Body == nil {
				continue
			}
			caller := fd.Name.Name
			if fd.Recv != nil && len(fd.Recv.List) == 1 {
				rt := fd.Recv.List[0].Type
				if st, ok := rt.(*ast.StarExpr); ok {
					rt = st.X
				}
				if id, ok := rt.(*ast.Ident); ok {
					caller = id.Name + "." + caller
				}
			}
			ast.Inspect(fd.Body, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok {
					return true
				}
				var callee string
				switch fn := call.Fun.(type) {
				case *ast.Ident:
					callee = fn.Name
				case *ast.SelectorExpr:
					callee = fn.Sel.Name
				default:
					return true
				}
				if isListenCall(callee) && allowed[caller][callee] == "" {
					bad = append(bad, fmt.Sprintf("%s: %s calls %s", fset.Position(call.Pos()), caller, callee))
				}
				return true
			})
		}
	}
	sort.Strings(bad)
	return bad
}

func TestOnlyTheLadderRepairsListeners(t *testing.T) {
	if bad := listenViolations(t, ".", allowedListens); len(bad) > 0 {
		t.Fatalf("a listener is made outside rung 1's setup and rebuild (connectivity is repaired only by the ladder; "+
			"plan-connection-ladder.md, item 284). Route the repair through rung 1, or list the caller in allowedListens with its reason:\n  %s",
			strings.Join(bad, "\n  "))
	}
}

// The lint proves itself on fixtures: the side paths item 284's first fix had
// (a services sync re-listening, the front's own re-listen, a heal hook) are
// reported; the allowed shape is not.
func TestTheListenerLintFiresOnSidePaths(t *testing.T) {
	bad := listenViolations(t, filepath.Join("testdata", "listenlint", "bad"), allowedListens)
	want := []string{
		"ServiceManager.Heal calls listenService",
		"ServiceManager.List calls Relisten",
		"supervisor.serveFront calls Listen",
		"supervisor.serveFront calls relistenFront",
	}
	got := strings.Join(bad, "\n")
	for _, w := range want {
		if !strings.Contains(got, w) {
			t.Errorf("the lint missed %q; it reported:\n%s", w, got)
		}
	}
	if len(bad) != len(want) {
		t.Errorf("%d reports, want %d:\n%s", len(bad), len(want), got)
	}
	if good := listenViolations(t, filepath.Join("testdata", "listenlint", "good"), allowedListens); len(good) > 0 {
		t.Errorf("the lint fired on the allowed shape:\n%s", strings.Join(good, "\n"))
	}
}
