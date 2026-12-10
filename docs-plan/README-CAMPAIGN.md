# README campaign (item 351): audit, proposed outline, pass plan

Status: audit and proposal only, nothing in README.md edited. Needs the user's approval of the outline (section 4) before pass 1.
Branch `docs/readme-campaign-351` (from `local-main`). Audited 2026-12-08: page README `README.md` (3226 lines) and app README `/workspace/tmuxtogo-ios/README.md` (616 lines).

## 0. Headline numbers (from `scripts/readme-check.sh`, which this change adds)

| Measure | Page README | App README |
|---|---|---|
| Lines | 3226 | 616 |
| Headings (outside code fences) | 72 (2 at level 1, 15 at level 2) | 18 |
| Dead same-file anchors / dead file links / missing images | 0 / 0 / 0 (41 anchor links, 27 distinct images all exist) | 0 / 0 / 0 |
| "item NNN" mentions | 22 (all on 22 distinct lines) | 4 (items 230, 283 x2, 331) |
| Host-specific paths (`/workspace`, `~/Projects`, `/Users/..`, nathan) | 0 (only `/home/you/...` examples, fine) | 5 lines, all `/workspace` |
| "the page" wording | 185 | 67 |
| Share of file that is Architecture + Host bridge (developer reference) | 1739 lines, 54% | n/a |
| Screenshot files in `screenshots/` | 74 files, 54 MB; 45 are not referenced by the README | no images |

Current checker result on the real tree: FAIL, with `items 22`, `length 1` (3226 > 400), `anchors 0`, `links 0`, `paths 0`, `orphans 0`.
The page README is clean on dead links; its problem is length, audience and jargon, not breakage.

## 1. Structure and length

### 1.1 Heading tree of the page README (line = where the heading is; own = lines up to the next heading of any level; with = including subsections)

