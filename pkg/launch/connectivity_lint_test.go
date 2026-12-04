package launch

// Connectivity is made and repaired only by the ladder; elsewhere a failure
// becomes a ladder event (item 284; user 2026-12-04: "Can we create a
// deterministic check that prevents reconnection attempts outside the
// connection ladder? … Looking for a clean way to prevent these style fixes
// from getting back in by accident.").
//
// Two rules over this package's code (pkg/launch and its sub-packages, not
// tests or testdata):
//
//  1. Primitives. A use of anything that opens a connection or a listener —
//     net.Listen*, net.Dial*, a net.Dialer or net.ListenConfig, ssh.Dial,
//     ssh.NewClient(Conn), tls.Dial/Listen, http.ListenAndServe*, or an
//     http.Transport with its own dialer — must be in a function on
//     allowedPrimitives, each with its reason: rung code (setup and rebuild),
//     a rung's check, a port probe, or a per-request client over a
//     connection the ladder made (a channel on the current attempt).
//  2. Listener repair. Every call that makes a listener again through a hook
//     or helper (a callee named listen…/relisten…: the listen hooks,
//     listenService, Relisten, …) must come from a caller on allowedListens:
//     rung 1's setup and rebuild, or the services configuration. Rule 1 cannot
//     see these (the hook holds net.Listen as a value set once).
//
// A new entry on either list is a reviewed decision; never add one to make a
// repair outside the ladder pass. Route it through the rung, or raise a
// ladder event where the failure is seen.

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// allowedPrimitives is "<file relative to pkg/launch>:<func>" → why.
var allowedPrimitives = map[string]string{
	"front.go:listenFront":                 "rung 1 setup: the browser's port at start",
	"front.go:supervisor.listenFrontAgain": "rung 1 rebuild: the browser's port at the same address",
	"services.go:NewServiceManager": "the services' listen hook (net.Listen, called only by listenService: rule 2) and the private " +
		"services' proxy, whose dial is a per-request channel on the ladder's current attempt (dialRemote)",
	"services.go:dialErr":                   "rung 1 check: a bare connect to a local listener (checkListener, Relisten)",
	"services.go:ServiceManager.probe":      "per-request: a HEAD through the proxy's channel dial on the current attempt",
	"rungs.go:supervisor.startAttempt":      "rung 2/3 rebuild: the attempt's own check client, per request over att.Dial",
	"config.go:freeLocalPort":               "port probe: bind, read the port, close (never a session listener)",
	"config.go:localPortFree":               "port probe: bind, close (never a session listener)",
	"adopt.go:verifyListener":               "setup, before the ladder starts: adopt-mode discovery asks each webtmux candidate once, then closes",
	"sshx/sshx.go:Transport.dial":           "the SSH transport's one dial (rung 2's rebuild via Start; see HANDOFF-284 for Run's lazy dial, owed to the structure step)",
	"sshx/sshtest/server.go:Start":          "test SSH server (package sshtest, imported only by tests)",
	"sshx/sshtest/server.go:Server.forward": "test SSH server (package sshtest, imported only by tests)",
}

// allowedListens is caller → callee → why, for rule 2. Callers are
// "Type.Method" or "func"; a callee is the called name (net.Listen is
// "Listen").
var allowedListens = map[string]map[string]string{
	// Setup the rung owns: the browser's port, once, when the launcher starts.
	"supervisor.run": {"listenFront": "rung 1 setup: the browser's port at start"},
	"listenFront":    {"Listen": "rung 1 setup: the browser's port at start"},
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
	// The test SSH server (tests only).
	"Start": {"Listen": "test SSH server (package sshtest)"},
}

