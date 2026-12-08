// The words for "who gets my gesture" (Settings > Terminal and the toolbar's mouse menu), from ONE
// source, chosen by the device's INPUT, never by a device name: a touch screen (a coarse primary
// pointer, or a page hosted by the iPhone app) gets touch speech; everything else keeps the mouse's.
//
// Worklist item 344. What the two settings do on touch (read from terminal-unit.js):
//   scrollMode (all four values): a one-finger swipe or flick becomes wheel steps through the wheel's
//     own path (_touchWheel -> _resolveWheel), so it decides what a swipe scrolls.
//   mouseMode: a drag never reads it (a finger drag is that swipe, a long press selects a word by
//     terminal.select()); it decides only who gets a TAP over a program that asked for the mouse
//     (the emulated click reaches the press arbiter): the program for app, auto and auto+, none
//     (a selection press) for 'buffer'. So on touch it is named for the tap.
import { isCoarsePointer } from './touch-bubble.js';

export const inputKind = () => (isCoarsePointer() || !!globalThis.webtmuxHost ? 'touch' : 'mouse');

const WORDS = Object.freeze({
  mouse: Object.freeze({
    mouseLabel: 'Click and drag goes to',
    mouseHelp: 'Who gets a click and a drag in a terminal: the program, a text selection, or either by what the program asked for.',
    mouseOptions: Object.freeze({ app: 'The program', buffer: 'Select text', 'adaptive-mode': 'Auto', 'adaptive-probe': 'Auto+ (a drag selects)' }),
    mouseHints: Object.freeze({
      app: 'every click and drag goes to the program; dragging never selects',
      buffer: 'every click and drag selects text; the program sees no mouse at all',
      'adaptive-mode': 'a program that asked for the mouse (Claude/vim/htop) gets it; anywhere else, dragging selects',
      'adaptive-probe': 'clicks still reach the program, but click-and-DRAG selects text — tmux copy mode is entered automatically if needed',
    }),
    mouseTitle: 'click+drag:',
    scrollLabel: 'Scroll wheel goes to',
    scrollHelp: "The program, tmux's history (copy mode), or either by what the program asked for.",
    scrollOptions: Object.freeze({ app: 'The program', buffer: 'tmux history', 'adaptive-mode': 'Auto', 'adaptive-probe': 'Auto+ (tries the program first)' }),
    scrollHints: Object.freeze({
      app: 'wheel always goes to the program (Claude/vim/less scroll themselves)',
      buffer: 'wheel always scrolls tmux history (copy-mode)',
      'adaptive-mode': 'mouse-tracking / full-screen apps get the wheel; a plain shell scrolls history',
      'adaptive-probe': 'like auto, but probes the ambiguous case — tries the app, then scrolls history if it did not react',
    }),
    scrollTitle: 'copymode on scroll:',
    scrollMenu: 'scroll wheel',
  }),
  touch: Object.freeze({
    mouseLabel: 'Tap goes to',
    mouseHelp: 'When a program in the terminal asked for taps (its menus and options): who gets your tap, the program or a text selection. A drag scrolls and a long press selects text, whichever you pick.',
    mouseOptions: Object.freeze({ app: 'The program', buffer: 'Select text', 'adaptive-mode': 'Auto', 'adaptive-probe': 'Auto+ (same as Auto for a tap)' }),
    mouseHints: Object.freeze({
      app: 'a tap goes to the program; a long press still selects text',
      buffer: 'a tap never reaches the program; a long press selects text',
      'adaptive-mode': 'a program that asked for taps (Claude/vim/htop) gets your tap; a plain shell does not',
      'adaptive-probe': 'like auto: a program that asked for taps gets your tap',
    }),
    mouseTitle: 'tap:',
    scrollLabel: 'Swipe goes to',
    scrollHelp: "What swiping up or down scrolls: the program, tmux's history (copy mode), or either by what the program asked for.",
    scrollOptions: Object.freeze({ app: 'The program', buffer: 'tmux history', 'adaptive-mode': 'Auto', 'adaptive-probe': 'Auto+ (tries the program first)' }),
    scrollHints: Object.freeze({
      app: 'a swipe always goes to the program (Claude/vim/less scroll themselves)',
      buffer: 'a swipe always scrolls tmux history (copy-mode)',
      'adaptive-mode': 'a program that asked for taps, or a full-screen one, gets the swipe; a plain shell scrolls history',
      'adaptive-probe': 'like auto, but tries the program first, then scrolls history if it did not react',
    }),
    scrollTitle: 'copymode on swipe:',
    scrollMenu: 'swipe',
  }),
});

// The wording for this device's input (or for `kind`, a test's way in).
export const wording = (kind) => WORDS[kind || inputKind()] || WORDS.mouse;
