# plan-2026-11-21-clipboard-ring — the clipboard list becomes a fixed-size ring (10 by default, set in Settings) with clear one, clear all and a movable "next copy goes here" slot, plus a separate Pinned list outside the ring

**Status:** IN PROGRESS — phases 0–3 and 4.1 done; 4.2 full verify-page not yet EXIT=0 (3 drivers to re-run under the lock); 9 of 13 tasks — 2026-11-22 (page branch feat/clipboard-ring; not landed)
**Kind:** plan
**ETA:** T+15h 45m (work 13h 30m, wait 2h 15m; range T+13h–T+1d 2h); launch: not launched — first wave of user-facing work once suites are green (user, 2026-11-21)
**Worklist:** item 99

## Problem
Today the Clipboard list (`resources/js/copy-buffers.js`, `copy-buffer-store.js`, `components/sidebar-copy.js`)
is a newest-first list of tmux paste buffers. A copy appends while you are gathering and reuses the slot once
pasted, and tmux's `buffer-limit` (50) trims the oldest. You can't keep an entry safe, set how many are kept,
or say where the next copy lands. The user asked for a circular buffer with these controls (2026-11-21).

## Solution
A ring of **N slots** (default 10; the size is a Settings choice):
- **Every copy** goes into the **write slot**. The write slot then moves to the next slot, wrapping round, so
  the oldest entry is overwritten first.
- **Pinned is a separate list, outside the ring (user, 2026-11-21).** Pinning a ring entry **moves** it to the
  open-ended Pinned list and empties its ring slot (user, 2026-11-21). The Pinned list has no slots, no size
  limit, and is never overwritten by copies. It is managed on its own: remove one, clear Pinned, and reorder by drag. Tapping a
  pinned entry puts it on the system clipboard, like a ring entry.
- **Clear one** empties that ring slot. **Clear all** empties the ring and never touches Pinned.
- **Choose where the next copy goes:** the write slot is marked in the list. Tap (desktop: click) a slot's
  marker, or its row menu's "Next copy here", to move it.
- **Unchanged rules:** the focused entry is still what the system clipboard holds. Captures (scrollback
  reader) stay a separate list. The desktop and the app share the same ring, because the slots are tmux
  buffers.

**What this enables:** keep a handful of snippets safe, and gather into a known place, across desktop and
phone.

## Design
- **Slots in tmux.** Ring slot k is the paste buffer `wt-clip-<k>` (two digits), so every browser and plain
  tmux see the same ring. The write slot and the size are tmux server user options, `@wt_clip_next` and
  `@wt_clip_size`, shared like the buffers.
- **Pinned in tmux.** Each pinned entry is the paste buffer `wt-pin-<id>`, and their order is the option
  `@wt_pin_order`. Separate names keep pinned entries out of the ring and out of the captures.
