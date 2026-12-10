#!/usr/bin/env bash
# name-lint.sh — fail when a tracked file still carries the old webtmux name.
#
# Usage: name-lint.sh <repo> [--prefix-list <file>] [--allow <file>]... [--max <n>]
#
# Fails (exit 1) on, in every tracked text file and every tracked path:
#   - a case-insensitive `webtmux` or `web-tmux`;
#   - the old form of any `keep` token of the reviewed short-prefix list (`@wt_state`, `wt-host`, …),
#     or its rules-1–4 form (WTL_WEBTMUX and WTL_TMUXTOGO both count). There is no compatibility:
#     no code may keep reading an old name (TmuxToGo rename, master decision 2026-12-09).
# Exit 0 clean, 1 findings, 2 usage or setup error (no prefix list, not a git repo).
#
# Self-contained so it can be copied into a repo. It needs python3 and git, and the prefix list:
# --prefix-list <file>, else $NAME_LINT_PREFIX_LIST, else rename-tmuxtogo.prefix-list beside this
# script (copy the two together).
#
# Reads tracked files only (`git ls-files`, working-tree content), skips binaries (a known binary
# extension, not UTF-8, or a NUL in the first 8000 bytes of a file without a known source/text
# extension), symlinks and submodules.
#
# Allowlist: built-ins, then <repo>/.name-lint-allow if present, then each --allow file. One entry
# per line, '#' starts a comment line:
#   path <glob>     skip every tracked file whose repo-relative path matches (fnmatch: `*` also
#                   crosses '/'; a glob ending in '/' matches everything below that folder)
#   line <text>     a line equal to <text> (trailing whitespace ignored) passes, in any file
# Example:
#   path docs/history/*
#   line TmuxToGo began as a fork of [webtmux](https://github.com/chrismccord/webtmux), itself a fork of [gotty](https://github.com/yudai/gotty).
# Built-in path globs: *tmuxtogo-rename* (rename plans, plan-artifacts/tmuxtogo-rename/),
# *rename-tmuxtogo* (the rename tool, this prefix list, their tests), *name-lint* (this script, its
# allow file and test), vendor/ and */vendor/* (vendored third-party code).
# Same format and built-ins as rename-tmuxtogo.sh. Self-test: tests/test-name-lint.sh beside the tool;
# a copy in a product repo ships its own name-lint-selftest.sh. A subdirectory argument lints the
# files under it (paths are taken relative to the repo top).
set -uo pipefail
unset $(git rev-parse --local-env-vars)   # a git hook's GIT_DIR would override every -C below
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v python3 >/dev/null || { echo "name-lint: python3 is required" >&2; exit 2; }
exec python3 - "$HERE" "$@" <<'PY'
import fnmatch, os, re, subprocess, sys

HERE = sys.argv[1]; args = sys.argv[2:]
def usage(msg):
    sys.stderr.write("name-lint: %s\nusage: name-lint.sh <repo> [--prefix-list <file>] [--allow <file>]... [--max <n>]\n" % msg)
    sys.exit(2)
repo, allow_files, maxn = None, [], 40
plist = os.environ.get("NAME_LINT_PREFIX_LIST") or os.path.join(HERE, "rename-tmuxtogo.prefix-list")
i = 0
while i < len(args):
    a = args[i]
    if a in ("--prefix-list", "--allow", "--max"):
        if i + 1 >= len(args): usage(a + " needs a value")
        v = args[i + 1]; i += 1
        if a == "--prefix-list": plist = v
        elif a == "--allow": allow_files.append(v)
        else: maxn = int(v)
    elif a.startswith("-"): usage("unknown option " + a)
    elif repo is None: repo = a
    else: usage("one repo only")
    i += 1
if repo is None: usage("no repo given")

# ---------- shared pieces (kept identical to rename-tmuxtogo.sh) ----------
DEFAULT_ALLOW = ["*tmuxtogo-rename*", "*rename-tmuxtogo*", "*name-lint*", "vendor/", "*/vendor/*"]
BINEXT = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".icns", ".ai", ".pdf", ".psd", ".sketch", ".woff",
          ".woff2", ".ttf", ".otf", ".eot", ".zip", ".gz", ".tgz", ".xz", ".bz2", ".tar", ".mp4", ".mov",
          ".webm", ".webp", ".heic", ".car", ".a", ".o", ".so", ".dylib", ".jar", ".wasm", ".keychain",
          ".p12", ".mobileprovision", ".der", ".sqlite", ".db"}
RUN = re.compile(r"[A-Za-z0-9_@-]+")
HUMP_START = re.compile(r"^([_@-]*)(wt|WT|Wt)")
HUMP_INNER = re.compile(r"(?<=[a-z0-9])Wt(?=[A-Z])")
HUMP_SEG = re.compile(r"(?<=[A-Za-z0-9])[-_](wt|WT)[-_]")   # an inner segment, e.g. data-wt-hosted

