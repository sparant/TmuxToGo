# Connection health and tmux settings

Scrollback, connection health and the tmux settings webtmux manages.

## Scrollback settings

<img src="../screenshots/scrollback-menu.jpg" alt="The ⛁ button (ringed) and its menu: how many lines this window's buffer holds and has used, Resize this window, a New windows default with &quot;Also save it for future tmux servers&quot;, and Clear this window's scrollback" width="23%">

- **Tools > Scrollback** (also Settings > Terminal > Scrollback) opens a form that shows how many lines the focused window's panes can hold and are holding, with a gauge that turns amber once tmux starts dropping the oldest lines.
- **New windows** sets `history-limit` for windows created from now on (`set-option -g`), leaving existing ones alone. That lasts only as long as the tmux server, so **Also save it for future tmux servers** writes it into the config tmux actually loaded (`~/.config/tmux/tmux.conf` or `~/.tmux.conf`) and names the file. The write happens on the tmux machine, so it works when webtmux runs in a container.
- **Resize this window** changes an existing window's buffer, which tmux has no command for. webtmux rebuilds the panes in place — same window, name, index and layout — **keeping the scrollback**, colours included. A running program can't be carried over: if tmux launched the window with a command (`#{pane_start_command}`), the new pane offers to restart it (ticked by default, naming the command); a program you typed at a prompt is killed, and the confirmation says so. To keep one, move it to a new pane with `reptyr` first.
- **Clear** empties every pane's history in the window, leaving the screen and running programs alone.
- Sizes are readable on a read-only server (no `-w`); changing them needs `-w`.

## Connection health & tmux settings

<table>
<tr>
<td valign="top"><img src="../screenshots/connection-spinner.gif" alt="The spinner replayed: blue and ticking while webtmux drives tmux, amber once tmux has been asked something and not answered, red and pulsing when the link is lost, and back to blue by itself when tmux answers again" width="300"></td>
<td valign="top">
<img src="img/duo-link-closed.jpg" alt="The link light at the bottom left of the closed Duo outer screen, green while connected" width="180">
</td>
</tr>
</table>

- The toolbar spinner (far left) is a **link light** in three colours: **green** while connected (it ticks each time webtmux drives tmux), **orange** while a request is waiting on tmux (steady) or a connection is being opened again (pulsing), and **red** when the link is gone and nothing is retrying it. A wedged socket shows within about two seconds. With *reduce motion* set the orange does not pulse. The light themes draw the same three hues darker, so they read on a light bar.
- When the link is not green, the menu has **Reconnect now**: every terminal's connection is opened again at once instead of on the next retry (also the way out of a wedged, silent socket short of a reload).

<table>
<tr>
<td valign="top"><img src="../screenshots/link-menu.jpg" alt="Clicking the spinner (ringed) opens the link menu: the connection's state in longhand, then the tmux settings — tmux status line, copy from a program to this browser, and run a command when a window is renamed — each saying who else it affects" width="170"></td>
<td valign="top">
<img src="img/duo-linkmenu-closed.jpg" alt="The link menu on the closed Duo: Settings, the connection state, Reload, Check Connection, Launcher Log and Disconnect" width="180">
</td>
</tr>
</table>

- **Click it** for the details in longhand, plus the settings that belong to **tmux** itself. These are the only toolbar controls that change the tmux server for every attached client, so each row says who else it affects.
- **tmux status line.** webtmux hides tmux's green status bar when it attaches (`set -g status off`): the toolbar and sidebar show the same things clickably, and in a split the bar costs a row per view. Turn it back on from the menu; that sticks for the life of the tmux server, and a multi-row status line (`status 2`..`5`) returns at its height. tmux has no per-client status option, so this affects every client on the server, plain terminals included. Changing it needs `-w`.
- **Run a command when a window is renamed** (`set-hook -g after-rename-window`, normally only discoverable via `show-hooks`). The row shows whether anything is hooked, the command verbatim, and a switch. It fires for renames from webtmux, `⌃b ,` or a script alike.
  - webtmux never writes the command — it can't see or validate scripts on the tmux machine. The switch is save-and-restore: off stashes the hook in `@wt_rename_hook_saved`, on restores it, and with no hook the row says so.
  - Below it, under the heading *when renamed, these windows also run a command*, are **the windows that opted in** (carrying `@wt_rename_handler`, which a well-built handler checks), each with its own save-and-restore switch (✓ = renaming it runs the command beside it); amber means its last push didn't land. These have nothing to do with the connection: there is one link to tmux for the whole of webtmux.
  - The local stack uses it to rename the **Claude Code session** along with its window, so a tab called `claude-cli-4` isn't a session called `4` in remote.
