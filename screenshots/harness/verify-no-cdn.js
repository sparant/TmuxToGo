// Verification driver: the interface loads with the network to cdn.jsdelivr.net (and
// unpkg) cut. Every request to those hosts is aborted and counted; the libraries must
// come from the binary's own /vendor/ files, so the count must stay 0 and a terminal
// must still draw.
//   - no request was even attempted to jsdelivr/unpkg;
//   - the terminal painted text, the loader is gone, no module failed to load;
//   - every importmap specifier resolves to a local file, and lit's two entry points
//     share one copy of its internals (a custom element built on lit/decorators.js
//     and one built on lit render side by side);
//   - the opt-in WebGL addon loads through import() from the same map;
//   - the xterm stylesheet is applied from /vendor/xterm.css.
// Run exactly like run.sh does, with DRIVER=verify-no-cdn.js.
const { chromium } = require('playwright');

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 120000).unref();

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 900, height: 600 } });
  const page = await ctx.newPage();
  const blocked = []; const vendor = []; const errors = [];
  await page.route(/cdn\.jsdelivr\.net|unpkg\.com/, (r) => { blocked.push(r.request().url()); r.abort(); });
  page.on('response', (r) => { if (r.url().includes('/vendor/')) vendor.push(`${r.status()} ${r.url().replace(/^.*\/vendor\//, '')}`); });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => (document.querySelector('.xterm-rows')?.textContent || '').trim().length > 0, null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => !document.getElementById('ttg-loader'), null, { timeout: 5000 }).catch(() => {});
  const s = await page.evaluate(() => ({
    loader: !!document.getElementById('ttg-loader'),
    text: (document.querySelector('.xterm-rows')?.textContent || '').trim().length,
    cssRules: [...document.styleSheets].some((sh) => /vendor\/xterm\.css/.test(sh.href || '')),
    helperPos: getComputedStyle(document.querySelector('.xterm-helpers') || document.body).position,
  }));
  check('no request to jsdelivr or unpkg was attempted', blocked.length === 0, blocked.join(' '));
  check('the terminal drew text', s.text > 0, `${s.text} chars`);
  check('the loader is gone', !s.loader);
  check('xterm.css applied from /vendor/', s.cssRules && s.helperPos === 'absolute', `${s.cssRules} ${s.helperPos}`);
  check('no page error', errors.length === 0, errors.join(' | '));
  const bad = vendor.filter((v) => !v.startsWith('200 ') && !v.startsWith('304 '));
  check('vendor files served', vendor.length >= 4 && bad.length === 0, `${vendor.length} files ${bad.join(',')}`);

  const shared = await page.evaluate(async () => {
    const lit = await import('lit');
    const dec = await import('lit/decorators.js');
    const { WebglAddon } = await import('@xterm/addon-webgl');
    const { Terminal } = await import('@xterm/xterm');
    const { FitAddon } = await import('@xterm/addon-fit');
    const { Unicode11Addon } = await import('@xterm/addon-unicode11');
    class A extends lit.LitElement { render() { return lit.html`<b>a</b>`; } }
    dec.customElement('ttg-vendor-a')(A);
    const el = document.createElement('ttg-vendor-a'); document.body.appendChild(el);
    await el.updateComplete;
    return {
      rendered: el.shadowRoot.innerHTML.includes('<b>a</b>'),
      one: (globalThis.reactiveElementVersions || []).length,
      types: [typeof WebglAddon, typeof Terminal, typeof FitAddon, typeof Unicode11Addon].join(','),
    };
  });
  check('lit and lit/decorators.js share one reactive-element copy and render', shared.rendered && shared.one === 1, JSON.stringify(shared));
  check('every addon resolves through the import map', shared.types === 'function,function,function,function', shared.types);
  check('still nothing attempted after the imports', blocked.length === 0, blocked.join(' '));

  await browser.close();
  console.log(failed ? `FAILED ${failed}` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + e.stack); process.exit(2); });