| # | Line | Heading | Own lines | With subsections |
|---|---|---|---|---|
| 1 | 1 | # TmuxToGo | 16 | 3227 |
| 2 | 17 | ## Quick Start | 5 | 60 |
| 3 | 22 | ### …tmux on another machine — `tmuxtogo-launch` | 26 |  |
| 4 | 48 | ### …tmux on this machine | 29 |  |
| 5 | 77 | ## Unique Features | 2 | 468 |
| 6 | 79 | ### …Help Overlay — Discover Everything | 11 |  |
| 7 | 90 | ### …Windows View in Sidebar | 30 |  |
| 8 | 120 | ### …Toolbar and Recent Tabs | 32 |  |
| 9 | 152 | ### …Windows Mosaic | 43 |  |
| 10 | 195 | ### …Pinned Windows and Picture-in-Picture | 28 |  |
| 11 | 223 | ### …Hover Previews | 14 |  |
| 12 | 237 | ### …Stoplights and Work Alerts | 16 |  |
| 13 | 253 | ### …Split Views (Not tmux Panes) | 31 |  |
| 14 | 284 | ### …Capture & preview infrastructure | 8 |  |
| 15 | 292 | ### …State persistence | 7 |  |
| 16 | 299 | ### …View profiles | 46 | 79 |
| 17 | 345 | #### ……Saving at the same time | 33 |  |
| 18 | 378 | ### …Copy Buffers | 21 |  |
| 19 | 399 | ### …A program's "press c to copy" reaches *your* clipboard | 11 |  |
| 20 | 410 | ### …Copy, scroll & clipboard | 12 |  |
| 21 | 422 | ### …Captures, find and marks | 15 |  |
| 22 | 437 | ### …Theme, text size and font | 13 |  |
| 23 | 450 | ### …Save pane buffer to a file | 6 |  |
| 24 | 456 | ### …Upload and download files | 11 |  |
| 25 | 467 | ### …Scrollback settings | 10 |  |
| 26 | 477 | ### …Connection health & tmux settings | 16 |  |
| 27 | 493 | ### …Keyboard navigation & discoverability | 37 |  |
| 28 | 530 | ### …Terminal rendering & session plumbing | 8 |  |
| 29 | 538 | ### …Build, server & reliability | 7 |  |
| 30 | 545 | ## Setting up the Busy/Working Stoplights | 18 | 151 |
| 31 | 563 | ### …Or let the launcher do it | 4 |  |
| 32 | 567 | ### …Bash shells | 15 | 32 |
| 33 | 582 | #### ……Launchers that own the light: `TTG_STOPLIGHT_DELEGATES` | 17 |  |
| 34 | 599 | ### …Claude Code Integration | 88 |  |
| 35 | 687 | ### …Hooking up Tools that own their window's light | 9 |  |
| 36 | 696 | ## Installing ssh and tmux | 20 |  |
| 37 | 716 | ## Manual Installation | 5 | 166 |
| 38 | 721 | ### …Prebuilt Binaries | 41 |  |
| 39 | 762 | ### …Installing on a fresh machine | 53 |  |
| 40 | 815 | ### …Build from Source | 28 | 67 |
| 41 | 843 | #### ……Reproducible builds | 39 |  |
| 42 | 882 | ## Usage | 2 | 206 |
| 43 | 884 | ### …Basic Usage | 14 |  |
| 44 | 898 | ### …Custom Credentials | 6 |  |
| 45 | 904 | ### …Disable Authentication (not recommended) | 6 |  |
| 46 | 910 | ### …Common Options | 31 |  |
| 47 | 941 | ### …Reaching TmuxToGo from other machines | 45 |  |
| 48 | 986 | ### …Saving a pane buffer to a file (and running in a container) | 45 | 85 |
| 49 | 1031 | #### ……Setting up saving: the four cases | 40 |  |
| 50 | 1071 | ### …Knowing which window needs you | 17 |  |
| 51 | 1088 | ## `tmuxtogo-launch` flags | 22 |  |
| 52 | 1110 | ## How `tmuxtogo-launch` works | 2 | 249 |
| 53 | 1112 | ### …Naming the target | 44 |  |
| 54 | 1156 | ### …What it does | 169 |  |
| 55 | 1325 | ### …Developing against a local build | 34 |  |
| 56 | 1359 | ## Architecture | 11 | 1739 |
| 57 | 1370 | ### …Extended WebSocket Protocol | 37 |  |
| 58 | 1407 | ### …Launcher: service frame address (item 289) | 16 |  |
| 59 | 1423 | ### …Launcher: service ports (item 298) | 12 |  |
| 60 | 1435 | ### …Launcher socket | 99 |  |
| 61 | 1534 | ### …Host bridge | 1338 | 1564 |
| 62 | 2872 | #### ……Which window a view shows | 17 |  |
| 63 | 2889 | #### ……Views | 117 |  |
| 64 | 3006 | #### ……The other terminal | 92 |  |
| 65 | 3098 | ## Development | 2 | 122 |
| 66 | 3100 | ### …Project Structure | 17 |  |
| 67 | 3117 | ### …Building | 25 | 61 |
| 68 | 3142 | #### ……Cutting a release | 36 |  |
| 69 | 3178 | ### …Tech Stack | 6 | 42 |
| 70 | 3184 | #### ……xterm.js 6.0 (from 5.5) | 36 |  |
| 71 | 3220 | ## Credits | 4 |  |
| 72 | 3224 | ## License | 4 |  |

### 1.2 Where the length is

- **Architecture, 1739 lines (54%)**: one `###` heading, "Host bridge", holds 1338 lines and about 55 bold-lead paragraphs (`**Service instances**`, `**Panel region.**`, `**Settings** ...`) with no headings between them, so GitHub's outline cannot navigate it. It documents the page-to-app message protocol for one consumer, the iPhone app. Plus Launcher socket 99, WebSocket protocol 37, service frame address 16 and service ports 12.
- **How `tmuxtogo-launch` works, 249**: "What it does" alone is 169 lines, including sample log lines (`# 11-03 21:42:03.456 traffic, last minute ...`).
- **Unique Features, 468 lines across 25 subsections**: every feature in order of when it was built, not of importance to a newcomer.
- **Install material is in four places**: Quick Start (60), Installing ssh and tmux (20), Manual Installation (166), Usage > Basic Usage and Reaching from other machines (about 60).
- **Development, 122**: build, reproducible builds (39), cutting a release (36), "xterm.js 6.0 (from 5.5)" upgrade notes (36). Maintainer content on the landing page.

