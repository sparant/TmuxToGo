# HANDOFF 242: argv through tmux (source "tmux")

Branch feat/argv-via-tmux-242 (from local-main 8b0b0b9). Not landed.

- pkg/tmux/foreground.go: `fgProbe.tmux` runner, `tmuxArgv`, `tmuxArgvScript`, `decimalPID`, `parseTmuxArgv`.
  Order in both `AppProbe.Argv` and `Recognise`: /proc, `ps -t`, tmux, then the pane's command name.
- pkg/tmux/app.go `probeNow` wires `c.runTmux` (the controller's `tmux -S <socket>` runner).
- Command: `run-shell <script>`; the script reads the pane's tpgid with `ps -o tpgid= -p <pid>`, then prints "P" +
  /proc/<tpgid>/cmdline with NULs as newlines (exact), or "S" + `ps -o args= -p <tpgid>` when /proc is absent.
  Only a validated decimal pid is interpolated. Output cut by `head -c 4096`; 3 s timeout (call abandoned).
- Cache: unchanged. Recognise caches per pane/pid/command and rechecks every 5 s for a non-shell foreground, as the ps route does. No new periodic load.
- Limits: an argument containing a newline splits in the "P" form; a leader that has exited gives "name".
- Tests: pkg/tmux/foreground_tmux_test.go (fake runner per source, fallbacks, timeout, cached Recognise,
  injection, script run under sh, controller wiring). `go test ./pkg/tmux` green in golang:1.23.12 --network none.
  Full `go test ./...` needs module downloads (network none): not run. No JS changes. No apptrace e2e driver exists; none run.
- A real host check (webtmux in docker on the host socket) is still owed.
