package launch

// Connectivity is made and repaired only by the ladder; elsewhere a failure
// becomes a ladder event (item 284; user 2026-12-04: "Can we create a
// deterministic check that prevents reconnection attempts outside the
// connection ladder? … Looking for a clean way to prevent these style fixes
// from getting back in by accident.").
//
// The structure comes first (item 286, grant.go): listening, dialling,
// starting an attempt and dialling a spare take a Grant, and only this package
// can make a valid one, so other packages cannot connect at all and a function
// here that was handed no Grant cannot listen. This check covers what the
// compiler cannot, over pkg/launch and its sub-packages (not tests or
// testdata), and over tmuxtogo-launch for rule 2:
//
//  1. Primitives. A use of anything that opens a connection or a listener —
//     net.Listen*, net.Dial*, a net.Dialer or net.ListenConfig, ssh.Dial,
//     ssh.NewClient(Conn), tls.Dial/Listen, http.ListenAndServe*, or an
//     http.Transport with its own dialer — must be in a function on
//     allowedPrimitives, each with its reason: the one function behind a
//     Grant, a rung's check, a port probe, or a per-request client over a
//     connection the ladder made (a channel on the current attempt).
//  2. Grants. Making one (newGrant, a Grant literal), or a transport that
//     connects by itself (ConnectOnce), or TestingGrant, must be in a function
//     on allowedGrants: the ladder's rung code, the setup before the ladder
//     starts, a one-shot command with no session, the services configuration.
//     A Grant is not kept: only the types on allowedGrants may hold one.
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
	"grant.go:Grant.listen": "the one way a session's listener is made: it takes a valid Grant",
	"services.go:NewServiceManager": "the private services' proxy, whose dial is a per-request channel on the ladder's current " +
		"attempt (dialRemote)",
	"services.go:dialErr":                   "rung 1 check: a bare connect to a local listener (checkListener, Relisten)",
	"services.go:ServiceManager.probe":      "per-request: a HEAD through the proxy's channel dial on the current attempt",
	"rungs.go:supervisor.startAttempt":      "rung 2/3 rebuild: the attempt's own check client, per request over att.Dial",
	"config.go:freeLocalPort":               "port probe: bind, read the port, close (never a session listener)",
	"config.go:localPortFree":               "port probe: bind, close (never a session listener)",
	"adopt.go:verifyListener":               "setup, before the ladder starts: adopt-mode discovery asks each tmuxtogo candidate once, then closes",
	"sshx/sshx.go:Transport.dial":           "the SSH transport's one dial: it takes a valid Grant, reached from Connect, an attempt and Prewarm",
	"sshx/sshtest/server.go:Start":          "test SSH server (package sshtest, imported only by tests)",
	"sshx/sshtest/server.go:Server.forward": "test SSH server (package sshtest, imported only by tests)",
}

// allowedGrants is "<file>:<func or type>" → why (rule 2).
var allowedGrants = map[string]string{
	"grant.go:newGrant":                   "the constructor",
	"grant.go:ConnectOnce":                "the one-shot transport's own grant, which it never hands out",
	"grant.go:connectOnce":                "holds that grant",
	"grant.go:TestingGrant":               "tests of a Transport",
	"transport.go:AttemptSpec":            "carries the rung's grant to Transport.Start",
	"rungs.go:listenerRung.Rebuild":       "rung 1's rebuild",
	"rungs.go:sshRung.Rebuild":            "rung 2's rebuild",
	"rungs.go:remoteRung.Rebuild":         "rung 3's rebuild (it may start a new attempt)",
	"supervise.go:supervisor.run":         "rung 1 setup (the browser's port at start)",
	"supervise.go:supervisor.spareIfSlow": "the ladder's spare for a foreground event whose rung 2 check is slow",
	"services.go:ServiceManager.Sync":     "configuration: a service added, moved or flipped gets its listener",
	"flow.go:Run":                         "setup before the ladder starts: probe, deploy and session commands connect once",
	"install.go:InstallTmux":              "one-shot: a front-end installs tmux with no session",
	"adopt.go:verifyListener":             "setup before the ladder: adopt discovery's one forward",
}

// allowedLauncherGrants is rule 2 over tmuxtogo-launch (rule 1 is the library's:
// the command-line launcher reaches a target by running ssh).
var allowedLauncherGrants = map[string]string{
	"integrations.go:integrationsCommand": "the integrations subcommand: no session and no ladder",
}

// grantMakers are the names that make a Grant or a connecting transport.
var grantMakers = set("newGrant", "ConnectOnce", "TestingGrant")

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

// isGrantType matches Grant and launch.Grant.
func isGrantType(e ast.Expr) bool {
	switch x := e.(type) {
	case *ast.Ident:
		return x.Name == "Grant"
	case *ast.SelectorExpr:
		return x.Sel.Name == "Grant"
	}
	return false
}

