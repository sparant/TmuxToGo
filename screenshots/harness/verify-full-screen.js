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
  // What a full-screen panel holds (its leaves: text, buttons, rows' parts) must keep clear of the
  // island; its surface (the host, the grid's bar, Exposé's backdrop) runs under it, so nothing of
  // the terminal shows beside the island (user, 2026-12-18: the Windows list cut back below the
  // island left a strip of terminal across the top). `p`: a point in that strip, beside the island.
  const under = (page, r, p) => page.evaluate(([r, p]) => {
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
    const panels = [sm?.sidebar, ...[...document.querySelectorAll('*')].filter((e) => e.localName.startsWith('tmuxtogo-') && e.localName !== 'tmuxtogo-toolbar')].filter(Boolean);
    const label = (host, el) => `${host.localName} ${el.localName}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}`;
    // Leaves, through shadow roots and slots' light children.
    const kids = (el) => [...(el.shadowRoot ? el.shadowRoot.children : []), ...el.children].filter((c) => c.localName !== 'style' && c.localName !== 'slot');
    let any = 0;
    const seen = new Set();
    const walk = (host, el) => {
      if (seen.has(el)) return;
      seen.add(el);
      const k = kids(el);
      if (k.length === 0 && el !== host) {
        const b = drawn(el);
        if (!b) return;
        any++;
        if (b.left < r.x + r.width && b.right > r.x && b.top < r.y + r.height && b.bottom > r.y) hit.push(label(host, el));
        return;
      }
      for (const c of k) walk(host, c);
    };
    for (const h of panels) walk(h, h);
    // The strip beside the island: covered by a panel, not the terminal.
    let at = document.elementFromPoint(p.x, p.y);
    while (at?.shadowRoot) { const inner = at.shadowRoot.elementFromPoint(p.x, p.y); if (!inner || inner === at) break; at = inner; }
    let covered = false;
    for (let e = at; e; e = e.parentElement || e.getRootNode()?.host) if (panels.includes(e)) { covered = true; break; }
    const st = window.tmuxToGoHost.getState();
    return { hit, any, covered, at: at ? `${at.localName}${at.id ? '#' + at.id : ''}${typeof at.className === 'string' && at.className ? '.' + at.className.split(' ')[0] : ''}` : 'none',
      open: ['exposeOpen', 'sidebarOpen'].filter((k) => st?.[k]).concat(sm?.pip?.fullOpen ? ['pinnedGrid'] : []) };
  }, [r, p]);
  const orient = [
    ['portrait', { width: 390, height: 780 }, { x: 130, y: 11, width: 130, height: 37 }, { x: 40, y: 25 }],
    ['landscape', { width: 780, height: 390 }, { x: 11, y: 130, width: 37, height: 130 }, { x: 25, y: 40 }],
  ];
  for (const [o, vp, island, beside] of orient) {
    await page.setViewportSize(vp);
    for (const id of ['windows', 'pinned', 'expose']) {
      await view(page, fullView(rev++));
      await settle(page);
      await view(page, fullPanel(id, island));
      await settle(page);
      const r = await under(page, island, beside);
      check(t(`${o}: full-screen ${id} is drawn and what it holds is clear of the island`), r.any > 0 && r.hit.length === 0, `${r.any} drawn, open [${r.open.join(',')}]; under: ${r.hit.join(', ') || 'none'}`);
      check(t(`${o}: full-screen ${id} covers the strip beside the island (no terminal shows)`), r.covered, `at (${beside.x},${beside.y}): ${r.at}`);
      if (id === 'windows') {
        // Not blind: the list cut back off the island's edge (the 2026-12-18 bug) must be reported.
        const cut = o === 'portrait' ? ['top', `${island.y + island.height}px`] : ['left', `${island.x + island.width}px`];
        await page.evaluate(([k, v]) => window.splitManager.sidebar.style.setProperty(k, v, 'important'), cut);
        const bad = await under(page, island, beside);
        check(t(`${o}: fixture with the list cut back off the island: the uncovered strip is reported`), !bad.covered, `at (${beside.x},${beside.y}): ${bad.at}`);
        await page.evaluate((k) => window.splitManager.sidebar.style.removeProperty(k), cut[0]);
      }
      const ins = await page.evaluate(() => ['top', 'left'].map((s) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--ttg-host-inset-${s}`)) || 0));
      check(t(`${o}: the terminal keeps no reserve under ${id}`), ins.every((v) => v === 0), ins.join(','));
      await view(page, fullView(rev++));
      await settle(page);
      await view(page, fullPanel(id, null));
      await settle(page);
      const blind = await under(page, island, beside);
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
