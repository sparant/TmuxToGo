# TmuxToGo rename: the name mapping

Reference for `plan-tmuxtogo-rename.md` and its subplans. The rename tool
(`/workspace/scripts/rename-tmuxtogo.sh`, subplan 01) implements rules 1–6; rule 7 is a reviewed
pass by an agent; rule 8 is the allowlist the name lint (`name-lint`) accepts.

## Names

| Use | New |
|---|---|
| Product, display name, App Store name | **TmuxToGo** |
| Binary, Go module, paths, domain, bundle id | `tmuxtogo` (`com.sparant.tmuxtogo`) |
| Launcher | `tmuxtogo-launch` |
| iOS Go module | `tmuxtogoios` |
| Environment variables | `TMUXTOGO_*` |
| Short prefix (was `wt`, from webtmux) | `ttg` |
| Repos and folders | `tmuxtogo`, `tmuxtogo-ios` |
| GitHub | `sparant/tmuxtogo` (renamed from `sparant/webtmux`, keeps the fork link) |

## Rules, applied in this order, case-sensitive

| # | Matches | Becomes | Examples |
|---|---|---|---|
| 1 | `WebTmux`, `Webtmux` | `TmuxToGo` | `WebtmuxApp`→`TmuxToGoApp`, `ownWebtmux`→`ownTmuxToGo`, `X-Webtmux`→`X-TmuxToGo`, folders `Webtmux/`, `WebtmuxTests/` |
| 2 | `WEBTMUX` | `TMUXTOGO` | `WEBTMUX_PIN`, `WEBTMUX_SAVE_DIR`, `WEBTMUX_BUILD_REF` |
| 3 | `webtmux` directly followed by `[A-Z]` | `tmuxToGo` | `webtmuxHost`→`tmuxToGoHost`, `__webtmuxHostInit`→`__tmuxToGoHostInit`, `messageHandlers.webtmuxHost` |
| 4 | any other `webtmux` | `tmuxtogo` | binary, `module webtmux`, `webtmux-launch`, `webtmux_launch_token`, `application/x-webtmux`, `/__webtmux`, `~/.config/webtmux`, `com.sparant.webtmux.tip.small`, `plan-webtmux-*.md` |
| 5 | Short prefix, **only the tokens on the reviewed list** (subplan 01 task 1.1 generates it) | `ttg` form | `@wt_state`→`@ttg_state`, `wt-c-ffffff`→`ttg-c-ffffff`, `wt-host`→`ttg-host`, `WT_TMP`→`TTG_TMP`, `wtios-rig`→`ttgios-rig` |
| 6 | Path components (files and folders) | rules 1–5, via `git mv` | `webtmux-launch/`→`tmuxtogo-launch/`, `go/third_party/webtmux/`→`go/third_party/tmuxtogo/` |
| 7 | The product named in prose: Markdown body text, user-visible strings, App Store text | `TmuxToGo`; a command or path in code formatting stays `tmuxtogo` | "webtmux keeps your sessions" → "TmuxToGo keeps your sessions" |
| 8 | Allowlist: the only places "webtmux" may stay | unchanged | see below |

Rule 5 is a list, not a regex, because `wt` is two letters: a blind `\bwt[-_]` would also hit
unrelated text. The list is generated, reviewed once, and committed beside the tool.

## Allowlist (rule 8)

The name lint fails on any case-insensitive `webtmux` or `web-tmux` outside these:

1. The README line stating the fork: `TmuxToGo began as a fork of [webtmux](https://github.com/chrismccord/webtmux), itself a fork of [gotty](https://github.com/yudai/gotty).`
   (Today the repo has **no** link to chrismccord/webtmux at all; subplan 02 adds this line.)
2. `plan-artifacts/tmuxtogo-rename/` and the `plan-tmuxtogo-rename*.md` files, until the master is retired.
3. The rename tool, its fixtures and the name lint's own fixtures.

Not tracked, so not linted, and left alone: the `upstream` git remote; git history (commit messages
and old trees are not rewritten).

`gotty` text and LICENSE are untouched: LICENSE names only Iwasaki Yudai (gotty), and that notice
must stay under MIT.

## Out-of-repo state that carries the old name: not migrated

This is the first release, so there are no existing clients to keep working (user, 2026-12-09). No
code reads these old names, and nothing copies them to the new ones. Subplan 06 deletes the user's
own leftovers so nothing named webtmux remains; settings, sequences and phone hosts start fresh.

- Host and container folders: `~/.config/webtmux/` (settings.json, sequences.json),
  `~/.cache/webtmux/`, `~/.cache/webtmux-launch`, `~/.config/webtmux-launch/launcher.json`,
  `~/.local/state/webtmux/` (client-logs, integrations.json), `~/.local/share/webtmux/integrations/`,
  `~/.local/bin/webtmux`, `/tmp/webtmux*`.
- tmux user options set on live servers: `@wt_state*`, `@wt_working`, `@wt_services`.
- Hooks installed into dotfiles: `~/.bashrc` (bash stoplight hooks), `~/.claude/settings.json`
  (claude integration path).
- Browser cookie `webtmux_launch_token`: ignored; one re-login.
- iPhone: a new bundle id is a new app. Keychain items (saved hosts, SSH keys, passwords) of the
  old app are not visible to the new one, so hosts and keys are entered again once.