// grantUses lists, in a function body or declaration, where a Grant is made.
func grantUses(n ast.Node) []string {
	var uses []string
	ast.Inspect(n, func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.Ident:
			if grantMakers[x.Name] {
				uses = append(uses, x.Name)
			}
		case *ast.CompositeLit:
			if x.Type != nil && isGrantType(x.Type) && len(x.Elts) > 0 {
				uses = append(uses, "Grant{…}")
			}
		}
		return true
	})
	return uses
}

// grantKeepers lists, in a package-level declaration, the types and variables
// that hold a Grant.
func grantKeepers(d *ast.GenDecl) []string {
	var names []string
	for _, sp := range d.Specs {
		switch x := sp.(type) {
		case *ast.TypeSpec:
			if st, ok := x.Type.(*ast.StructType); ok {
				for _, fl := range st.Fields.List {
					if isGrantType(fl.Type) {
						names = append(names, x.Name.Name)
						break
					}
				}
			}
		case *ast.ValueSpec:
			if x.Type != nil && isGrantType(x.Type) {
				names = append(names, x.Names[0].Name)
			}
		}
	}
	return names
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
func connectivityViolations(t *testing.T, root string, prims, grants map[string]string) []string {
	bad, _ := connectivityScan(t, root, prims, grants)
	return bad
}

// connectivityScan is connectivityViolations that also returns the entries of
// either list that matched a use. nil prims leaves rule 1 out.
func connectivityScan(t *testing.T, root string, prims, grants map[string]string) (bad []string, used map[string]bool) {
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
		report := func(pos token.Pos, who, verb string, uses []string, allowed map[string]string) {
			if len(uses) == 0 {
				return
			}
			if key := rel + ":" + who; allowed[key] != "" {
				used[key] = true
				return
			}
			for _, u := range uses {
				bad = append(bad, fmt.Sprintf("%s: %s %s %s", fset.Position(pos), who, verb, u))
			}
		}
		for _, d := range f.Decls {
			fd, ok := d.(*ast.FuncDecl)
			if !ok {
				if prims != nil {
					report(d.Pos(), "package level", "uses", primitiveUses(d), nil)
				}
				report(d.Pos(), "package level", "makes", grantUses(d), nil)
				if gd, ok := d.(*ast.GenDecl); ok {
					for _, name := range grantKeepers(gd) {
						report(d.Pos(), name, "keeps a", []string{"Grant"}, grants)
					}
				}
				continue
			}
			if fd.Body == nil {
				continue
			}
			caller := funcName(fd)
			if prims != nil {
				report(fd.Pos(), caller, "uses", primitiveUses(fd.Body), prims)
			}
			report(fd.Pos(), caller, "makes", grantUses(fd.Body), grants)
		}
	}
	sort.Strings(bad)
	return bad, used
}

func TestConnectivityIsMadeOnlyByTheLadder(t *testing.T) {
	check := func(root string, prims, grants map[string]string) {
		bad, used := connectivityScan(t, root, prims, grants)
		for _, list := range []map[string]string{prims, grants} {
			for k := range list {
				if !used[k] {
					t.Errorf("%s: allow-list entry %q matches no use: remove it (a stale entry would let a new use in unseen)", root, k)
				}
			}
		}
		if len(bad) > 0 {
			t.Errorf("connectivity made or repaired outside the ladder (plan-connection-ladder.md: connectivity is made and "+
				"repaired only by the ladder; elsewhere a failure becomes a ladder event). Route it through a rung, or raise "+
				"a ladder event where the failure is seen; list it in allowedPrimitives/allowedGrants only for rung code, "+
				"setup before the ladder, a one-shot command, a rung's check, a port probe or per-request traffic over the "+
				"ladder's connection:\n  %s", strings.Join(bad, "\n  "))
		}
	}
	check(".", allowedPrimitives, allowedGrants)
	check(filepath.Join("..", "..", "tmuxtogo-launch"), nil, allowedLauncherGrants)
}

// The check proves itself on fixtures: the side paths item 284's first fix
// had (a services sync re-listening, the front's own re-listen, a heal hook),
// new dials and clients outside the rungs, and a lazy dial under a grant of its
// own are reported; the allowed shape is not.
func TestTheConnectivityCheckFiresOnSidePaths(t *testing.T) {
	bad := connectivityViolations(t, filepath.Join("testdata", "connlint", "bad"), allowedPrimitives, allowedGrants)
	want := []string{
		"ServiceManager.Heal makes newGrant",
		"ServiceManager.List makes Grant{…}",
		"supervisor.serveFront makes newGrant",
		"supervisor.serveFront uses net.Listen",
		"supervisor.redial uses net.DialTimeout",
		"supervisor.redial uses ssh.Dial",
		"Transport.Run makes ConnectOnce",
		"keeper keeps a Grant",
		"package level makes newGrant",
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
	if good := connectivityViolations(t, filepath.Join("testdata", "connlint", "good"), allowedPrimitives, allowedGrants); len(good) > 0 {
		t.Errorf("the check fired on the allowed shape:\n%s", strings.Join(good, "\n"))
	}
}
