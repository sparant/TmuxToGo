# Saving and transferring files

Save a pane buffer to a file, and upload and download files between your machine and the tmux machine.

## Save pane buffer to a file

<table>
<tr>
<td valign="top"><img src="../screenshots/save-file.gif" alt="Save replayed: the ⤓ dropdown explains where a save lands up front, and Save confirms the exact path the file was written to" width="440"></td>
<td valign="top">
<img src="img/duo-transfer-flat-portrait.jpg" alt="The Save Buffer sheet on a Duo opened flat in portrait: save the entire scrollback or only the visible screen, download or copy it, or save to a path on the tmux machine" width="180">
</td>
</tr>
</table>

- ⤓ (one of the toolbar's ⋯ tools) saves the focused pane's buffer — the **entire scrollback** (the default) or just the visible screen: download to the browser, or write a file on the machine webtmux runs on — container-aware, with the save location explained up front and configurable via `WEBTMUX_SAVE_DIR` / `WEBTMUX_PATH_MAP` / `WEBTMUX_HOME` / `WEBTMUX_IN_CONTAINER` (details in the save section below).

### Saving a pane buffer to a file (and running in a container)

The toolbar's ⤓ button (behind ⋯) downloads the focused pane's buffer to your browser, or
writes it to a file **on the machine webtmux runs on** — which may not share a
filesystem with tmux.

| Scope                                  | What you get                                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Entire scrollback buffer** (default) | Everything tmux still holds for the pane (`capture-pane -S -`), bounded by its `history-limit`                  |
| **Visible screen only**                | Just the rows on screen — the same snapshot Exposé thumbnails use                                              |

The scope resets to the whole buffer each time the menu opens, so you never get
24 rows when you wanted the log. Downloads report how many lines and bytes came
out. Saving works on a read-only server (no `-w`).

**In a container.** If webtmux runs in a container that mounts only the tmux
socket, tmux reports pane directories as _host_ paths the container can't see.
webtmux detects this: the dropdown says up front where a save would land (naming
both directories), and a failed save says which machine lacks the directory.

With no shared directory known, webtmux won't save into the container's own
filesystem (the file would die with the container). The dropdown **asks** for a
directory as webtmux sees it (e.g. `/data`), checks it's writable, and remembers
it in the shared tmux UI state for every client. If it later disappears, it asks
again. Downloading to the browser needs no directory.

Saves and file transfers only ever land inside a directory that is on offer: the
pane's own directory, one you named in the dropdown, `WEBTMUX_SAVE_DIR`, the `~` in
force, and (outside a container) webtmux's own home and working directory. The
filesystem root `/` counts only when you name it — set `WEBTMUX_SAVE_DIR=/` or pick
`/` in the dropdown. A pane sitting at `/`, or webtmux started from `/` (a systemd
service's default), does not put the whole machine on offer; a plain file name then
saves in webtmux's home instead.

To answer up front, mount a directory into the container and name it in
`WEBTMUX_SAVE_DIR` (rather than mounting a whole home directory, which is far more
than saving a text file needs):

| Variable               | Effect                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WEBTMUX_PATH_MAP`     | `host=server[,host2=server2]` prefix rewrites, applied to the pane's directory and to absolute paths you type — e.g. `/home/you/Projects=/data`                                                                                                                                                                     |
| `WEBTMUX_SAVE_DIR`     | Declares a **shared** directory and enables server-side saving in a container; relative saves land here when the pane's own directory isn't visible. Created if missing. Outside a container this defaults to `$HOME`, then the process's working directory. A directory the user names in the dropdown takes precedence |
| `WEBTMUX_HOME`         | What `~` expands to. Unset inside a container, `~` is refused rather than expanded to the image's own home                                                                                                                                                                                                               |
| `WEBTMUX_IN_CONTAINER` | `1`/`0` to force container detection on or off when the automatic probes (`/.dockerenv`, `/run/.containerenv`, pid 1's cgroup) get it wrong. It decides whether an unset save directory is refused (container) or falls back to `$HOME` (no container) |

#### Setting up saving: the four cases

1. **No container.** webtmux and tmux share a filesystem, so there is nothing to set.
   A plain file name saves in the pane's own directory.
2. **A container with a shared folder.** Mount one directory into the container, name it
   in `WEBTMUX_SAVE_DIR`, and map the host path tmux reports onto it with
   `WEBTMUX_PATH_MAP`, so a plain file name still lands in the pane's directory. For
   example, to share `/home/you/projects` as `/data`:

   ```yaml
   services:
     webtmux:
       volumes:
         - /home/you/projects:/data
       environment:
         - WEBTMUX_SAVE_DIR=/data
         - WEBTMUX_PATH_MAP=/home/you/projects=/data
   ```

   A pane in `/home/you/projects/app` then saves into `/data/app`. A pane outside the
   mapped folder saves into `WEBTMUX_SAVE_DIR`. `WEBTMUX_SAVE_DIR` is required even
   with the mount: webtmux cannot tell a bind mount from the container's own
   filesystem, so the variable is how you say the directory is shared. Leave
   `WEBTMUX_HOME` unset unless the home directory is also mounted; `~` is then refused
   rather than expanded to the container's own home.
3. **A container with nothing shared.** Saving to a file is refused with a message,
   because a file written inside the container could vanish with it. The save dropdown
   asks for a directory you have mounted (see above); until you name one, **downloading
   to the browser still works**, since it needs no directory on the server.
4. **Checking what the server decided.** Open the save dropdown (⤓, behind ⋯): the line
   above the file name is built from the server's answer. "Relative paths save in
   `/data/app` (webtmux reaches `/home/you/projects/app` there)" means the mapping is
   working. A warning line means the pane's directory is not visible to webtmux, or
   that nothing is shared (case 3). There is no HTTP endpoint for it: the answer is a
   `SaveEnv` sent over webtmux's websocket (fields `paneDir`, `baseDir`,
   `paneVisible`, `mapped`, `container`, `home`, `writable`, `blocked`, `chosen`,
   `chosenError`; see `webtty/savepath.go`). The server logs a line only for a
   successful save (`saved pane %<id> buffer -> <path> (<n> bytes)`), not for what it
   decided beforehand.

## Upload and download files

The file you want is usually on the tmux machine — a build artifact, a log, a tarball. The same ⤓ menu moves files and folders both ways between it and your browser's machine, with no second terminal or `scp`.

<img src="../screenshots/file-transfer.jpg" alt="The ⤓ button (ringed) and its menu: save the pane's buffer, then Transfer files — Upload from this browser to the machine tmux runs on (choose files or a whole folder), and Download a file or folder from that machine to this browser" width="39%">

- **↑ Upload:** pick files, or a whole folder, and the folder on the tmux machine to put them in. A folder arrives as a folder.
- **↓ Download:** type a file or folder path on the tmux machine. A folder downloads as a `.zip`.
- Every label names both machines in the direction the bytes go ("from this browser to the machine tmux runs on"), so you can't confuse an upload with a download and overwrite the good copy.
- It works over the connection you already have open, so a session reached through ssh tunnels and jump hosts needs no extra setup. Paths go through the same rules and allowed directories as saving a buffer, and transfers need the server started with `-w`.