// primitive names: package ident → selector names that open connectivity.
var primitives = map[string]map[string]bool{
	"net":  set("Listen", "ListenTCP", "ListenUDP", "ListenUnix", "ListenPacket", "ListenIP", "ListenMulticastUDP", "ListenUnixgram", "FileListener", "Dial", "DialTimeout", "DialTCP", "DialUDP", "DialUnix", "DialIP"),
	"tls":  set("Dial", "DialWithDialer", "Listen", "NewListener"),
	"ssh":  set("Dial", "NewClient", "NewClientConn"),
	"http": set("ListenAndServe", "ListenAndServeTLS"),
}

// dialerTypes are types whose value is a dialing or listening capability.
var dialerTypes = map[string]map[string]bool{
	"net":   set("Dialer", "ListenConfig"),
	"tls":   set("Dialer"),
	"proxy": set("Dialer"),
}

// transportDialFields mark an http.Transport with its own dialer.
var transportDialFields = set("Dial", "DialContext", "DialTLS", "DialTLSContext")

func set(names ...string) map[string]bool {
	m := map[string]bool{}
	for _, n := range names {
		m[n] = true
	}
	return m
}

// isListenCall says whether a callee name makes a listener (rule 2).
func isListenCall(name string) bool {
	n := strings.TrimPrefix(strings.ToLower(name), "re")
	return strings.HasPrefix(n, "listen") && !strings.HasPrefix(n, "listener")
}

// funcName is "Type.Method" or "func" for a declaration.
func funcName(fd *ast.FuncDecl) string {
	name := fd.Name.Name
	if fd.Recv != nil && len(fd.Recv.List) == 1 {
		rt := fd.Recv.List[0].Type
		if st, ok := rt.(*ast.StarExpr); ok {
			rt = st.X
		}
		if id, ok := rt.(*ast.Ident); ok {
			name = id.Name + "." + name
		}
	}
	return name
}

// pkgSel matches pkg.Name.
func pkgSel(e ast.Expr) (pkg, name string, ok bool) {
	se, isSel := e.(*ast.SelectorExpr)
	if !isSel {
		return "", "", false
	}
	id, isID := se.X.(*ast.Ident)
	if !isID {
		return "", "", false
	}
	return id.Name, se.Sel.Name, true
}

// primitiveUses lists, in one function body (or package-level declaration),
// the connectivity primitives it uses.
func primitiveUses(n ast.Node) []string {
	var uses []string
	ast.Inspect(n, func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.SelectorExpr:
			if p, s, ok := pkgSel(x); ok && primitives[p][s] {
				uses = append(uses, p+"."+s)
			}
		case *ast.CompositeLit:
			if p, s, ok := pkgSel(x.Type); ok {
				if dialerTypes[p][s] {
					uses = append(uses, p+"."+s+"{}")
				}
				if p == "http" && s == "Transport" {
					for _, el := range x.Elts {
						if kv, ok := el.(*ast.KeyValueExpr); ok {
							if k, ok := kv.Key.(*ast.Ident); ok && transportDialFields[k.Name] {
								uses = append(uses, "http.Transport{"+k.Name+"}")
							}
						}
					}
				}
			}
		case *ast.ValueSpec:
			if p, s, ok := pkgSel(x.Type); ok && dialerTypes[p][s] {
				uses = append(uses, "var "+p+"."+s)
			}
		case *ast.AssignStmt:
			// t.DialContext = … on an http.Transport built elsewhere.
			for _, l := range x.Lhs {
				if se, ok := l.(*ast.SelectorExpr); ok && transportDialFields[se.Sel.Name] {
					uses = append(uses, "."+se.Sel.Name+" =")
				}
			}
		}
		return true
	})
	return uses
}

// connectivityViolations scans root's non-test Go files (recursively, not
// testdata) for uses outside the allow-lists.
func connectivityViolations(t *testing.T, root string, prims map[string]string, listens map[string]map[string]string) []string {
	bad, _ := connectivityScan(t, root, prims, listens)
	return bad
}

