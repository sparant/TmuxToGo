# Troubleshooting

Symptom, cause, fix. For anything not here, run the launcher with `--verbose` and read its console, and see [the launcher](launcher.md).

## The stoplights stay grey

The stoplights need a one-time setup on the machine that runs tmux (the launcher can do it for you). See [Stoplights and work alerts](stoplights.md).

## tmuxtogo refuses to start on a network address

tmuxtogo serves plain HTTP only on this machine (`127.0.0.1`), because the login and every keystroke would cross the network unencrypted. Reach it through an SSH tunnel, through `tmuxtogo-launch`, or put HTTPS in front of it. See [Reaching tmuxtogo from other machines](running.md#reaching-tmuxtogo-from-other-machines).

## The link light is orange or red, or the terminal is silent

Orange means a request is waiting on tmux, or the connection is being opened again; red means the link is gone and nothing is retrying. Click the link light in the toolbar and choose **Reconnect now**. After a change of network or waking from sleep the launcher reconnects by itself; see [Changing networks](launcher.md#changing-networks). More in [Connection health](connection-and-tmux.md).

## Switching windows, saving and other controls are greyed out

tmuxtogo was started without `-w`, so it is watch-only. See [Watch-only mode](running.md#watch-only-mode).

## The terminal shows only part of a window

tmux sizes a window to the last device that typed, so a window a bigger computer is using is cropped on a phone. Tap the chip in the terminal's corner for **Fit to phone** or **Show all**, or drag with two fingers. See [Appearance and input](appearance-and-input.md).

## Which build is running

Press `Ctrl+Option+B` (`Ctrl+Alt+B`) to show the build chip, which names the commit the running binary was built from. The launcher also prints a note when the tmuxtogo it adopted is not the build it would have installed (see [Which build is running](launcher.md#which-build-is-running)).

![The hidden build-id chip (Ctrl+Alt+B) revealing the commit the running binary was built from](../screenshots/build-reliability.jpg)

## The launcher cannot connect

If `ssh <target>` does not work from a terminal, `tmuxtogo-launch <target>` will not either: fix ssh first (keys, host name, `~/.ssh/config`). The target needs only `ssh` and `tmux`; see [Install](install.md).

## Copying from a program does not reach my clipboard

See [A program's "press c to copy" reaches your clipboard](copy-capture-find.md#a-programs-press-c-to-copy-reaches-your-clipboard).
