# Stoplights and work alerts

See which windows are working, waiting for you or idle, and get notified. The stoplights need a one-time setup on the machine that runs tmux.

## What the lights mean

![Stoplights replayed: windows report green, one drops to amber and its tab flashes, another drops to red with no tab so the attention arrow flashes — until the window is actually viewed](../screenshots/stoplights.gif)

- TmuxToGo renders a stoplight dot everywhere the window appears (recents tabs, sidebar rows, pinned tiles, Exposé tiles): green = working, green ring = working in the background but free to take input, amber = prompting you, red = waiting for work, unfilled = not reporting.
- Windows self-report status via the tmux option `@ttg_working`.
- **How long it's been that way.** Each dot carries a time — `42m` by a red dot means 42 minutes waiting — so you can see which idle agent has waited longest.
  - By default it's the time since the window last printed. A hook that also sets `@ttg_working_since` (Unix seconds of the last change) makes it the time in the current state.
  - With both available, click the badge to switch; hover to see which is shown.

![The recents strip with a duration beside each stoplight: htop amber for 3m, build green for 7m, editor green for 1h35m, server in background-green for 18m, tests red for 42m](../screenshots/stoplight-duration.jpg)

- When a window drops out of green while you're looking elsewhere, everything showing it flashes in the new color until you actually view it.
  - Alerts cover every window on the server, not just visible tabs.
- A bash prompt-hook installer ships in the repo so ordinary shells paint their own light automatically (see below), or you can hook into your agent framework (like Claude).

## Setting up the Busy/Working stoplights

The stoplight contract is one tmux option, set on the window by whatever runs inside it:

```sh
tmux set -w -t "$TMUX_PANE" @ttg_working 1     # green      — working
tmux set -w -t "$TMUX_PANE" @ttg_working 3     # green ring — waiting on background work it started
tmux set -w -t "$TMUX_PANE" @ttg_working 2     # amber      — prompting: blocked until you answer
tmux set -w -t "$TMUX_PANE" @ttg_working 0     # red        — waiting for work to do
tmux set -w -t "$TMUX_PANE" -u @ttg_working    # unset      — unfilled dot, "not reporting"
```

**Why two greens.** An agent that starts a build or test run and goes quiet hasn't finished — it will carry on by itself. Red would wrongly say "give this window work", and false reds are how real ones get missed. But it isn't plain green either: it's sitting at a prompt, so you can interrupt it for free. `3` keeps the green hue ("doesn't need me") with an open centre ("free to talk to"). A drop out of *either* green raises the attention flash.

**Always name the pane.** Without `-t`, `tmux set -w @ttg_working …` targets the window you're *looking at*, not the one the script runs in. It looks right while you watch, then breaks when it matters: switch away from a long command and its red lands on the window you switched to. `$TMUX_PANE`, exported into every pane, always resolves to that pane's own window.

That is the whole API: any script, agent hook, or build wrapper can write it, and every surface showing that window (recents tab, sidebar row, pinned tile, Exposé tile) updates within ~500 ms. A drop out of green flashes everywhere the window appears until you view it — viewing it once is enough, even for a window linked into several sessions.

### Or let the launcher do it

