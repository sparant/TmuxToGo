// Verification driver (plan-full-screen task 3.1): the view the app sends in full screen draws
// nothing but the terminal. The app's scene (ViewScenePage.swift) then sends every panel
// shown:false, recents 'hidden', pinnedBar.shown false, toolsTray false, and a profile with zero
// insets and toolbarHidden. No new wire field exists: the page must already draw only the terminal.
//
//   A. A page with a panel open (Windows) and the tray out takes the full-screen view: afterwards
//      no tmuxtogo-* element is drawn (sidebar, toolbar, pinned bar, expose, last used, work queue,
//      key row, region heads), no panel is open, every host inset is zero, the toolbar is hidden,
//      the terminal is drawn and fills the viewport, and there are no page errors.
//   B. Not blind: the same view with one thing changed must FAIL the same probe, one change at a
//      time: each panel shown (pinned is the bar), recents pageTop, the pinned bar shown, toolsTray on,
//      a nonzero inset. Each is reported as a PASS only when the probe names it.
//   C. The toggle in full screen (plan-floating-group): the windows sidebar, the pinned grid and
//      Exposé shown over the content (presentation full, profile panelFull) keep clear of full
//      screen's cut-outs (profile panelClear: the island at the top in portrait, at the side in
//      landscape) while the terminal still runs under them (no inset). Not blind: the same panel
//      without panelClear must be reported under the island.
// Run like run.sh does, with DRIVER=verify-full-screen.js.
const { chromium, webkit } = require('playwright');
const URL = 'http://localhost:8090/';
const results = [];
function check(name, ok, detail = '') { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' - ' + detail : ''}`); }
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const PROFILE = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating' };
const PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
const panels = (open) => Object.fromEntries(PANELS.map((id) => [id, id === open ? { shown: true, presentation: 'floating', collapsed: false, section: null } : { shown: false, presentation: 'floating', collapsed: false, section: null }]));
// The view the app's full-screen scene sends (ViewScene.PagePart.object): everything off.
const fullView = (rev, over = {}) => ({
  rev, panels: panels(null), recents: 'hidden', pinnedBar: { shown: false, docked: false }, feeds: [],
  otherTerminal: { shown: false, arrange: 'side', share: 1, rect: null }, focus: 'main', swipeOrder: 'windows',
  toolsTray: false, keys: 'terminal',
  profile: { ...PROFILE, toolbarHidden: true },
  ...over,
});
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const view = (page, v) => page.evaluate((v) => window.tmuxToGoHost.view(v), v);

// Everything drawn besides the terminal, as a list of names (empty = only the terminal).
const probe = (page) => page.evaluate(() => {
  const out = [];
  const drawn = (el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    for (let e = el; e; e = e.parentElement || e.getRootNode()?.host) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    }
    return true;
  };
  for (const el of document.querySelectorAll('*')) {
    if (el.localName.startsWith('tmuxtogo-') && drawn(el)) out.push(`drawn ${el.localName}`);
  }
  const sm = window.splitManager;
  if (sm?.sidebar && !sm.sidebar.collapsed && drawn(sm.sidebar)) out.push('sidebar open');
  // What the page says is open, as the app reads it (host-bridge readState): nothing is, and the
  // pinned bar is hidden. These catch a panel that draws nothing here (an empty pinned list).
  const st = window.tmuxToGoHost.getState();
  for (const k of ['sidebarOpen', 'toolsOpen', 'exposeOpen', 'workQueueOpen', 'lastUsedOpen']) if (st?.[k]) out.push(`state ${k}`);
  if (st && st.previewHidden === false) out.push('state pinned bar not hidden');
  if (st?.panel && st.panel !== 'none') out.push(`state panel ${st.panel}`);
  if (sm?.pip?.full) out.push('pinned grid open');
  const root = getComputedStyle(document.documentElement);
  for (const s of ['top', 'right', 'bottom', 'left']) {
    const v = parseFloat(root.getPropertyValue(`--ttg-host-inset-${s}`));
    if (v > 0) out.push(`inset ${s} ${v}`);
  }
  const tb = document.querySelector('tmuxtogo-toolbar');
  if (tb && drawn(tb)) out.push('toolbar');
  const term = [...document.querySelectorAll('.xterm')].find(drawn);
  if (!term) out.push('NO TERMINAL drawn');
  return out;
});
const settle = (page) => page.waitForTimeout(700);

async function run(name, type) {
  const browser = await type.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, httpCredentials: { username: 'wt', password: 'wt' } });
  await ctx.addInitScript(fakeHost, PROFILE);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout && window.__hostMsgs?.some((m) => m.type === 'hello'), null, { timeout: 20000 });
  const t = (s) => `${name}: ${s}`;
  const hello = await page.evaluate(() => window.__hostMsgs.find((m) => m.type === 'hello'));
  check(t('hello lists the view feature'), !!hello?.features?.includes('view'));
  // One window pinned, so the pinned bar has something to draw (with none it draws nothing, hidden or not).
  const pinned = await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    const ws = (l?.windows || []).slice(0, 2);
    for (const w of ws) if (!m.pip.hasWindow(w.id)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    return m.pip.count;
  });
  check(t('setup: a window is pinned'), pinned > 0, String(pinned));
  let rev = 1;
  const nonTerminal = (l) => l.filter((x) => x !== 'NO TERMINAL drawn');
  // A. from a page with chrome out to the full-screen view.
  await view(page, fullView(rev++, { panels: panels('windows'), recents: 'pageTop', toolsTray: true, profile: { ...PROFILE, toolbarHidden: false } }));
  await settle(page);
  const before = await probe(page);
  check(t('setup: the page draws chrome before (the probe sees it)'), nonTerminal(before).length > 0, before.join(', '));
  await view(page, fullView(rev++));
  await settle(page);
  const got = await probe(page);
  check(t('full screen: only the terminal is drawn'), got.length === 0, got.join(', '));
  await view(page, fullView(rev++));
  await settle(page);
  const again = await probe(page);
  check(t('the same full-screen view again changes nothing'), again.length === 0, again.join(', '));
  // B. not blind: one change at a time must be named.
  const bad = [
    // 'pinned' as a panel is the pinned bar on a page without panelFull: the view's pinnedBar says it.
    ...PANELS.filter((id) => id !== 'pinned').map((id) => [`panel ${id} shown`, { panels: panels(id) }]),
    ['recents pageTop', { recents: 'pageTop', profile: { ...PROFILE, toolbarHidden: false } }],
    ['pinned bar shown', { pinnedBar: { shown: true, docked: true } }],
    // the tray hangs from the toolbar row: with the toolbar hidden it draws nothing, so the fixture shows the row.
    ['tools tray on', { toolsTray: true, recents: 'pageTop', profile: { ...PROFILE, toolbarHidden: false } }],
    ['bottom inset 300', { profile: { ...PROFILE, toolbarHidden: true, insets: { ...Z, bottom: 300 } } }],
  ];
  for (const [what, over] of bad) {
    await view(page, fullView(rev++));
    await settle(page);
    await view(page, fullView(rev++, over));
    await settle(page);
    const l = await probe(page);
    check(t(`fixture fails the probe: ${what}`), l.length > 0, l.join(', ') || 'NOT DETECTED');
  }
  // C. full-screen panels clear of the cut-outs.
  const fullPanel = (id, clear) => fullView(rev++, {
    panels: Object.fromEntries(PANELS.map((p) => [p, { shown: p === id, presentation: p === 'lastUsed' ? 'float' : 'full', collapsed: false, section: p === 'windows' ? 'windows' : null }])),
    profile: { ...PROFILE, toolbarHidden: true, panelFull: true, ...(clear ? { panelClear: [clear] } : {}) },
  });
  const under = (page, r) => page.evaluate((r) => {
    const hit = [];
    const drawn = (el) => {
      const b = el.getBoundingClientRect();
      if (!(b.width > 0 && b.height > 0)) return null;
      for (let e = el; e; e = e.parentElement || e.getRootNode()?.host) {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
      }
      return b;
    };
    const sm = window.splitManager;
    // The panels' hosts and what their shadow roots draw (Exposé and the pinned grid draw their
    // overlay inside the shadow root, the host itself may have no box).
    const boxes = [['sidebar', sm?.sidebar]];
    for (const e of document.querySelectorAll('*')) {
      if (!e.localName.startsWith('tmuxtogo-') || e.localName === 'tmuxtogo-toolbar') continue;
      boxes.push([e.localName, e]);
      const name = (c) => `${e.localName} ${c.localName}${c.className ? '.' + String(c.className).split(' ')[0] : ''}`;
      for (const c of e.shadowRoot ? e.shadowRoot.children : []) {
        if (c.localName === 'style') continue;
        // A backdrop is decoration that runs to the edges (under the island too): what it holds
        // (Exposé's head and grid, inside its padding) is what must keep clear.
        if (String(c.className).includes('backdrop')) { for (const k of c.children) boxes.push([name(k), k]); continue; }
        boxes.push([name(c), c]);
      }
    }
    let any = 0;
    for (const [n, el] of boxes) {
      if (!el || n === 'tmuxtogo-toolbar') continue;
      const b = drawn(el);
      if (!b) continue;
      any++;
      if (b.left < r.x + r.width && b.right > r.x && b.top < r.y + r.height && b.bottom > r.y) hit.push(n);
    }
    const st = window.tmuxToGoHost.getState();
    return { hit, any, open: ['exposeOpen', 'sidebarOpen'].filter((k) => st?.[k]).concat(sm?.pip?.fullOpen ? ['pinnedGrid'] : []) };
  }, r);
  const orient = [
    ['portrait', { width: 390, height: 780 }, { x: 130, y: 11, width: 130, height: 37 }],
    ['landscape', { width: 780, height: 390 }, { x: 11, y: 130, width: 37, height: 130 }],
  ];
  for (const [o, vp, island] of orient) {
    await page.setViewportSize(vp);
    for (const id of ['windows', 'pinned', 'expose']) {
      await view(page, fullView(rev++));
      await settle(page);
      await view(page, fullPanel(id, island));
      await settle(page);
      const r = await under(page, island);
      check(t(`${o}: full-screen ${id} is drawn and clear of the island`), r.any > 0 && r.hit.length === 0, `${r.any} drawn, open [${r.open.join(',')}]; under: ${r.hit.join(', ') || 'none'}`);
      const ins = await page.evaluate(() => ['top', 'left'].map((s) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--ttg-host-inset-${s}`)) || 0));
      check(t(`${o}: the terminal keeps no reserve under ${id}`), ins.every((v) => v === 0), ins.join(','));
      await view(page, fullView(rev++));
      await settle(page);
      await view(page, fullPanel(id, null));
      await settle(page);
      const blind = await under(page, island);
      check(t(`${o}: fixture without panelClear: ${id} is reported under the island`), blind.hit.length > 0, blind.hit.join(', ') || 'NOT DETECTED');
    }
  }
  await page.setViewportSize({ width: 390, height: 780 });
  check(t('no page errors'), errors.length === 0, errors.join(' | '));
  await browser.close();
}

(async () => {
  await run('chromium', chromium);
  await run('webkit', webkit);
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver crashed - ' + (e.stack || e)); process.exit(2); });
