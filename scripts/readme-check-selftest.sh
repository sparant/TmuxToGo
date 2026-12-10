#!/usr/bin/env bash
# scripts/readme-check.sh against fixtures: fires on each bad case, stays quiet on a good tree.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail=0
mk() { rm -rf "$T/R"; mkdir -p "$T/R/docs" "$T/R/screenshots"; : > "$T/R/screenshots/a.png"
  printf '# Title\n\n## Quick Start — fast\n\nSee [qs](#quick-start--fast), [d](docs/a.md), [d2](docs/a.md#part-one) and ![x](screenshots/a.png).\n\n```\n[not a link](#nope) item 123 /workspace\n```\n' > "$T/R/README.md"
  printf '# A\n\n## Part one\n\nBack to [top](../README.md#title).\n' > "$T/R/docs/a.md"; }
expect() { # expect <pass|fail> <name> [env...]
  local want="$1" name="$2"; shift 2
  if env README_CHECK_ROOT="$T/R" "$@" bash "$ROOT/scripts/readme-check.sh" >"$T/out" 2>&1; then got=pass; else got=fail; fi
  if [ "$got" = "$want" ]; then echo "selftest ok    $name"; else echo "selftest FAIL  $name (expected $want, got $got)"; cat "$T/out"; fail=1; fi
}
mk; expect pass "good tree (fenced code ignored)"
mk; echo 'Jump to [x](#no-such-heading).' >> "$T/R/README.md"; expect fail "dead same-file anchor"
mk; echo 'See [x](docs/a.md#missing).' >> "$T/R/README.md"; expect fail "dead cross-file anchor"
mk; echo 'See [x](docs/gone.md).' >> "$T/R/README.md"; expect fail "dead file link"
mk; echo '![x](screenshots/gone.png)' >> "$T/R/README.md"; expect fail "missing image"
mk; echo '<img src="screenshots/gone.gif" width="20%">' >> "$T/R/README.md"; expect fail "missing img tag"
mk; echo 'Fixed in item 289.' >> "$T/R/README.md"; expect fail "item number"
mk; echo 'Run /workspace/tmuxtogo/x' >> "$T/R/README.md"; expect fail "/workspace path"
mk; echo 'Copy ~/Projects/foo' >> "$T/R/README.md"; expect fail "~/Projects path"
mk; printf '# B\n' > "$T/R/docs/b.md"; expect fail "docs page not linked"
mk; expect fail "README over the line limit" README_MAX_LINES=3
mk; printf '## Same\n\n## Same\n\n[a](#same) [b](#same-1)\n' >> "$T/R/README.md"; expect pass "duplicate headings get -1"
mk; echo '[x](#same-2)' >> "$T/R/README.md"; expect fail "duplicate suffix that does not exist"
exit $fail
