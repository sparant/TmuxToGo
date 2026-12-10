// The toolbar folds its tools (shortcuts ⌨, Recent ▾, split, Exposé, reader, save & transfer, scrollback,
// mouse, preview add) away behind ⋯ on every page load. An assertion driver that
// clicks one of them installs this on its browser context, so the tools are out on
// every load, reloads included:
//
//     await ctx.addInitScript(require('./unfold-tools.js'));
module.exports = () => {
  customElements.whenDefined('tmuxtogo-toolbar').then(() => {
    const open = () => {
      const tb = document.querySelector('tmuxtogo-toolbar');
      if (tb) tb.toolsOpen = true;
      else setTimeout(open, 50);
    };
    open();
  });
};