def load_allow(paths):
    globs, lines = list(DEFAULT_ALLOW), set()
    for p in paths:
        if not os.path.isfile(p): continue
        for raw in open(p, encoding="utf-8"):
            s = raw.rstrip("\r\n")
            if not s.strip() or s.lstrip().startswith("#"): continue
            kind, _, val = s.partition(" ")
            if kind == "path" and val.strip(): globs.append(val.strip())
            elif kind == "line" and val.strip(): lines.add(val.rstrip())
            else: sys.stderr.write("name-lint: %s: bad allow entry: %s\n" % (p, s)); sys.exit(2)
    return globs, lines

def path_allowed(path, globs):
    for g in globs:
        if g.endswith("/"):
            if path.startswith(g) or fnmatch.fnmatchcase(path, g + "*"): return True
        elif fnmatch.fnmatchcase(path, g): return True
    return False

# source files are text even with a NUL byte in them (resources/js/window-tree.js has one in a template string)
TEXTEXT = {".js", ".mjs", ".cjs", ".ts", ".go", ".swift", ".m", ".h", ".c", ".py", ".sh", ".bash", ".zsh",
           ".md", ".txt", ".json", ".html", ".css", ".yml", ".yaml", ".toml", ".plist", ".xml", ".pbxproj"}

def is_binary(path, data):
    ext = os.path.splitext(path)[1].lower()
    if ext in BINEXT or (b"\0" in data[:8000] and ext not in TEXTEXT): return True
    try: data.decode("utf-8")
    except UnicodeDecodeError: return True
    return False

def tokens(text):
    for m in RUN.finditer(text):
        s, tok = m.start(), m.group(0)
        if s > 0 and text[s - 1] == "\\" and tok[0] in "ntr" and len(tok) > 1:
            s += 1; tok = tok[1:]
        if HUMP_START.match(tok) or HUMP_INNER.search(tok) or HUMP_SEG.search(tok):
            yield s, s + len(tok), tok

def rules14(t):
    t = re.sub(r"WebTmux|Webtmux", "TmuxToGo", t); t = t.replace("WEBTMUX", "TMUXTOGO")
    t = re.sub(r"webtmux(?=[A-Z])", "tmuxToGo", t); return t.replace("webtmux", "tmuxtogo")

# ---------- lint ----------
if not os.path.isfile(plist):
    sys.stderr.write("name-lint: prefix list not found: %s (copy rename-tmuxtogo.prefix-list beside name-lint.sh, or pass --prefix-list)\n" % plist)
    sys.exit(2)
old = set()
for raw in open(plist, encoding="utf-8"):
    f = raw.rstrip("\r\n").split("\t")
    if len(f) >= 3 and f[0] == "keep": old.add(f[1]); old.add(rules14(f[1]))
if not old:
    sys.stderr.write("name-lint: %s has no keep tokens\n" % plist); sys.exit(2)

r = subprocess.run(["git", "-C", repo, "ls-files", "-s", "-z", "--full-name"], capture_output=True)
if r.returncode != 0:
    sys.stderr.write("name-lint: git ls-files failed in %s: %s\n" % (repo, r.stderr.decode(errors="replace").strip())); sys.exit(2)
top = subprocess.run(["git", "-C", repo, "rev-parse", "--show-toplevel"], capture_output=True).stdout.decode().strip()
globs, allowed_lines = load_allow([os.path.join(top, ".name-lint-allow")] + allow_files)
NAME = re.compile(r"web-?tmux", re.I)

found = []
def check_text(where, line):
    if line.rstrip() in allowed_lines: return
    for m in NAME.finditer(line): found.append("%s: %s" % (where, m.group(0)))
    for _, _, tok in tokens(line):
        if tok in old: found.append("%s: %s (old short-prefix token)" % (where, tok))

files = 0
for rec in r.stdout.split(b"\0"):
    if not rec: continue
    meta, path = rec.split(b"\t", 1)
    path = path.decode("utf-8", "surrogateescape"); mode = meta.split()[0].decode()
    if path_allowed(path, globs): continue
    check_text(path + " (path)", path)
    if mode in ("120000", "160000"): continue
    try: data = open(os.path.join(top, path), "rb").read()
    except OSError: continue
    if is_binary(path, data): continue
    files += 1
    for n, line in enumerate(data.decode("utf-8").splitlines(), 1):
        check_text("%s:%d" % (path, n), line)

if found:
    for f in found[:maxn]: print(f)
    if len(found) > maxn: print("… %d more" % (len(found) - maxn))
    print("name-lint: FAIL — %d old-name finding(s) in %s (rename them, or allow a line/path in .name-lint-allow)" % (len(found), repo))
    sys.exit(1)
print("name-lint: OK — %d tracked text files, no webtmux and no old short-prefix token" % files)
PY