### 1.3 Duplication

| Topic | Where it appears | Note |
|---|---|---|
| Saving a pane buffer to a file | Unique Features "Save pane buffer to a file" (450), Usage "Saving a pane buffer ... in a container" (986, 45 lines), "Setting up saving: the four cases" (1031, 40 lines) | One page, `docs/saving-and-transfers.md` |
| Copy | "Copy Buffers" (378), "A program's press c" (399), "Copy, scroll & clipboard" (410), "Captures, find and marks" (422) | Four sections for one area; one page |
| Windows sidebar / recents / pinned / mosaic / hover | each a long section, and each repeated in the opening bullet list (lines 3-15) and in "Keyboard navigation" (493) | Opening list is a second table of contents; keep 5 bullets |
| Theme/size/font and Scrollback | "Theme, text size and font" (437), "Scrollback settings" (467), "Connection health & tmux settings" (477) | One "Settings reference" page |
| Install | see 1.2 | One `docs/install.md` |
| Stoplight setup | "Setting up the Busy/Working Stoplights" (545), "Or let the launcher do it" (563), "Hooking up Tools" (687), plus "Stoplights and Work Alerts" (237) | One `docs/stoplights.md` |
| Float/Mount, pins | user text (195-222) and host-bridge "Pinned bar placement" (2484) and "Pinned bar in the view" (3066) | the bridge copy is the only one that mentions Float/Mount |

### 1.4 Order versus what a first-time visitor needs

Today: title, 10 bullets of features, Quick Start (two ways, no screenshot), 25 feature sections, stoplight setup, install, usage, launcher, architecture, development. A visitor sees no screenshot until line 83 and no mention of what TmuxToGo is for until line 3 prose; the iPhone app is not introduced anywhere (21 mentions, all inside bridge or feature details). Install is at line 716, after features. Needed order: what it is, picture, install, two-minute start, phone app, then features, then reference.

## 2. Content that must go or move

### 2.1 Internal jargon, item numbers, "the page"

