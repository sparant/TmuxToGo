# Extended WebSocket protocol

The protocol between the browser and the Go backend.

## Extended WebSocket Protocol

TmuxToGo extends the gotty protocol with tmux-specific message types:

**Client -> Server:**

- `5` / `6` TmuxSelectPane / TmuxSelectWindow — switch pane or window by id
- `7` TmuxSplitPane — split the current pane (h/v)
- `9` TmuxCopyMode — enter/exit copy mode; `B` / `C` scroll up / down in it
- `D` / `I` TmuxNewWindow / TmuxNewSession
- `E` TmuxSwitchSession; `H` TmuxMoveWindow (reorder)
- `F` / `J` TmuxRenameWindow / TmuxRenameSession
- `K` / `L` TmuxKillWindow / TmuxKillSession
- `M` / `N` TmuxLinkWindow / TmuxUnlinkWindow
- `G` TmuxCaptureRequest — a window's screen, for previews and Exposé
- `O` TmuxSavePaneFile; `R` TmuxSaveInfoRequest — save a buffer, and where a save would land
- `P` TmuxSetState — the view profile's UI state (`casBase`: the rev it was built on, see *Saving at the same time*); `Q` TmuxRefresh
- `S` TmuxScrollbackRequest — a window's entire pane buffer, for a download
- `T` / `U` TmuxHistoryInfoRequest / TmuxHistoryAction — scrollback size; set the default, resize, clear
- `V` / `W` TmuxSettingsRequest / TmuxSettingsAction — the tmux settings the link menu shows
- `X` TmuxSetSessionCmds — a session's new-window menu (`@ttg_newcmds`)
- `Y` / `Z` TmuxFindRequest / TmuxFindReveal — read a buffer to search it; scroll to and highlight a match
- `a` TmuxReaderRequest — read a buffer for a scrollback reader (or a mark)
- `o` TmuxEditApplications — single changes of this server's applications (*Saving applications*)

**Server -> Client:**

- `N` TmuxStateResult — a state write accepted (new rev) or refused (the stored blob)
- `7` TmuxLayoutUpdate — the full layout JSON; `J` TmuxActivityUpdate — only the activity clocks that moved
- `9` TmuxModeUpdate — copy mode state
- `A` TmuxCaptureData — a window's screen; `B` TmuxError
- `C` / `D` TmuxSaveResult / TmuxSaveInfo
- `E` TmuxScrollbackData — a window's entire pane buffer, base64
- `F` TmuxHistoryInfo — scrollback sizes/usage + the outcome of an action
- `G` TmuxSettings — the tmux settings
- `H` TmuxFindData / `I` TmuxReaderData — a buffer read for find / for a reader
