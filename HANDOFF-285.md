# Item 285: the Services form's fields stay above the app's keyboard

Branch `fix/service-form-keyboard-285` (worktree `/workspace/webtmux-285`, from local-main dbdf490).
Not merged, pushed or landed. Page only: no app change needed.

The user (2026-12-04, wave 17 trial build): "When the keyboard comes up to edit the service fields,
the window doesn't scroll up so that the field being edited stays in view. It's behind the keyboard,
making it uneditable."

## Cause

The app draws the system keyboard over the web view without resizing it. The page learns the
keyboard's space only from the profile: `fieldKeyboard` (what a page field's keyboard will take,
the app's last measurement in this pose) and `insets.bottom` while it is up. The browser's own
"scroll the focused field into view" only sees the field's scroll box, where a low field is
"visible" while it sits under the keyboard. Only the sidebar's renames (item 152,
`rename-lift.js` / `sidebar.js _liftRename`) used the profile's numbers; the Services add/edit form
(`components/services-group.js`) and every other panel field had nothing.

## Fix

`resources/js/field-lift.js` (new, generic), installed by `installHostBridge` (`host-bridge.js`):

- On `focusin` of a text field (`host-input.js isTextField`: text inputs, textarea,
  contenteditable; not xterm's textarea) inside a scrolling box (nearest `overflow-y: auto|scroll`
  ancestor, across shadow roots), when the profile reports a keyboard space (max of
  `insets.bottom`, `fieldKeyboard`): the box is scrolled so the field's bottom is 8 px above the
  keyboard's top (`rename-lift.js keyboardTop`); a field above the box's visible top is scrolled
  down to it. If the box cannot scroll that far, `padding-bottom` is added to it.
- Again on every new profile (`webtmux-full-layout`, which the bridge raises after each apply):
  the keyboard coming up, a rotation.
- Moving to another field keeps the room and lifts the new one; focus leaving for a non-field
  removes the room.
- No host (no profile, the desktop): nothing at all. No timers.
- Opt-out `data-wt-lift="own"`: the sidebar's window/session/tree renames and the capture rename
  (they keep using `_liftRename`), and Exposé's filter (the host moves its panel above the
  keyboard: `panelOverlay`).
- The full-screen Windows list (`:host(.wt-full)`) declares `scroll-padding-top: 56px` for its
  sticky head, which field-lift reads as the box's visible top (so the browser's own
  scrollIntoView also stops hiding rows under the head there).

Forms it now covers besides Services (any text field in a scrolling panel, automatically, with
no per-form code): the sidebar's new-window command editor (`.cmd-edit`) and the clipboard size
field (`.csize-in`); a toolbar tray or menu field gets it only where its menu scrolls. Only the
Services form is driven by a page test; the others are covered by the generic unit tests.

## Tests

- `test/field-lift.test.mjs` (14): `hostKeyboardSpace`, `fieldLift` (above, under, room at the end,
  short box, above the box), `scrollBoxOf` across a shadow root, `liftable`, and the installed
  handler over a fake DOM (focus lifts, switching fields, a profile arriving later, no host, opt-out).
- `screenshots/harness/verify-service-form-keyboard.js`: fake native host, full-screen Windows list
  (`panelFull`) at 678×382 touch, fake launcher with four services, 14 extra windows. A: with
  `fieldKeyboard 200`, Add form open, Path placed just above the list's bottom (below 182) → focused Path is fully between
  the head and 182; keyboard up (`insets.bottom 200`) it stays; Name, Port, Path again each in view;
  blur removes the room (the padding branch itself is exercised by the unit tests: the form is not
  at the list's end here). B: host without a keyboard space → focus moves nothing. C: no host → focus
  moves nothing, no room. `BREAK=nolift` (hostKeyboardSpace → 0) fails part A's
  "Path focused" and "keyboard up: Path stays above it" (8/10, run v285-drv-break): the user's bug.
  Note: with the lift broken, the later field switches still pass, because in `panelFull` the list's
  box shrinks to the inset box once `insets.bottom` arrives and the browser's own focus scroll then
  works; the field that already had focus stays hidden, which is what the user saw.

Results (run v285-verify2, `verify-page.sh /workspace/webtmux-285 verify-services.js
verify-host-bridge.js verify-service-form-keyboard.js`, EXIT=0, at a44ebaf): node 2099/2099, go ok,
build ok, verify-services 52/52, verify-host-bridge 193/193, verify-service-form-keyboard 10/10,
verify-desktop-layout 255/255 (required), verify-ui-font 18/18 (required).

## App UI test to cover it on the phone simulator

Add `ServiceFormKeyboardUITests` in `/workspace/webtmux-ios/WebtmuxUITests`, modelled on
`RenameKeyboardUITests.swift` (same `host.bridge` probe: `fieldKb`, the profile bottom inset, and
the field's frame): closed iPhone (full-screen Windows list) in landscape and portrait, with the
test launcher serving a few services; open Windows, scroll to Services, tap "+ Add service", tap
Path, and assert the Path field's frame is above the keyboard's top (first from the keyboard's own
layout, then with `fieldKb` already measured); tap Name and Port, each above the keyboard. Needs
`scripts/ui-tests.sh` with `WEBTMUX_BUILD_REF` at a page with `field-lift.js`. Per the branch rule,
run only that class on the VM until merge.
