// The tmux option a harness page keeps its UI state in.
//
// Since view profiles the page chooses its option by profile (resources/js/view-profile.js):
// `@ttg_state_<platform>-<name>`, platform `iphone` for a page with the native host's handler
// (window.webkit.messageHandlers.tmuxToGoHost) and `desktop` for a plain browser, name
// `default` unless the page was opened with ?viewProfile=<name>. The literal `@ttg_state` is
// the old shared option: it is no longer written, only read once as the seed of a new key.
//
// A driver that reads or clears the state over the tmux socket names the option through this
// helper, never the literal:
//
//   const { stateOption } = require('./state-option.js');
//   tmux('show-options', '-gqv', stateOption({ hosted: true }));
function stateOption({ hosted = false, name = 'default' } = {}) {
  return `@ttg_state_${hosted ? 'iphone' : 'desktop'}-${name}`;
}

module.exports = { stateOption };
