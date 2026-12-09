# Keyboard shortcuts

Every global chord. Hold Ctrl+Option (Ctrl+Alt) for a second with no other key to see the help overlay, which points at each part of the screen.

## Chords and discoverability

<table>
<tr>
<td valign="top"><img src="../screenshots/keyboard-shortcuts.jpg" alt="The shortcuts overlay (Ctrl+Alt+K): every global chord with modifier labels matching your OS" height="260"></td>
<td valign="top">
<img src="img/duo-keyboard-propped.jpg" alt="The app keyboard in the bottom half of a propped Duo, with the key row of ctrl, alt, tab and tmux keys above it" height="260"> <img src="img/duo-keyboard-book.jpg" alt="The app keyboard across the bottom of a Duo in book posture, with the key row above it" height="260">
</td>
</tr>
</table>

- A shortcuts overlay (Ctrl+Alt+K) lists every hotkey with modifier labels matching your OS (⌃⌥ on Mac).
- **Hold Ctrl+Alt (⌃⌥) for a moment with no other key** and a help overlay dims the terminal and points at every part of the screen with a note and its keys. Each area starts as one outline; move the pointer toward it and it opens into a note per control (a recents tab's stoplight, age, ×, drag…). It follows whatever is on screen — Exposé, the sidebar, the preview bar, split views — keys and clicks keep working while it is up, and letting go hides it. Ctrl+Alt+? brings it up without holding (tap Ctrl+Alt to dismiss), and each new tab's first connection shows it that way unasked (in a native host such as the iPhone app, only the first connection to each server; not on a phone-width screen, under 660px, where the sidebar also starts closed; a touch-only device gets a tap-anywhere-to-dismiss card).
- Global Ctrl+Alt chords use the same key tmux uses after its `Ctrl+b` prefix, wherever tmux has one:

  | Keys (after Ctrl+Alt) | Does | tmux |
  |---|---|---|
  | `0`–`9` | go to window N of this session | `0`–`9` |
  | `C` | new window (also ⌘⌥C on Mac) | `c` |
  | `,` | rename the window | `,` |
  | `&` | kill the window (asks first) | `&` |
  | `W` | sidebar: windows & sessions | `w` |
  | `F` | Exposé: find a window | `f` |
  | `P` / `N` | previous / next recents tab | `p` / `n` |
  | `⇧P` / `⇧N` | previous / next window in index order | `p` / `n` |
  | `L` | last window; tap again while holding for the alt-tab switcher bar (⏎ switch, Esc back) | `l` |
  | `V` | the split chooser: how to split the view | — |
  | `%` (or `⏎`) / `"` | split the focused view left \| right / top / bottom | `%` / `"` |
  | `O` / `;` | next view / the view you were in before | `o` / `;` |
  | `X` | close the focused view | `x` |
  | `[` | copy mode | `[` |
  | `]` | paste the focused copy buffer | `]` |
  | `⇧=` | the sidebar's clipboard (copy buffers) | `=` |
  | `S` | find in the scrollback | — |
  | `R` | Capture and View of the focused view | — |
  | `M` / `G` | mark a line / the sidebar's marks | — |
  | `=` / `−` | bigger / smaller text | — |
  | `?` (Shift optional) | the help overlay, up without holding | `?` |
  | `K` | this shortcuts list | — |
  | `I` / `⇧I` / `H` | pinned: pin to the bar / float in a corner / hide | — |
  | `D` | drop the window from recents; in a capture, close it | — |
  | `B` | show / hide the build-id chip | — |
- Consistent custom tooltips everywhere; confirmations appear as a small popup next to the control you clicked, and only an explicit "Yes" acts.