Instead of editing `~/.bashrc` and `~/.claude/settings.json` by hand, the integrations in [`integrations/`](../integrations/README.md) do both, on this machine or any machine the launcher reaches: they detect what is missing, out of date or edited by you, show the change as a diff, and apply or remove it. They are plain `sh` scripts, so you can [write your own](../integrations/README.md). Run them with `tmuxtogo-launch integrations status|apply|update|remove` (see the launcher's help for what your build supports) or from the iPhone app's Settings. The hooks they install are the ones described below.

### Bash shells

Source the bundled prompt hooks from `~/.bashrc`:

```sh
[ -f /path/to/tmuxtogo/install_stoplight_hooks_bash.sh ] && \
  source /path/to/tmuxtogo/install_stoplight_hooks_bash.sh
```

(That file sources `integrations/bash/files/hooks.sh`, the same code the launcher installs.)

The hooks only activate inside tmux and are idempotent. They paint green when a command starts (bash `DEBUG` trap), red when the prompt returns (`PROMPT_COMMAND`), and leave the window red when the shell exits so it is never stranded green. `exit`/`logout` never paint green, and tab-completion doesn't trigger them. Every write is addressed to `$TMUX_PANE`, so a command that finishes while you are looking at another window reddens (and flashes) the window it actually ran in.

`ttg_stoplight_status` prints what the hooks installed in the current shell — the pane they address and the delegate list they resolved.

#### Launchers that own the light: `TTG_STOPLIGHT_DELEGATES`

An agent or TUI that reports its own state runs as one long foreground command, which would otherwise hold the window green for the whole session and hide the agent's own writes. Name such launchers and the shell steps aside:

```sh
export TTG_STOPLIGHT_DELEGATES='claude:pi:*mylauncher.sh*'
```

Colon-separated glob patterns, **empty by default** (which launchers exist depends on your machine). Each pattern is matched against every command two ways:

- against the **whole command string**, so `*mylauncher.sh*` still matches when env-var prefixes or a `docker exec …` bury the real target in the middle;
- against the **basename of the first word**, so a bare `claude` matches `claude --resume` and `/opt/bin/claude`, but not `echo claude`.

Patterns cannot contain `:`. The variable is read live, so exporting a new value takes effect on the next command.

To configure your own machines without imposing the list on everyone, put the `export` in `scripts/stoplight-delegates.env.sh` beside the installer; it's sourced only when `TTG_STOPLIGHT_DELEGATES` is unset, so the environment wins. A window stuck green for a whole agent session means delegation isn't matching — `ttg_stoplight_status` shows the list and where it came from.

### Claude Code Integration

Add this `hooks` block to `~/.claude/settings.json`. Hooks run in the window's own pane and inherit `$TMUX_PANE`; keep the `-t "$TMUX_PANE"`, or the write follows whichever window you're looking at:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.prompt // \"\"' | grep -q '^/' || tmux set -w -t \"$TMUX_PANE\" @ttg_working 1"
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @ttg_working 1"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @ttg_working 1"
          }
        ]
      }
    ],
    "Notification": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.message // \"\"' | grep -qi 'waiting for your input' || tmux set -w -t \"$TMUX_PANE\" @ttg_working 2"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @ttg_working 0"
          }
        ]
      }
    ],
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @ttg_working 0"
          }
        ]
      }
    ],
    "SessionEnd": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @ttg_working 0"
          }
        ]
      }
    ]
  }
}
```

Two entries are guarded:

- **UserPromptSubmit skips `/`-prefixed prompts.** Local slash commands (`/model`, `/cost`, …) run no model turn, so no `Stop` follows and green would stick while the agent sits idle. Slash-invoked _skills_ do run turns and re-green via `PreToolUse`. (This hook's stdout is injected into the model's context, so it must print nothing — none of the commands above do.)
- **Notification ignores the idle reminder.** Claude Code fires `Notification` for real decisions (permission prompts, questions — amber) and for a ~60s "waiting for your input" reminder after a turn ends, which would otherwise turn every idle window amber. Any other message goes amber on purpose: a missed block is worse than a spurious one.

`SessionStart`/`SessionEnd`/`Stop` paint red ("waiting for work"), so a crash or exit never strands a window green. Also `export TTG_STOPLIGHT_DELEGATES=claude` ([see above](#launchers-that-own-the-light-ttg_stoplight_delegates)), or the shell holds the window green for the whole `claude` run. If the agent runs in a container that can't reach `tmux`, keep the hooks but replace `tmux set` with a script that relays the value (and a window id, e.g. a `TTG_WINDOW` env var set at launch) to a host-side listener that runs `tmux set`.

### Hooking up Tools that own their window's light

For agents and long-running TUIs that report their own status, two escape hatches keep the shell hooks from fighting them:

- `TTG_STOPLIGHT_SUPPRESS=1` in the environment disables the shell hooks entirely.
- `TTG_STOPLIGHT_DELEGATES` lists launcher commands whose whole lifetime owns the light; the shell skips painting green for them so the tool's own writes shine through. Empty by default — [add your launcher's pattern](#launchers-that-own-the-light-ttg_stoplight_delegates).

An agent lifecycle integration is then just three writes: `1` when work starts, `2` from a "needs your input" hook, `0` when it goes idle or exits.

## Knowing which window needs you

Windows report their state through one tmux option, `@ttg_working`, and TmuxToGo
shows it as a stoplight dot on every tab, sidebar row, pinned tile and Exposé
tile — see [Setting up the Busy/Working Stoplights](#setting-up-the-busyworking-stoplights).

The dot shows the state; the **flash** shows it _changed_. When a window drops
out of green while you're looking elsewhere, everything showing it flashes in
the new colour until you look at it. There's no expiry — a signal that gives up
after thirty seconds is the one you miss when you step away.

When a window needs you and has no tab, pinned tile or view, the recents strip
ends in a flashing **attention arrow** (→) with a count. Clicking it opens the
window list on the most recent one, previewed in the focused view; Enter or click
switches, Escape puts everything back. So "nothing is blinking" means "nothing
needs you".