- 22 "item NNN" mentions (checker `items`): 310 (370), 289 (1407), 298 (1423), 225 (1438), 292 (1542), 232 (1610, 1646), 302 (1620, 2140, 2149), 278 (2140), 144 (2184), 245 (2810, "`tmuxtogo-ios` item 245"), and others; run `scripts/readme-check.sh -v` for the full list. Two are in `###` headings ("Launcher: service frame address (item 289)", "(item 298)").
- "the page" x185. Inside the user-facing sections it means "the web UI", which a GitHub reader does not distinguish from a web page. User sections should say "TmuxToGo" or "the interface"; in the host-bridge reference "the page" is a defined term and can stay if defined once at the top of that doc.
- Bridge vocabulary in user sections: `bridge: 2` x18, "hello.features", "host profile", "WKWebView", "hostControl", feature ids in code font. 69 `page's` and 76 "the host" mentions; "host" means three things (the tmux machine, the app, the page's embedder). The reference doc must define "host" once as the embedding app.
- Release-engineering internals on the landing page: reproducible builds, `release-from-commit`, "Upload SHA256SUMS as its own asset", "Never rename assets" (move to `docs/releasing.md` or CONTRIBUTING).
- 62 root-level files that are not for visitors and appear in the GitHub file list: 30 `HANDOFF-*.md`, 32 `plan-*.md`, `INTEG-WAVE2.md`, `PR-DESCRIPTION.md`, `run-logs-107-fix.log`, `release-checklist.md`. Decision for the user (see 6): move to `docs/internal/` or leave out of the tag.

### 2.2 History and changelog prose (delete or move to NEWS.md)

- "xterm.js 6.0 (from 5.5)" (3184, 36 lines): an upgrade log.
- Phrases of history: "as before" x25, "no longer" x5, "the former Classic", "used to" x2, "renamed" x4, "since 2026-11-17" (2226: "the iPhone app since 2026-11-17"), "(the former ...)" in the theme list. Each becomes the present-tense fact or goes.
- `NEWS.md` (111 lines) and `release-notes.md` (199) exist already; changelog-ish text in the README should land there only if still of value.
- Plans: 1 mention of `plan-` and 3 of WORKLIST, plus per-item references; the 32 root `plan-*.md` files.

### 2.3 Host-specific paths

None of `/workspace`, `~/Projects`, nathan in the page README (checker `paths` 0). Keep it that way: the checker fails the tree if one appears. The app README has 5 (`/workspace/scripts/ios-vm/ios`, `/workspace/Claude/ios-vm.md`, `/workspace/ios-vm-state/...`, `/workspace/scripts/ios-vm/README.md`, `/workspace/Claude/ios-duo.md`) and is developer content that should move to a `CONTRIBUTING`/`docs/development.md` in that repo or stay out of the public page.

### 2.4 Claims to verify against the code (checked 2026-12-08)

| Claim in README | Finding |
|---|---|
| Line 3226-area Tech Stack: "Tailwind CSS (CDN)" | **Stale.** `resources/index.html:741` says Tailwind 3.4.17 is built ahead of time (`scripts/vendor-libs.sh`), and a test forbids remote libs. Say "Tailwind CSS (built in)". |
| "Appearance (🖱 menu, Settings)", "Theme, text size and font" (437-448) | The page registry (`settings/terminal.js`) still has `Appearance`, `Dark theme`, `Light theme`, `Text size`, `Text weight`, `Letter spacing`, `Font` in one `Terminal` group, so the page text is right for desktop; the iPhone app now shows them as its own **Appearance** page. The README never says where on the phone. Add one sentence per platform in the settings reference. |
| "WebGL opt-in" (534) | Still true on the page (`terminal.webgl`, "Off by default"). The app now lists it under **Settings > Diagnostics**; the README does not say so. |
| Find | README speaks of "Captures, find and marks" and `Find on screen / Find in capture` only in bridge text (2827). In the page registry it is the tool `tools.find` (`help-spots.js:91`, "One of the ⋯ tools"). User text should say "Tools > Find on screen". |
| "Pinned Windows" (195-222) | Never mentions Float/Mount. Code: the docked bar floats or mounts; Float/Mount only applies where the bar is docked (open poses), corner boxes and panel grids are unaffected (README 2484-2499 says so, only inside the bridge reference). User section is missing it. |
| "Settings > Terminal > Scrollback (in the toolbar, the ⋯ tools' 'Mouse capture & text' menu ...)" (471) | Wording depends on a menu name that exists in `settings/tools.js` as a reason string only; check on the live UI before keeping. Likely replace by "Tools > Scrollback". |
| "Side Button Visibility", "Top of Screen", "All Settings first" | **Missing.** The app has `All Settings` (first row), `Appearance`, `Keyboard`, `Top of Screen`, `Side Buttons`, `Gestures`, `Diagnostics` (`SettingsSheet.swift:165-185`). Settings on the app side are described in the app README only as "Settings and the tools menu" (56 lines of bridge detail), with no list of pages. Note: the app code names the page "Side Buttons"; the user says "Side Button Visibility". Confirm the label before writing docs. |
| Saving a pane buffer location notes (332 section) | Lines 986-1070 are accurate per commit a1f6397 but split in three places; merge. |
| "iPhone app's tools menu" (213) | Fine, but the app doc lists Tools with Settings last; keep one description in `docs/iphone-app.md`. |
| 74 screenshots / 45 unreferenced | `chrome-*` (40) and `phone-*` (5) are unreferenced by the README. The `phone-*` ones are candidates for the phone section; `chrome-*` are theme matrices used elsewhere (confirm before deleting). 54 MB of images ships with every clone. |

### 2.5 Dead anchors, links, images

`scripts/readme-check.sh` (anchors, links, images, `<img src>`): 0 dead anchors out of 41 anchor links, 0 missing files out of 27 images. The risk is the move: the README is full of cross-section anchors (41) that will all break when sections move to `docs/`; the checker covers cross-file anchors (`docs/x.md#heading`) from pass 1.

## 3. What is missing for a launch

| Need | State |
|---|---|
| What the iPhone app is, where to get it | Absent. No "App Store" / "TestFlight" in either README. |
| Phone app section: connect over SSH, what runs on the host | Absent (launcher installs TmuxToGo on the host: described only in "What it does", 169 lines). |
| Features on iPhone vs iPad vs Duo | Absent. The app README documents poses for developers (Layouts and the host bridge, 109 lines). |
| Privacy and support links | Absent (a Support/tip jar exists in the app, README section 20 lines, developer-facing). Needs two URLs from the user. |
| Requirements | Only a table of ssh/tmux install commands (696). No "tmux 3.x", OS, browser, iOS versions, ports. Needs the actual minimums, checked. |
| 2-minute quick start | Quick Start (60 lines) offers two paths and 5 lines of framing; no screenshot, no "what you should see". |
| Troubleshooting | Absent as a section: tips are scattered ("Changing networks", "Which build is running", launcher log, "Knowing which window needs you"). |
| Security notes | `SECURITY.md` (305 lines) exists; the README has one paragraph ("Security model: SSH is the way in", line 1289) deep in the launcher section and "Disable Authentication (not recommended)". A short top-level "Security" section linking SECURITY.md is missing. |
| Screenshots in the top | None until line 83; 3 are needed (sidebar+recents, exposé mosaic, phone in a pose). |

## 4. Proposed new outline

### 4.1 GitHub README.md (target 250 to 350 lines, hard cap 400 in the checker)

```
# tmuxtogo
  one paragraph: what it is, who it is for
  3 screenshot slots (desktop sidebar+recents; Exposé mosaic; iPhone app)    ~25
  links row: Install | Quick start | iPhone app | Docs | Security
## Install                       prebuilt binary, one command per OS; requirements   ~40
## Quick start (2 minutes)       tmuxtogo-launch to a remote tmux; or local tmuxtogo   ~40
## The iPhone and iPad app       what, App Store / TestFlight, SSH connect, host   ~50
                                 side, iPhone vs iPad vs Duo table, privacy, support
## What you can do               8 to 10 one-line features each linking to docs      ~35
## Documentation                 the index of docs/*.md, grouped                      ~40
## Troubleshooting               5 top problems, link to docs/troubleshooting.md      ~25
## Security                      6 lines + link SECURITY.md                            ~15
## Contributing, License, Credits                                                       ~10
```

### 4.2 docs/ pages (each a first-level page linked from the README index; `docs/README.md` is not needed, the README holds the index)

| File | Contents |
|---|---|
| `docs/install.md` | prerequisites (ssh and tmux table), prebuilt binaries, fresh-machine walkthrough, verify |
| `docs/running.md` | basic usage, credentials, options, reaching from other machines, HTTPS and loopback |
| `docs/launcher.md` | `tmuxtogo-launch`: flags, naming the target, what it does, updates, networks, security model |
| `docs/iphone-app.md` | long form of the README phone section, poses, tools menu, settings pages (All Settings, Appearance, Keyboard, Top of Screen, Side Buttons, Gestures, Diagnostics), keyboard, kept connections |
| `docs/navigating-windows.md` | help overlay, sidebar, toolbar and recents, Exposé, hover previews, pinned windows (docked, PiP, Float/Mount), split views |
| `docs/stoplights.md` | what they mean, setup (launcher, bash, delegates, tools), Claude Code integration |
| `docs/copy-capture-find.md` | copy buffers, program copy to clipboard, copy mode, captures, find, marks |
| `docs/saving-and-transfers.md` | save buffer, four setup cases (container), upload and download |
| `docs/appearance-and-input.md` | theme, text size, weight, spacing, font, WebGL (Diagnostics), keyboard navigation basics |
| `docs/view-profiles.md` | view profiles, state persistence |
| `docs/settings-reference.md` | every setting, per platform (generated from `settings/*.js` registry in a later pass) |
| `docs/keyboard-shortcuts.md` | the full chord table (one table; the README's "Full list" link target) |
| `docs/connection-and-tmux.md` | connection health, scrollback and history-limit |
| `docs/troubleshooting.md` | symptom, cause, fix |
| `docs/building.md` | build from source, reproducible builds, project structure, tech stack |
| `docs/releasing.md` | cutting a release (maintainers) |
| `docs/reference/websocket-protocol.md`, `launcher-socket.md` | protocol material (incl. service frame address and ports) |
| `docs/reference/host-bridge.md` + 3 to 5 split pages (`host-bridge-layout.md`, `-settings.md`, `-input.md`, `-views.md`) | the 1564-line bridge, split by the existing bold leads and given real headings |

Screenshots: keep the 27 referenced; move to `docs/images/` only if the tag size matters; the 40 unreferenced `chrome-*` are a decision (see 6).

### 4.3 Mapping table: every heading of the old README -> new place

Keep = stays in README.md (shortened); Merge = folded into the named place; Move = text moves to the file; Delete = removed.

| # | Old heading | Action | New place |
|---|---|---|---|
| 1 | TmuxToGo (intro, 10 bullets) | Rewrite | README top paragraph + "What you can do" (10 one-liners link to docs) |
| 2 | Quick Start | Rewrite | README "Quick start" |
| 3 | ...tmux on another machine, `tmuxtogo-launch` | Merge | README Quick start (short) + `docs/launcher.md` |
| 4 | ...tmux on this machine | Merge | README Quick start + `docs/running.md` |
| 5 | Unique Features (container) | Delete | replaced by "What you can do" |
| 6 | Help Overlay | Move | `docs/navigating-windows.md` |
| 7 | Windows View in Sidebar | Move | `docs/navigating-windows.md` |
| 8 | Toolbar and Recent Tabs | Move | `docs/navigating-windows.md` |
| 9 | Windows Mosaic | Move | `docs/navigating-windows.md` |
| 10 | Pinned Windows and Picture-in-Picture | Move, fix | `docs/navigating-windows.md`; add Float/Mount, open poses |
| 11 | Hover Previews | Move | `docs/navigating-windows.md` |
| 12 | Stoplights and Work Alerts | Move | `docs/stoplights.md` (top) |
| 13 | Split Views | Move | `docs/navigating-windows.md` |
| 14 | Capture & preview infrastructure | Delete | internal wording; the user-visible part merges into `docs/copy-capture-find.md` |
| 15 | State persistence | Merge | `docs/view-profiles.md` |
| 16 | View profiles | Move | `docs/view-profiles.md` |
| 17 | Saving at the same time | Move | `docs/view-profiles.md` |
| 18 | Copy Buffers | Move | `docs/copy-capture-find.md` |
| 19 | A program's "press c to copy" | Move | `docs/copy-capture-find.md` |
| 20 | Copy, scroll & clipboard | Move | `docs/copy-capture-find.md` |
| 21 | Captures, find and marks | Move, fix | `docs/copy-capture-find.md`; say Tools > Find on screen |
| 22 | Theme, text size and font | Move, fix | `docs/appearance-and-input.md`; per-platform locations; drop "the former" |
| 23 | Save pane buffer to a file | Merge | `docs/saving-and-transfers.md` (one section, with 48 and 49) |
| 24 | Upload and download files | Move | `docs/saving-and-transfers.md` |
| 25 | Scrollback settings | Move | `docs/connection-and-tmux.md` |
| 26 | Connection health & tmux settings | Move | `docs/connection-and-tmux.md` |
| 27 | Keyboard navigation & discoverability | Move | `docs/keyboard-shortcuts.md` (table) + `docs/appearance-and-input.md` |
| 28 | Terminal rendering & session plumbing | Merge | `docs/appearance-and-input.md` (glyph fidelity, WebGL under Diagnostics); rest deleted |
| 29 | Build, server & reliability | Delete | internal; build-id chip line merges into `docs/troubleshooting.md` |
| 30 | Setting up the Busy/Working Stoplights | Move | `docs/stoplights.md` |
| 31 | Or let the launcher do it | Merge | `docs/stoplights.md` (first option) |
| 32 | Bash shells | Move | `docs/stoplights.md` |
| 33 | Launchers that own the light: `TTG_STOPLIGHT_DELEGATES` | Move | `docs/stoplights.md` (advanced) |
| 34 | Claude Code Integration | Move | `docs/stoplights.md` or own `docs/claude-code.md` (user decision) |
| 35 | Hooking up Tools that own their window's light | Merge | `docs/stoplights.md` |
| 36 | Installing ssh and tmux | Move | `docs/install.md` (requirements table) |
| 37 | Manual Installation | Merge | `docs/install.md` |
| 38 | Prebuilt Binaries | Move | `docs/install.md`; README Install keeps the 6-line version |
| 39 | Installing on a fresh machine | Move | `docs/install.md` |
| 40 | Build from Source | Move | `docs/building.md` |
| 41 | Reproducible builds | Move | `docs/building.md` |
| 42 | Usage | Move | `docs/running.md` |
| 43 | Basic Usage | Move | `docs/running.md` |
| 44 | Custom Credentials | Move | `docs/running.md` |
| 45 | Disable Authentication | Move | `docs/running.md` + one line in README Security |
| 46 | Common Options | Move | `docs/running.md` (options table) |
| 47 | Reaching TmuxToGo from other machines | Move | `docs/running.md` |
| 48 | Saving a pane buffer ... in a container | Merge | `docs/saving-and-transfers.md` |
| 49 | Setting up saving: the four cases | Merge | `docs/saving-and-transfers.md` |
| 50 | Knowing which window needs you | Merge | `docs/stoplights.md` (duplicate of 12) |
| 51 | `tmuxtogo-launch` flags | Move | `docs/launcher.md` |
| 52 | How `tmuxtogo-launch` works | Move | `docs/launcher.md` |
| 53 | Naming the target | Move | `docs/launcher.md` |
| 54 | What it does | Move, trim | `docs/launcher.md`; drop sample log lines, split in 4 subheadings |
| 55 | Developing against a local build | Move | `docs/building.md` |
| 56 | Architecture | Move | `docs/reference/` (index) |
| 57 | Extended WebSocket Protocol | Move | `docs/reference/websocket-protocol.md` |
| 58 | Launcher: service frame address (item 289) | Move, rename | `docs/reference/launcher-socket.md`, heading without the item number |
| 59 | Launcher: service ports (item 298) | Move, rename | `docs/reference/launcher-socket.md` |
| 60 | Launcher socket | Move | `docs/reference/launcher-socket.md` |
| 61 | Host bridge | Move, split | `docs/reference/host-bridge*.md`, 5 files with real headings |
| 62 | Which window a view shows | Move | `docs/reference/host-bridge-views.md` |
| 63 | Views | Move | `docs/reference/host-bridge-views.md` |
| 64 | The other terminal | Move | `docs/reference/host-bridge-views.md` |
| 65 | Development | Move | `docs/building.md` + CONTRIBUTING.md |
| 66 | Project Structure | Move | `docs/building.md` |
| 67 | Building | Merge | `docs/building.md` |
| 68 | Cutting a release | Move | `docs/releasing.md` |
| 69 | Tech Stack | Keep, fix | `docs/building.md`; correct the Tailwind line |
| 70 | xterm.js 6.0 (from 5.5) | Delete | history; if still useful, a NEWS.md line |
| 71 | Credits | Keep | README footer |
| 72 | License | Keep | README footer |

### 4.4 App repo README and App Store description

App repo README (target under 120 lines; developer content moves to `docs/development.md` in that repo, the existing `DESIGN-*.md` stay):

```
# TmuxToGo for iPhone
  what it is (2 sentences), App Store / TestFlight link, 3 screenshots
## What you need     a Mac/Linux/Windows host with tmux and SSH; iOS version; no account on any service
## Connect           add a server, SSH key or password, first connection installs tmuxtogo on the host
## On iPhone, iPad and iPhone Duo     table of poses and what each shows
## Settings          the pages: All Settings, Appearance, Keyboard, Top of Screen, Side Buttons, Gestures, Diagnostics
## Privacy           what is stored on the device, nothing leaves except your SSH connection
## Support           link, how to report a problem, tip jar
## For developers    link to docs/development.md (build, test, VM, UI tests, bridge)
```

Sections of today's app README by destination: Layout, Build/test/try, Debug launch arguments, UI tests, The Go framework, Updating the TmuxToGo copy, Folding the Duo simulator -> `docs/development.md` (about 220 lines, includes the 5 `/workspace` paths); Layouts and the host bridge, Settings and the tools menu, Keyboard, The page's origin per server, Back from a locked or closed phone, Kept connections, The page's sign-in, Launcher Log, An adopted TmuxToGo and its password -> user-facing parts rewritten into the new sections above, remainder to `docs/behavior.md` (architecture-for-contributors); Tip jar -> Support (user part) plus development detail.

App Store description (under 4000 characters; first 3 lines matter):
1. One line: "Your tmux windows on your iPhone, iPad and iPhone Duo."
2. Three short paragraphs: see which windows are working or waiting (stoplights), a real terminal keyboard with the keys tmux needs, pinned windows and a window sidebar.
3. Bullets: connects over SSH, nothing to set up on the host but tmux, works folded and unfolded on Duo, iPad split.
4. "Requires an SSH-reachable machine running tmux" and the support and privacy URLs.
5. What's New: first release text; no item numbers.

## 5. Plan of passes and the checker

### 5.1 Passes (each is one branch, one commit series, checker run at the end, rendered preview at the end of the pass)

| Pass | Work | Exit condition |
|---|---|---|
| 0 (this audit) | Audit, outline, checker and selftest | Outline approved by the user |
| 1 Skeleton | Create `docs/` pages by moving text verbatim along the mapping table (no rewriting); leave redirect stubs nowhere; old anchors in the remaining README repointed; add the README index | `readme-check.sh` anchors 0, links 0, orphans 0 |
| 2 Top | New README top: paragraph, 3 screenshots, install, 2-minute start, "what you can do", security, troubleshooting stub | README under 400 lines |
| 3 Phone | README phone section, `docs/iphone-app.md`; needs App Store / TestFlight URL, privacy and support URLs, minimum iOS | user supplies 3 links |
| 4 Feature pages | Rewrite each docs page for a reader: drop history and item numbers, "the page" wording, fix stale claims of 2.4 (settings pages, Float/Mount, Find, WebGL, Tailwind) | checker `items 0`, review per page |
| 5 Reference | Split the host bridge into 5 files with headings; define "page" and "host" once; remove item numbers from headings | checker `items 0` in `docs/reference` |
| 6 App repo | App README per 4.4, developer content to `docs/development.md`, no `/workspace` paths | checker run with `README_CHECK_ROOT=/workspace/tmuxtogo-ios` is ok |
| 7 Release | Rendered preview (GitHub-flavoured), tag via `publish-tmuxtogo-tag.sh`; decide the root-file clutter | user sign-off |

### 5.2 Checker (written: `scripts/readme-check.sh`, `scripts/readme-check-selftest.sh`)

- Fails on: dead same-file anchors and cross-file `file.md#anchor` (GitHub slug rules, duplicate suffixes, fenced code ignored); relative links, images and `<img src>` that do not exist; `item NNN`; `/workspace`, `~/Projects`, `/Users/<name>`, `nathan`; README.md over `README_MAX_LINES` (default 400); a `docs/*.md` page not linked from README.md.
- Advisory: count of "the page".
- Env: `README_CHECK_ROOT` (so it can run on the app repo), `README_MAX_LINES`.
- Selftest: 13 cases (one good tree plus 12 bad or edge fixtures); all pass. Not yet wired into `make test`; propose adding it (`test-readme`) in pass 1 once the real README passes, so the Makefile does not go red meanwhile.
- Not mechanically checkable (note stays a note): tone, "no history prose" beyond the listed phrases, screenshot freshness. A cheap extra for pass 4: add `as before|no longer|used to|formerly` as an advisory count.
- Current result on the real tree: items 22, length 1, anchors 0, links 0, paths 0, orphans 0 (FAIL). App README: items 4, paths 5, length 1 (limit 250).

## 6. Decisions the user must make

1. Approve the outline (4.1 and 4.2): a README under 400 lines with 17 or so docs pages, the host bridge reference split into 5 files.
2. App Store / TestFlight link, privacy URL, support URL and minimum iOS version (placeholders until then).
3. Root clutter in the public repo: 30 HANDOFF files, 32 plan files, logs, PR-DESCRIPTION. Move to `docs/internal/`, or keep out of the released tag.
4. The 40 unreferenced `chrome-*` screenshots and 54 MB of images: delete, keep, or move to `docs/images/`.
5. Whether the Claude Code integration gets its own page (it is a headline use) and whether the README should say "AI coding agents" in the first paragraph.
6. The label to document: the app's code says "Side Buttons"; the request says "Side Button Visibility".
7. Public voice: is the phone app part of the same repo README (this proposal) or only linked.
