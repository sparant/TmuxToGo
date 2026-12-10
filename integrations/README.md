# Integrations

An **integration** sets up one thing on a machine so its windows report their state to tmuxtogo's
stoplights: the bash prompt hooks, Claude Code's hooks, and (later) others. Each is a folder of plain
`sh` scripts with a short manifest. There is no Go in one, so you can write and contribute one without
knowing Go. The launchers (`tmuxtogo-launch integrations …` and the iPhone app) run them over ssh
through the generic runner in `pkg/integrations`.

```
integrations/<id>/
  manifest          key: value lines
  detect.sh         read-only; prints one state word, then optional detail lines
  apply.sh          brings the machine to this version (install, update and re-apply are the same script)
  remove.sh         takes out what apply put in
  verify.sh         optional: does it actually work? exit 0 = yes
  files/…           the payload, copied to the machine before apply.sh runs
  test.sh           run by `test/integrations.sh` (and so by CI) against a temp HOME
integrations/example/   a toy that documents the contract by example; never offered to users
integrations/gate.sh    run by the runner in front of every detect.sh (turns requires/applies into not-applicable)
integrations/testlib.sh helpers for test.sh
```

## The manifest

```
id: bash
name: Bash stoplight hooks
version: 1
summary: Paints each tmux window green while a command runs and red at the prompt.
requires: tmux
applies: command -v bash >/dev/null 2>&1
```

| key | meaning |
|---|---|
| `id` | the folder name: lower-case letters, digits, hyphens |
| `name`, `summary` | for people; one line each |
| `version` | dotted numbers (`1`, `1.2`). The version of the payload this build carries; raise it whenever `files/` or the scripts change what lands on a machine |
| `requires` | space-separated tools that must be on the PATH (`command -v`); any missing means `not-applicable` |
| `applies` | optional shell test; false means `not-applicable` (default `true`) |

`#` starts a comment line. An unknown or repeated key is an error, loudly. The runner never offers
an integration whose manifest does not parse.

## What a script sees

Every script runs under `sh -c`, with no stdin and `$HOME` as the user's real home, with this environment:

| variable | value |
|---|---|
| `TTG_INT_DIR` | where the applied payload lives: `~/.local/share/tmuxtogo/integrations/<id>/` |
| `TTG_INT_SRC` | where to **read the payload from**. For `apply.sh` it is `TTG_INT_DIR` (the payload is copied there first). For `detect.sh` and for a dry run it is a staging copy of the payload this launcher carries, so a script can compare the machine with what it would install without installing it. For `remove.sh` and `verify.sh` it is `TTG_INT_DIR` (which may not exist for `remove.sh`) |
| `TTG_INT_VERSION` | the manifest's version that this launcher carries |
| `TTG_INT_BACKUP` | a folder (not created for you) to copy any user file into before editing it |
| `TTG_INT_DRYRUN` | `1`: change nothing, print the changes as a unified diff (`diff -u`) on stdout. Mandatory for `apply.sh` and `remove.sh` |
| `TTG_INT_REQUIRES`, `TTG_INT_APPLIES` | the manifest values (used by `gate.sh`) |

The payload folder also holds a `VERSION` file with the version it was installed at; `detect.sh`
reads `$TTG_INT_DIR/VERSION` for the installed version.

Write POSIX `sh` (the target's `sh` may be dash or busybox). Do not read stdin. Exit 0 means done;
anything else is a failure and the last lines of stderr are shown to the user.

## `detect.sh`

Read-only. Print one of these words on the first line, then optional detail lines for people:

| answer | meaning |
|---|---|
| `missing` | not set up |
| `current` | set up, at this version, and working |
| `outdated` | set up from an older payload (also: set up in some files but not others) |
| `modified` | set up, but the user edited what we wrote; apply would overwrite their edit |
| `broken` | set up but not working, or a file we must edit cannot be parsed (never rewrite one of those) |
| `newer` | the machine has a newer payload than this launcher carries; the runner never downgrades |

`not-applicable` is not written by scripts: `gate.sh` prints it from the manifest. A detail line
`installed: <version>` is read by the runner as the version on the machine and not shown as detail.
Detect by behaviour where you can (the bash one asks a real `bash -ic` whether the hooks loaded).

## `apply.sh` and `remove.sh`

- **One script for install, update and re-apply.** Running it twice must change nothing the second
  time (print `no changes`).
- **Keep the user's files safe.** Edit a user file only inside a marked block, and copy the file to
  `$TTG_INT_BACKUP` first. The convention is:

  ```
  # >>> tmuxtogo <what> >>>
  …
  # <<< tmuxtogo <what> <<<
  ```

  The block should only `source` the payload, so most updates replace the payload alone. `remove.sh`
  takes the block (and the blank line before it) out and leaves everything else as it was. Write
  through the path (`cat new > file`), not `mv`, so a symlinked dotfile keeps pointing where it did.
  Never rewrite a file you cannot parse; exit 1 and say why on stderr.
- **Dry run.** With `TTG_INT_DRYRUN=1` write nothing at all and print `diff -u` output.
- The runner copies the payload before `apply.sh`, deletes `TTG_INT_DIR` after a successful
  `remove.sh`, and records applies and declines in `~/.local/state/tmuxtogo/integrations.json`; scripts do not touch that.

## Never downgrade

If `detect.sh` says `newer` the runner skips `apply.sh`. `current` is skipped too.

## A worked example

`integrations/example/` keeps one file, `~/.tmuxtogo-example`, in step with `files/greeting`. Its four
scripts are each under 25 lines; read them first. `integrations/bash/` is the real thing with a marked
block, a payload and a `verify.sh`.

## Testing one

`test.sh` runs against a throwaway `HOME` using `testlib.sh`, which runs your scripts exactly as the
runner does (`sh -c`, the environment above):

```sh
#!/usr/bin/env bash
. "$(dirname "$0")/../testlib.sh"; ttg_init mything
ttg_detect;  check "fresh machine is missing" "$state" missing
ttg_dry apply                                  # $out is the diff
ttg_apply;   check "apply exits 0" "$rc" 0
ttg_detect;  check "then current" "$state" current
TTG_TEST_VERSION=2 ttg_detect                   # pretend this launcher carries version 2
ttg_remove
ttg_done
```

Cover at least: missing, apply, current, apply twice is a no-op, a user edit is `modified`, an older
payload is `outdated`, a newer one is `newer`, remove restores the user's file byte for byte, and a
file you cannot parse is `broken` and untouched. Run every integration's test with
`bash test/integrations.sh` (also part of `make test`). Tests that need a tool (`tmux`, `jq`) skip
with a note where it is absent; use stubs on `PATH` where the integration only needs it to exist.

## Adding an integration

1. Make `integrations/<id>/` with the files above (the runner embeds the whole tree, nothing to register).
2. `bash test/integrations.sh` and `go test ./pkg/integrations/...` must pass.
3. A contributed integration runs on people's machines: keep scripts small, dry-run honest, and say
   what they change in `summary`.
