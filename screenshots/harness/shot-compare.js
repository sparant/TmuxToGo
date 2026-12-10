// Screenshot set for before/after comparisons of the interface's look: desktop and a
// hosted phone-width layout, dark and light, each as the plain screen, the sidebar
// open, a panel (the toolbar in the panel place) and Exposé. Files land in SHOT_DIR
// as <scenario>-<screen>.png. It also records every class token seen in the light DOM
// while it runs (SHOT_DIR/classes.json), to find classes assembled at run time.
// Run exactly like run.sh does, with DRIVER=shot-compare.js and SHOT_DIR set.
const { chromium } = require('playwright');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const OUT = process.env.SHOT_DIR || '/tmp/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();
fs.mkdirSync(OUT, { recursive: true });

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};
const watch = () => {
  window.__classes = new Set();
  const add = (el) => { if (el.classList) el.classList.forEach((c) => window.__classes.add(c)); };
  const scan = (root) => { add(root); root.querySelectorAll && root.querySelectorAll('*').forEach(add); };
  new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'attributes') add(m.target); m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n)); } })
    .observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  document.addEventListener('DOMContentLoaded', () => scan(document));
};

const SCEN = [
  { name: 'desktop-dark', vp: { width: 1100, height: 700 }, light: false, hosted: false },
  { name: 'desktop-light', vp: { width: 1100, height: 700 }, light: true, hosted: false },
  { name: 'phone-dark', vp: { width: 390, height: 844 }, light: false, hosted: true },
  { name: 'phone-light', vp: { width: 390, height: 844 }, light: true, hosted: true },
];

(async () => {
  const browser = await chromium.launch();
  const classes = new Set();
  for (const s of SCEN) {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: s.vp, deviceScaleFactor: 1, isMobile: s.hosted, hasTouch: s.hosted, reducedMotion: 'reduce' });
    await ctx.addInitScript((light) => { localStorage.setItem('tmuxtogo-appearance', light ? 'light' : 'dark'); if (light) localStorage.setItem('tmuxtogo-theme-light', 'linen'); }, s.light);
    if (s.hosted) await ctx.addInitScript(fakeHost, { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, toolbarPlace: 'panel', panelRegion: { x: 0, y: 440, width: 390, height: 404 } });
    await ctx.addInitScript(watch);
    const page = await ctx.newPage();
    const snap = async (n) => { await sleep(900); await page.screenshot({ path: `${OUT}/${s.name}-${n}.png` }); };
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(4000);
    await page.addStyleTag({ content: '.xterm-cursor-layer,.xterm-cursor{visibility:hidden!important}' }).catch(() => {});
    await snap('screen');
    await page.mouse.move(2, 300); await page.mouse.move(8, 320);
    await snap('sidebar');
    await page.keyboard.press('Control+Alt+f');
    await snap('expose');
    await page.keyboard.press('Escape'); await sleep(400);
    classes.add('');
    for (const c of await page.evaluate(() => [...(window.__classes || [])])) classes.add(c);
    await ctx.close();
  }
  fs.writeFileSync(`${OUT}/classes.json`, JSON.stringify([...classes].filter(Boolean).sort()));
  await browser.close();
  console.log('shots done', fs.readdirSync(OUT).length);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(2); });
