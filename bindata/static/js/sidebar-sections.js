// The windows sidebar shown as ONE of its sections (host bridge feature
// sidebarSections). The sidebar holds three lists: the windows (sessions, windows and
// the "+" entries), the Marks (the scrollback reader's captures, each with the marks
// set in it, and the marks set in live windows — one list in the page, headed
// "Marks"), and the Clipboard (the copy buffers and their actions). On a phone the
// iPhone app offers them as three separate choices of its windows button; the host
// names the section when it opens the panel (toggleSidebar({ section }),
// setSidebar({ open, section }), showPanel('windows' | 'marks' | 'clipboard') in a
// panel region), and the panel then shows that list alone, filling the area, under its
// own heading in the full-screen form. Without a section (an older host, a desktop, the
// page's own controls and chords) it shows everything, as before.
//
// Dependency-free, so it is unit-tested under node (test/sidebar-sections.test.mjs).

export const SECTIONS = Object.freeze(['windows', 'marks', 'clipboard']);
export const SECTIONS_FEATURE = 'sidebarSections';

// A section name, or null (everything) for anything else.
export function normalizeSection(v) {
  return SECTIONS.includes(v) ? v : null;
}

// Whether a part of the sidebar is drawn: every part with no section, else only its
// own. Parts: 'windows' (the session/all switch, sessions, windows, "+"), 'marks',
// 'clipboard', 'view' (the side|bottom switch at the foot: only with everything).
export function showsPart(section, part) {
  const s = normalizeSection(section);
  if (!s) return true;
  return part === s;
}

// The full-screen heading for a section ("Windows" with everything, as before).
export function sectionTitle(section) {
  switch (normalizeSection(section)) {
    case 'marks': return 'Captures';
    case 'clipboard': return 'Clipboard';
    default: return 'Windows';
  }
}

// The marks section shown alone is the host's "Captures" (the iPhone app's button; the
// user's name for it, 2026-11-17): its heading, and its empty state, which explains both
// halves of the list — a capture is the scrollback reader's copy of a window's buffer, a
// mark a line set in one. On a touch screen the instructions name what a finger reaches
// (the reader's ⚑), never only a keyboard chord. The desktop sidebar's own "Marks"
// heading, with everything shown, is unchanged.
export const CAPTURES_TITLE = 'Captures';
export function capturesEmpty(touch = false) {
  return touch
    ? 'No captures yet. Add mark marks the line the cursor is on, capturing its window\'s buffer. Or open a window\'s scrollback reader (≣) to capture its buffer; in the reader, ⚑ marks the line you tapped, or the top one in view.'
    : 'No captures yet. Add mark (or Ctrl+Alt+M) marks the line the cursor is on, capturing its window\'s buffer. Or open a window\'s scrollback reader (≣) to capture its buffer; in the reader, ⚑ (or m) marks the line you clicked.';
}

// What the state's `sidebarSection` says: null while the sidebar is closed, 'all' while
// it shows everything, else the section shown.
export function sectionState(open, section) {
  if (!open) return null;
  return normalizeSection(section) || 'all';
}

// toggleSidebar's answer to a section argument, from where the panel is: 'open' (it
// was closed: open on that section), 'switch' (open on another one: show this one,
// staying open), 'close' (open on this one already).
export function toggleAction(open, current, wanted) {
  if (!open) return 'open';
  return normalizeSection(current) === normalizeSection(wanted) ? 'close' : 'switch';
}

// The panel region's names for the sidebar: 'sidebar' is everything, the three
// sections each themselves.
export const REGION_SIDEBAR_NAMES = Object.freeze(['sidebar', ...SECTIONS]);
export function regionSection(name) {
  return name === 'sidebar' ? null : normalizeSection(name);
}