// connectivityScan is connectivityViolations that also returns the
// allowedPrimitives entries that matched a use.
func connectivityScan(t *testing.T, root string, prims map[string]string, listens map[string]map[string]string) (bad []string, used map[string]bool) {
	t.Helper()
	var files []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && d.Name() == "testdata" && path != root {
			return filepath.SkipDir
		}
		if !d.IsDir() && strings.HasSuffix(path, ".go") && !strings.HasSuffix(path, "_test.go") {
			files = append(files, path)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Fatalf("no Go files under %s: the check would pass blind", root)
	}
	fset := token.NewFileSet()
	used = map[string]bool{}
	for _, path := range files {
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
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
			if !ok {
				for _, u := range primitiveUses(d) {
					bad = append(bad, fmt.Sprintf("%s: package level uses %s", fset.Position(d.Pos()), u))
				}
				continue
			}
			if fd.Body == nil {
				continue
			}
			caller := funcName(fd)
			if uses := primitiveUses(fd.Body); prims[rel+":"+caller] == "" {
				for _, u := range uses {
					bad = append(bad, fmt.Sprintf("%s: %s uses %s", fset.Position(fd.Pos()), caller, u))
				}
			} else if len(uses) > 0 {
				used[rel+":"+caller] = true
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
				if isListenCall(callee) && listens[caller][callee] == "" {
					bad = append(bad, fmt.Sprintf("%s: %s calls %s", fset.Position(call.Pos()), caller, callee))
				}
				return true
			})
		}
	}
	sort.Strings(bad)
	return bad, used
}

func TestConnectivityIsMadeOnlyByTheLadder(t *testing.T) {
	bad, used := connectivityScan(t, ".", allowedPrimitives, allowedListens)
	for k := range allowedPrimitives {
		if !used[k] {
			t.Errorf("allowedPrimitives entry %q matches no use: remove it (a stale entry would let a new use in unseen)", k)
		}
	}
	if len(bad) > 0 {
		t.Fatalf("connectivity made or repaired outside the ladder (plan-connection-ladder.md: connectivity is made and "+
			"repaired only by the ladder; elsewhere a failure becomes a ladder event). Route it through a rung, or raise "+
			"a ladder event where the failure is seen; list it in allowedPrimitives/allowedListens only for rung code, "+
			"a rung's check, a port probe or per-request traffic over the ladder's connection:\n  %s",
			strings.Join(bad, "\n  "))
	}
}

// The check proves itself on fixtures: the side paths item 284's first fix
// had (a services sync re-listening, the front's own re-listen, a heal hook)
// and new dials and clients outside the rungs are reported; the allowed shape
// is not.
func TestTheConnectivityCheckFiresOnSidePaths(t *testing.T) {
	bad := connectivityViolations(t, filepath.Join("testdata", "connlint", "bad"), allowedPrimitives, allowedListens)
	want := []string{
		"ServiceManager.Heal calls listenService",
		"ServiceManager.List calls Relisten",
		"supervisor.serveFront calls Listen",
		"supervisor.serveFront calls relistenFront",
		"supervisor.serveFront uses net.Listen",
		"supervisor.redial uses net.DialTimeout",
		"supervisor.redial uses ssh.Dial",
		"healthClient uses http.Transport{DialContext}",
		"healthClient uses net.Dialer{}",
		"probeAgain uses var net.Dialer",
		"package level uses net.Dial",
	}
	got := strings.Join(bad, "\n")
	for _, w := range want {
		if !strings.Contains(got, w) {
			t.Errorf("the check missed %q; it reported:\n%s", w, got)
		}
	}
	if len(bad) != len(want) {
		t.Errorf("%d reports, want %d:\n%s", len(bad), len(want), got)
	}
	if good := connectivityViolations(t, filepath.Join("testdata", "connlint", "good"), allowedPrimitives, allowedListens); len(good) > 0 {
		t.Errorf("the check fired on the allowed shape:\n%s", strings.Join(good, "\n"))
	}
}