- **Server.** `TmuxBufferAction` gains `setSlot`, `clearSlot`, `clearRing`, `setNext`, `setSize`, `pin`
  (moves a slot's buffer to a new `wt-pin-<id>` and empties the slot), `unpin`, `clearPinned` and `orderPins`. The layout push carries
  `{size, next, pins: [ids]}` beside the buffer list. Shrinking the size drops the highest slots.
- **Migration.** On the first ring-aware server start, the newest N existing buffers are copied into slots,
  newest in slot 1, and the old buffers are left alone. This is behind a one-time option, `@wt_clip_migrated`.
- **Pure ring.** `copy-buffers.js` is rewritten as the ring (slots, write slot, clear, clearRing, resize) and a
  separate open-ended pinned list (pin = move out of the ring, unpin, clear, reorder), still import-free and node-tested. The old append-or-reuse rule is retired: the ring's write slot replaces it.
- **Panel.** Two sections, **Pinned** above and **Recent** (the ring) below.
  - Ring rows show a slot number, ×, a pin button and a marker on the write slot, plus "Clear all".
  - Pinned rows show ×, a drag handle and "Clear Pinned".
  - On touch, hold a row for its menu: Pin, Clear, Next copy here (ring); Remove, Move (Pinned).
  - Empty ring slots show as a faint "empty" row.
- **Settings.** "Clipboard entries" (5–50, default 10) is a shared setting in the page's settings, so the
  app's native Settings sheet shows it with no app code.
- **Read-only or old servers** keep a local ring of the same shape in the tab (as today's local entries).

## Done when
- node tests for the ring cover: copy into the write slot, wrap-around, clear one, clear all, moving the write
  slot, and shrinking and growing the size.
- node tests for the pinned list cover: a pin moves the entry out of the ring and empties its slot, clear all
  leaves Pinned untouched, remove, clear Pinned, and reorder.
- Go tests for the new buffer actions and options, plus migration.
- `verify-clipboard-ring.js` (Chromium and WebKit, mouse and touch) shows pin to the separate list, clear,
  clear all leaving Pinned, next-here, Pinned remove, clear and reorder, and the size setting working, and two browsers seeing the same ring. It must fail without the change.
- The app's Settings sheet shows "Clipboard entries", and the Clipboard panel in the app shows the ring: an
  app UI test, run in the batched UI run.
- `worklist-tools/verify-page.sh` with every driver: EXIT=0.

## Next
Nothing yet. Waits on suites green and stage/phone on master; then it starts in the first wave with item 103
(user's order, 2026-11-21). 2026-11-21.

## Dependencies
- **Hard gate:** `git -C /workspace/webtmux-ios merge-base --is-ancestor stage/phone master`.
- **Overlaps `plan-view-description.md` (102):** the Clipboard panel's frame is in the scene, and the ring is
  its own inside.
- **Must not contradict:** the standing rules (nothing user-facing mentions the page, a browser or web views).

## Worktree
- Page: `/workspace/webtmux-clip-ring`, branch `feat/clipboard-ring`:
  `git -C /workspace/webtmux worktree add /workspace/webtmux-clip-ring -b feat/clipboard-ring local-main`.
- App (UI test only): `/workspace/webtmux-ios-clip-ring`, same branch name:
  `git -C /workspace/webtmux-ios worktree add /workspace/webtmux-ios-clip-ring -b feat/clipboard-ring master`.
- Stop if either creation fails.

## Phases

### Phase 0 — Set up (sonnet; ends T+15m)

- [x] 0.1 (P0, work 15m, T+15m) Check the hard gate; create both worktrees; copy this plan into the page worktree. Stop if either fails.

### Phase 1 — The pure ring (sonnet; stop line: node tests green; ends T+3h 15m)

- [x] 1.1 (P0, work 2h, T+2h 15m) Rewrite `copy-buffers.js` as the ring (N slots, write slot, copy, clear, clearRing, setNext, resize) plus a separate pinned list (pin = move out, emptying the slot; unpin; clearPinned; reorder), with focus = clipboard and sync with the server's state. Keep it import-free.
- [x] 1.2 (P0, work 1h, T+3h 15m) node tests for every rule in Done when.

### Phase 2 — Shared in tmux (sonnet; stop line: go test green; ends T+6h 45m)

- [x] 2.1 (P0, work 2h, T+5h 15m) Server side: `wt-clip-<k>` and `wt-pin-<id>` buffers, the `@wt_clip_*` and `@wt_pin_order` options, the new buffer actions, the ring and pinned state in the layout push, and the one-time migration. Add Go tests.
- [x] 2.2 (P0, work 1h 30m, T+6h 45m) `copy-buffer-store.js` wired to the ring and the pinned list: copies, pins, next, size and pin order go to the server, with a local ring and pinned list for read-only or old servers.

### Phase 3 — Panel and settings (sonnet; stop line: drivers written; ends T+10h 30m)

- [x] 3.1 (P0, work 2h, T+8h 45m) `sidebar-copy.js`: the Pinned section (×, drag to reorder, Clear Pinned) above the Recent ring (slot numbers, ×, pin button, the write-slot marker that a click or tap moves, Clear all, empty rows).
- [x] 3.2 (P0, work 45m, T+9h 30m) The "Clipboard entries" setting (5–50, default 10), shared, in the page's settings.
- [x] 3.3 (P0, work 1h, T+10h 30m) Touch: hold a row for its menu (ring: Pin, Clear, Next copy here; Pinned: Remove, Move); hosted pages use the same menu. Mirror everything to `bindata/static/js`.

### Phase 4 — Verify the page (sonnet; stop line: verify-page EXIT=0; ends T+13h 30m)

- [x] 4.1 (P0, work 1h 30m, T+12h) `verify-clipboard-ring.js` (Chromium and WebKit, mouse and touch, two browsers sharing the ring). It must fail without the change.
- [ ] 4.2 (P0, wait 1h 30m, T+13h 30m) The full `worklist-tools/verify-page.sh` with every driver: EXIT=0. Then land the page on `local-main`.

### Phase 5 — App check, batched (sonnet; ends T+15h 45m)

- [ ] 5.1 (P0, work 1h, T+14h 30m) App UI test: Settings shows "Clipboard entries", and the Clipboard panel shows slots, pin and Clear all on touch. Bump the page pin on the app branch.
- [ ] 5.2 (P0, wait 45m, T+15h 15m) Run the test in the first wave's batched simulator run (with item 103's classes), not alone.
- [ ] 5.3 (P0, work 30m, T+15h 45m) Mark this plan COMPLETE. Fast-forward the app branch into stage/phone. Remove the worktrees.

## Trade-offs and decisions
- Ring slots replace append-or-reuse (user, 2026-11-21): a fixed size and a chosen write slot.
- Pinned is a separate, open-ended list outside the ring (user, 2026-11-21). Pinning moves the entry out of the ring and empties its slot, so the ring never skips slots and Clear all never loses a pin.
- Slots live as tmux buffers with options on the server, so the desktop, the phone and plain tmux share one ring.
- The Pinned list and the write slot are shared across devices; shrinking the ring drops its highest-numbered slots (user, 2026-11-21).
- Captures stay a separate list: they're the reader's, not copies.
- The app needs no clipboard code: the setting comes through the page's settings and the panel is the page's.

## Risks and open questions
- Two devices moving the write slot at once: last write wins (a tmux option). It's shown live in both.

## Status log
- 2026-11-21: plan written from the user's request (worklist item 99); not started.
- 2026-11-21: Pinned is a separate list outside the ring (user); the ring no longer skips slots; Q4 dropped.
- 2026-11-21: pinning moves the entry out of the ring into the open-ended Pinned list (user); Q2 answered.
- 2026-11-21: Q1 and Q3 confirmed (shared across devices; shrink drops the highest slots); no open questions.
- 2026-11-22: phases 0–3 built on `feat/clipboard-ring` (page worktree `/workspace/webtmux-clip-ring`): pure ring and pinned list (`copy-buffers.js`, 50 node tests), tmux slots/pins/options/migration (`pkg/tmux/ring.go`, go tests) and the action handler (`webtty/buffers.go`, go tests), the store, the two-list panel with hold menus and drag reorder, the "Clipboard entries" setting (`sidebar.clipboardEntries`, plus an "Entries kept" field in the panel). Decision: a slot cleared elsewhere empties here even when focused (the clipboard still holds its text) — the old keep-the-focused-entry exception is dropped.
- 2026-11-22: 4.1 `verify-clipboard-ring.js` (Chromium and WebKit, mouse and touch, two browsers): 182 checks pass. Without the change (local-main) it fails: 24 FAIL lines, then a crash. Existing drivers that assumed append-or-reuse or non-ring buffers were updated (copybuffers, shared-clips, item-menu, tap-arm, touch-actions, recents-close, host-settings, osc52).
- 2026-11-22: the host is loaded by other lanes (load 7, five playwright containers): `verify-host-settings` and `verify-item-menu` time out at `page.goto` here, and `verify-host-settings` does so on plain `local-main` too, so that is the load, not the change.
- 2026-11-22: 4.2 full run `clipring-full3` (all 128 `verify-*.js`, run under the shared lock): every driver passed except `verify-host-settings` (crash in terminalClosedPart, a page.evaluate error), `verify-touch-actions` (pinned-tile checks, same as before) and `verify-transfer-ui` (5 of 15), plus GO FAIL, which is a DNS timeout fetching modules inside the golang container (the go tests passed in earlier runs). `verify-help-overlay` and `verify-first-paint`, `verify-chrome-themes`, `verify-full-panels`, `verify-item-menu`, `verify-osc52`, `verify-copybuffers` failed in unlocked, loaded runs and passed (or were fixed: help spots, osc52, copybuffers) in the locked one. Re-runs queued under the lock: `clipring-re1` (mine: host-settings, touch-actions, transfer-ui, help-overlay) and `clipring-re2` (plain local-main: touch-actions, transfer-ui, to tell what predates the change). Not landed.
