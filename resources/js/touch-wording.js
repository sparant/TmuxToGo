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
//
// Worklist item 352: the entry's help says what the SELECTED value does (mouseHelps / scrollHelps by value,
// read each time the snapshot is built). On touch the tap setting has three real choices: auto+ is the same
// as auto for a tap (a tap in tmux history is taken by the touch code, selecting the word, before either
// reaches the press arbiter, and elsewhere both give a program that asked for taps its click), so touch
// lists no auto+ and shows a stored auto+ as Auto, never rewriting it (foldMouse).
import { isCoarsePointer } from './touch-bubble.js';

export const inputKind = () => (isCoarsePointer() || !!globalThis.tmuxToGoHost ? 'touch' : 'mouse');

const WORDS = Object.freeze({
  mouse: Object.freeze({
    mouseLabel: 'Click and drag goes to',
    mouseHelps: Object.freeze({
      app: 'Every click and drag goes to the program. Dragging never selects text.',
      buffer: 'Every click and drag selects text. The program sees no mouse at all.',
      'adaptive-mode': 'A program that asked for the mouse, like vim or htop, gets clicks and drags. Anywhere else, dragging selects text.',
      'adaptive-probe': 'A click still reaches the program, but click and drag selects text. Copy mode starts by itself when it is needed.',
    }),
    mouseOptions: Object.freeze({ app: 'The program', buffer: 'Select text', 'adaptive-mode': 'Auto', 'adaptive-probe': 'Auto+ (a drag selects)' }),
    mouseHints: Object.freeze({
      app: 'every click and drag goes to the program; dragging never selects',
      buffer: 'every click and drag selects text; the program sees no mouse at all',
      'adaptive-mode': 'a program that asked for the mouse (Claude/vim/htop) gets it; anywhere else, dragging selects',
      'adaptive-probe': 'clicks still reach the program, but click-and-DRAG selects text — tmux copy mode is entered automatically if needed',
    }),
    mouseTitle: 'click+drag:',
    scrollLabel: 'Scroll wheel goes to',
    scrollHelps: Object.freeze({
      app: 'The wheel always goes to the program. Claude, vim and less scroll themselves.',
      buffer: "The wheel always scrolls tmux's history in copy mode, whatever is running.",
      'adaptive-mode': 'A program that tracks the mouse or fills the screen gets the wheel. A plain shell scrolls tmux history.',
      'adaptive-probe': 'Like Auto, but when it is unsure the wheel tries the program first, then scrolls tmux history if nothing reacted.',
    }),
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
    mouseHelps: Object.freeze({
      app: 'Tap goes to the program. A program that asked for taps, like vim or htop, receives every tap. Reading tmux history, a tap selects the word instead.',
      buffer: 'Tap goes to the terminal text. A program never gets your tap, so its menus and options do not react. A long press and drag still selects a word.',
      'adaptive-mode': 'Tap goes to whoever asked. A program that asked for taps, like vim or htop, receives your tap. At a plain shell prompt nothing is sent.',
    }),
    mouseOptions: Object.freeze({ app: 'The program', buffer: 'Terminal text', 'adaptive-mode': 'Auto' }),
    mouseHints: Object.freeze({
      app: 'a tap goes to the program, and a long press still selects text',
      buffer: 'a tap never reaches the program, and a long press selects text',
      'adaptive-mode': 'a program that asked for taps, like vim or htop, gets your tap, and a plain shell does not',
      'adaptive-probe': 'the same as auto for a tap',
    }),
    mouseTitle: 'tap:',
    scrollLabel: 'Swipe goes to',
    scrollHelps: Object.freeze({
      app: 'Swipe goes to the program. Dragging a finger scrolls whatever runs in the window, even a plain shell prompt, where it may do nothing. Reading tmux history, a swipe still scrolls the history.',
      buffer: 'Swipe goes to tmux history. Dragging a finger always scrolls back through the window output, whatever is running, and the program never sees the swipe.',
      'adaptive-mode': 'Swipe follows the program. A program that asked for taps or fills the screen, like vim or htop, scrolls itself. At a plain shell prompt the swipe scrolls tmux history.',
      'adaptive-probe': 'Swipe tries the program first. If nothing on screen moves, the swipe scrolls tmux history instead, and that is remembered for next time.',
    }),
    scrollOptions: Object.freeze({ app: 'The program', buffer: 'tmux history', 'adaptive-mode': 'Auto', 'adaptive-probe': 'Auto+ (tries the program first)' }),
    scrollHints: Object.freeze({
      app: 'a swipe always goes to the program, so vim and less scroll themselves',
      buffer: 'a swipe always scrolls tmux history',
      'adaptive-mode': 'a program that asked for taps, or a full-screen one, gets the swipe, and a plain shell scrolls history',
      'adaptive-probe': 'like auto, but tries the program first, then scrolls history if it did not react',
    }),
    scrollTitle: 'copymode on swipe:',
    scrollMenu: 'swipe',
  }),
});

// The wording for this device's input (or for `kind`, a test's way in).
export const wording = (kind) => WORDS[kind || inputKind()] || WORDS.mouse;

// The tap setting's stored value as THIS input shows it: on touch auto+ reads as auto (they do the
// same for a tap). Display only, nothing is written back.
export const foldMouse = (value, kind) => (value === 'adaptive-probe' && (kind || inputKind()) === 'touch' ? 'adaptive-mode' : value);

// The help for the selected value, in this input's words. An unknown value reads as the default.
export const mouseHelpFor = (value, kind) => {
  const w = wording(kind);
  const v = foldMouse(value, kind);
  return w.mouseHelps[v] || w.mouseHelps['adaptive-mode'];
};
export const scrollHelpFor = (value, kind) => {
  const w = wording(kind);
  return w.scrollHelps[value] || w.scrollHelps['adaptive-probe'];
};
