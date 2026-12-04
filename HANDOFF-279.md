# Handoff: item 279, recognise the running program from a webtmux in a container

Branch `fix/app-detect-container-279` (from `integ/wave16-page` bcf940e), worktree `/workspace/webtmux-279`.
Server/page only: no app change was needed (the app reads `activeApp.key` as before and ignores the new
`source` field).

## Cause (confirmed from the code and the docker setup)

The item-195 detection read the argv of the pane tty's foreground process group from `/proc`, or
ran `ps -t`. In `scripts/webtmux-docker` webtmux runs in its own PID namespace with the host tmux socket
bind-mounted, so:

- `/proc/<pane pid>` either does not exist there, or is some other process of the container;
- `ps -t pts/N` lists the container's own `pts/N`, where webtmux's `tmux attach` clients live, not the
  host pane;
- so recognition fell back to the pane's command name, `docker` for a `docker exec -it … claude`. Even
  on the host, the foreground process of such a pane is the docker CLI. The program inside can only be
  told from the outside by its title.

## What recognition does now (`pkg/tmux/apptitle.go`, `detectApp`)

1. The argv from `/proc` or `ps`, used only when its program is the one tmux names in
   `#{pane_current_command}` (`argvIsPanes`). Where the table is the host's, nothing changes. A foreign
   table is refused.
2. Otherwise `#{pane_current_command}` (tmux computes it on the host), when it is not a wrapper
   (docker, podman, kubectl, ssh, mosh, sudo, env, nice, timeout, npx, uvx, node, python and similar).
   `vim`, `htop` and `claude` are named directly.
3. Otherwise a pane-title rule (OSC 0/2, which passes through docker and ssh):
   - Claude Code: `✳ …`, `◐ …`, `◑ …`, the older `⠂ …`/`⠐ …`, or anything containing `Claude Code`.
     This is from the current binary: a mark, a space, then "Claude Code" or the topic. `◐`/`◑` turn
     while busy when not under tmux, which is the case inside `docker exec`.
   - Vim: `… - VIM`.
   - Neovim: `… - Nvim` / `… - NVIM`.
   - Gemini CLI: `Gemini - …`.
4. Otherwise the wrapper's own name (`docker`).

If a person's rule matches the name itself, that rule still wins over the title. tmux matches the same
title globs in the `wt-panes` subscription (`#{m:…}` inside `#{?…}`). A title change therefore
refreshes the layout only when the recognised key changes, never on each spinner frame. No new tmux
commands are sent: there is no run-shell (item 242), and only the existing subscription and
`list-panes` are used.

Where the source shows (as a word only, never the argv or the title):

- `layout.activePaneApp.source`, the bridge state's `activeApp.source` (`proc` | `ps` | `name` |
  `pane_title`), and the trace's `source`. When the title decided, the result has `via: "title"`.
- the server log: `app: claude via pane_title (pane %3)`, printed once per change.

## Check on the host

```
bash ~/Projects/scripts/webtmux-docker/rebuild-host-webtmux.sh --ref fix/app-detect-container-279
```

Then:

1. In a tmux pane, start Claude the way you usually do (`docker exec -it <box> claude`). Focus that pane
   in webtmux.
2. `docker logs <webtmux container> 2>&1 | grep 'app:'` should show `app: claude via pane_title (pane %N)`.
   Before this fix it was `docker`, and nothing was logged. If you see `app: docker via name`, Claude's
   title is not reaching tmux. Check with `tmux display -p '#{pane_title}'` in that pane: it should start
   with `✳` or contain "Claude Code". Claude does not set a title when `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`
   is set in the container.
3. In a desktop browser's console on the page: `splitManager.focusedUnit.layout.activePaneApp` →
   `{key: "claude", label: "claude", gen: …, source: "pane_title"}`.
4. On the phone, the Sequences row and the editor star Claude's application while that pane is focused.
   The editor's command line shows `docker`, the only command line webtmux can read from its container,
   without the "Only the program's name…" note.
5. Quit Claude: the key goes back to `docker` (still inside the container shell) or `shell`. Open vim or
   htop in a plain host pane: `vim`/`htop via name`.

## Tests

- Go unit tests (`pkg/tmux/apptitle_test.go`):
  - glob and title rules, wrapper names, `argvIsPanes`;
  - no `/proc` + `docker` + `✳ Claude Code` gives claude via pane_title, with the gen steady across
    spinner frames;
  - vim/htop/claude named directly; a stale title in a shell stays a shell; unknown stays docker;
  - a rule on the name wins; a foreign `/proc` or `ps` is refused, and the host `/proc` is unchanged;
  - the layout and log carry no title.
- Real-tmux e2e (`apptitle_live_test.go`):
  - `/proc` is disabled. bash renamed `docker` prints `\033]2;✳ Claude Code\007`, and the layout gets
    claude via pane_title through the subscription (Safety is 1 h).
  - The busy-mark title keeps it claude. Ctrl-C gives shell. A program named htop gives htop by name.
  - No pane enters a mode.
  - Proven to fail with the title format taken out of the subscription.
- Page: `activeApp.source` passes through only from the fixed list (`test/host-bridge.test.mjs`).
  `verify-host-bridge.js` checks `activeApp.source` is proc/ps and that only key/label/gen/source cross.

## Limits and follow-ups

- A program in another container that sets no title (htop, codex as far as I can tell) stays `docker`
  from a containerised webtmux. A per-person title rule (applications matching the title) would be a
  compatible extension. It is not built.
- On macOS, `argvIsPanes` compares `ps` argv[0] with tmux's p_comm (it allows truncation at 15 bytes). A
  program whose argv[0] is unlike its executable name would fall back to the name.
- `TestLiveSkipNeverServesAStaleScreen` (capture_live_test.go) is flaky in the verify image. It passes
  and fails on reruns and is not touched by this branch.
