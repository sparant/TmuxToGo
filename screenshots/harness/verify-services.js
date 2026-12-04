// Verification driver for remote services on the page (item 106, phase 3:
// resources/js/services.js, service-frames.js, components/services-group.js).
//
// Offline: the real page against a real plain webtmux. The LAUNCHER's HTTP endpoint is
// faked with page.route: /_launcher/services answers from the tmux option @wt_services as
// the page's own edits wrote it (through the real server action, TmuxSetServices 'n'), so
// add / edit / remove are a real round trip through tmux. Two stub services run in this
// process: one that may be framed (port 18181) and one that refuses framing (18182,
// X-Frame-Options: DENY; the fake launcher says frameable:false for it, as the launcher's
// HEAD check would). config.js carries a token, so every launcher query must carry ?t=.
//
// Checks (plan-remote-services "Done when", page cases):
//   1. no launcher: no Services group, no service items in Exposé / the walk, a stored
//      service recents entry draws no tab (and is not forgotten)
//   2. with a launcher: the group lists the services; queries carry ?t=<token>
//   3. add, edit, remove write @wt_services; Detect lists the remote's ports, + Add prefills
//   4. a frameable service opens as an iframe over the focused pane; it is a visit: a recents
//      tab, an Exposé tile, a stop on the last-used walk and in Last used
//   5. × closes the tab and the service keeps running; a window picked there closes it too
//   6. a service that cannot be framed opens in a new browser tab (no iframe)
//   7. Pinned: a service row's pin puts it in the pinned bar as a named tile (stored as its
//      item ref in the shared 'pip' set); a tap on the tile shows it; ⌃⌥I over a shown
//      service unpins it
//   8. the launcher going away hides it all again (a pinned service's tile too, its stored
//      entry kept); its return brings the tile back
const { chromium } = require('playwright');
const http = require('http');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const TOKEN = 'svc-tok';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(pred, ms, every = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await pred()) return Date.now() - t0; } catch (e) { /* not yet */ } await sleep(every); }
  return null;
}
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' }).trim();
const { stateOption } = require('./state-option.js');
const STATE = stateOption({ hosted: false });
const pipWins = () => { try { return (JSON.parse(tmux('show-options', '-gqv', STATE) || '{}').pip?.wins || []).map((w) => w.windowId); } catch (e) { return []; } };
const option = () => { try { return tmux('show-options', '-gqv', '@wt_services'); } catch (e) { return ''; } };

function stub(port, headers) {
  const hits = { n: 0 };
  const srv = http.createServer((req, res) => {
    hits.n++;
    res.writeHead(200, { 'Content-Type': 'text/html', ...headers });
    res.end(`<!doctype html><title>stub ${port}</title><h1 id="stub">stub service ${port}</h1>`);
  });
  srv.listen(port, '0.0.0.0');
  return { srv, hits };
}
const ping = (port) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false));
});

(async () => {
  try { tmux('set-option', '-gu', '@wt_services'); } catch (e) { /* unset already */ }
  const s1 = stub(18181, {});
  const s2 = stub(18182, { 'X-Frame-Options': 'DENY' });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route('**/config.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/var webtmux_launch_token = '[^']*';/, `var webtmux_launch_token = '${TOKEN}';`);
    await route.fulfill({ response: res, body });
  });
  // The fake launcher: off until `launcher.on`.
  const launcher = { on: false, urls: [] };
  await page.route(/\/_launcher\/services(\/detect)?(\?|$)/, async (route) => {
    const u = new globalThis.URL(route.request().url());
    launcher.urls.push(u.pathname + u.search);
    if (!launcher.on) return route.fulfill({ status: 404, body: 'no launcher' });
    if (u.searchParams.get('t') !== TOKEN) return route.fulfill({ status: 403, body: 'token' });
    if (u.pathname.endsWith('/detect')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ port: 18181 }, { port: 18182 }, { port: 5432 }]) });
    }
    let list = [];
    try { list = JSON.parse(option() || '[]'); } catch (e) { list = []; }
    const out = list.map((s) => ({
      name: s.name, port: s.port, path: s.path || '',
      url: `http://127.0.0.1:${s.port}${s.path || '/'}`,
      frameable: s.port !== 18182, alive: s.port === 18181 || s.port === 18182,
      ...(s.public ? { public: true, publicPort: s.port } : {}),
    }));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
  });
  // window.open is recorded, not followed.
  await page.addInitScript(() => {
    window.__opened = [];
    window.open = (u, t, f) => { window.__opened.push({ u, t, f }); return null; };
  });

  await page.goto(URL);
  await page.waitForFunction(() => window.webtmux?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
  await sleep(800);
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const mgr = 'window.webtmux.manager';
  const group = () => ev(() => {
    const sb = document.querySelector('webtmux-sidebar');
    const g = sb?.shadowRoot?.querySelector('.services-group');
    return g ? [...g.querySelectorAll('.svc-row[data-service]')].map((r) => r.dataset.service) : null;
  });
  const sbClick = (sel) => ev(async (sel) => {
    const sb = document.querySelector('webtmux-sidebar');
    await sb.updateComplete;
    const el = sb.shadowRoot.querySelector(sel);
    if (!el) return false;
    el.click();
    await sb.updateComplete;
    return true;
  }, sel);
  const sbFill = (vals) => ev(async (vals) => {
    const sb = document.querySelector('webtmux-sidebar');
    await sb.updateComplete;
    for (const [sel, v] of Object.entries(vals)) {
      const el = sb.shadowRoot.querySelector(sel);
      if (!el) return false;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  }, vals);
  const openSidebar = () => ev(async () => {
    const sb = document.querySelector('webtmux-sidebar');
    if (typeof sb.show === 'function') sb.show();
    else if ('open' in sb) sb.open = true;
    sb.requestUpdate();
    await sb.updateComplete;
  });

  // ---- 1. no launcher ------------------------------------------------------------------
  await openSidebar();
  await ev(() => window.webtmux.manager.services.model.refresh());
  check('no launcher: services stay off (the query got a 404)', (await ev(() => window.webtmux.manager.services.launcher)) === false
    && launcher.urls.length > 0);
  check('no launcher: no Services group in the Windows sidebar', (await group()) === null);
  // A service entry another browser left in the shared recents: kept, but no tab.
  await ev(() => {
    const m = window.webtmux.manager;
    m.recentItems = [...m.recentItems, { kind: 'service', id: 'service:nb', session: '', index: '◍', name: 'nb' }];
    m._refreshToolbar();
  });
  check('no launcher: a stored service recents entry draws no tab and is kept',
    await ev(() => {
      const m = window.webtmux.manager;
      return !m.visibleRecents().some((e) => e.id === 'service:nb') && m.recentItems.some((e) => e.id === 'service:nb');
    }));
  check('no launcher: no service in the Exposé or on the last-used walk',
    await ev(() => {
      const m = window.webtmux.manager;
      return !m.exposeItems().some((e) => e.item.kind === 'service') && !m.mruWalkOrder().order.some((e) => e.kind === 'service');
    }));

  // ---- 2. a launcher answers -----------------------------------------------------------
  launcher.on = true;
  launcher.urls = [];
  await ev(() => window.webtmux.manager.services.model.refresh());
  await sleep(200);
  check('with a launcher: the Services group shows (empty)', JSON.stringify(await group()) === '[]', JSON.stringify(await group()));
  check('launcher queries carry the page socket token (?t=)', launcher.urls.length > 0 && launcher.urls.every((u) => u.includes(`t=${TOKEN}`)), launcher.urls.join(' '));

  // ---- 3. add / edit / remove / Detect ---------------------------------------------------
  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'nb', '.svc-in-port': '18181', '.svc-in-path': '' });
  await sbClick('.svc-save');
  const added = await waitFor(() => /"nb"/.test(option()), 5000);
  check('Add writes @wt_services through the server action', added !== null, option());
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => JSON.stringify(await group()) === '["nb"]', 4000);
  check('…and the new service is listed', JSON.stringify(await group()) === '["nb"]', JSON.stringify(await group()));

  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'web', '.svc-in-port': '18183', '.svc-in-path': 'app' });
  await sbClick('.svc-save');
  await waitFor(() => /"web"/.test(option()), 5000);
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => (await group())?.length === 2, 4000);
  await sbClick('.svc-row[data-service="web"] .svc-edit');
  await sbFill({ '.svc-in-port': '18182', '.svc-in-path': '' });
  await sbClick('.svc-save');
  const edited = await waitFor(() => { try { return JSON.parse(option()).some((s) => s.name === 'web' && s.port === 18182 && !s.path); } catch (e) { return false; } }, 5000);
  check('Edit rewrites the entry (port, path)', edited !== null, option());
  // Item 106 security: Public / Private. New entries are private (no flag stored).
  check('a new service is private: no public flag stored', (() => { try { return JSON.parse(option()).every((s) => !('public' in s)); } catch (e) { return false; } })(), option());
  // The form edits what the launcher last reported: wait for the edit above to come back.
  const fresh = (want) => waitFor(async () => {
    await ev(() => window.webtmux.manager.services.model.refresh());
    return ev((w) => { const s = window.webtmux.manager.services.model.byName('web');
      return !!s && s.port === 18182 && !s.path && (s.public === true) === w; }, want);
  }, 5000);
  await fresh(false);
  await sbClick('.svc-row[data-service="web"] .svc-edit');
  const reach = () => ev(() => {
    const r = document.querySelector('webtmux-sidebar').shadowRoot;
    return [r.querySelector('.svc-in-private')?.checked, r.querySelector('.svc-in-public')?.checked,
      r.querySelector('.svc-reach')?.textContent.replace(/\s+/g, ' ').trim()];
  });
  const r0 = await reach();
  check('the form offers Private (chosen) and Public, with what Public means', r0[0] === true && r0[1] === false
    && /Other apps on this device can reach it at 127\.0\.0\.1:18182/.test(r0[2] || ''), JSON.stringify(r0));
  await sbClick('.svc-in-public');
  await sbClick('.svc-save');
  const pub = await waitFor(() => { try { return JSON.parse(option()).some((s) => s.name === 'web' && s.public === true); } catch (e) { return false; } }, 5000);
  check('Public is stored with the service (public: true)', pub !== null, option());
  await fresh(true);
  const rowText = () => ev(() => document.querySelector('webtmux-sidebar').shadowRoot
    .querySelector('.svc-row[data-service="web"] .svc-public')?.textContent.trim() || '');
  await waitFor(async () => (await rowText()) !== '', 4000);
  const row = await rowText();
  check('…and the row shows its public port for other apps', row === 'public 127.0.0.1:18182', row);
  await sbClick('.svc-row[data-service="web"] .svc-edit');
  const r1 = await reach();
  check('…the form reads it back as Public', r1[0] === false && r1[1] === true, JSON.stringify(r1));
  await sbClick('.svc-in-private');
  await sbClick('.svc-save');
  const priv = await waitFor(() => { try { return JSON.parse(option()).some((s) => s.name === 'web' && !('public' in s)); } catch (e) { return false; } }, 5000);
  check('back to Private: the flag is gone from @wt_services', priv !== null, option());
  await fresh(false);
  check('…and the row no longer shows a public port', await waitFor(() => ev(() => !document.querySelector('webtmux-sidebar').shadowRoot
    .querySelector('.svc-row[data-service="web"] .svc-public')), 4000) !== null);
  // A bad entry is refused in the form, nothing written.
  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'bad name', '.svc-in-port': '1' });
  await sbClick('.svc-save');
  check('a bad entry is refused with its reason, nothing written',
    await ev(() => !!document.querySelector('webtmux-sidebar').shadowRoot.querySelector('.svc-err')) && !/bad name/.test(option()));
  await sbClick('.svc-cancel');

  await ev(() => window.webtmux.manager.services.model.refresh());
  await sbClick('.svc-detect');
  await waitFor(() => ev(() => !!document.querySelector('webtmux-sidebar').shadowRoot.querySelector('.svc-detected')), 4000);
  const ports = await ev(() => [...document.querySelector('webtmux-sidebar').shadowRoot.querySelectorAll('.svc-detected [data-port]')].map((e) => Number(e.dataset.port)));
  check('Detect lists the listening ports not configured yet', JSON.stringify(ports) === '[5432]',
    JSON.stringify(ports) + ' ' + JSON.stringify(await ev(() => window.webtmux.manager.services.model.detected)) + ' ' + launcher.urls.slice(-3).join(' '));
  await sbClick('.svc-detected [data-port="5432"] .svc-use');
  const pre = await ev(() => {
    const r = document.querySelector('webtmux-sidebar').shadowRoot;
    return [r.querySelector('.svc-in-name')?.value, r.querySelector('.svc-in-port')?.value];
  });
  check('Detect\'s + Add prefills the form with the port', pre[1] === '5432' && pre[0] === 'port-5432', JSON.stringify(pre));
  await sbFill({ '.svc-in-name': 'pg' });
  await sbClick('.svc-save');
  await waitFor(() => /"pg"/.test(option()), 5000);
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => (await group())?.includes('pg'), 4000);
  await sbClick('.svc-row[data-service="pg"] .svc-remove');
  const removed = await waitFor(() => !/"pg"/.test(option()) && /"nb"/.test(option()), 5000);
  check('Remove drops only that entry', removed !== null, option());
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => JSON.stringify(await group()) === '["nb","web"]', 4000);
  check('the group lists what the launcher reports', JSON.stringify(await group()) === '["nb","web"]', JSON.stringify(await group()));

  // ---- 4. a frameable service: iframe over the focused pane, a visit ----------------------
  await sbClick('.svc-row[data-service="nb"] .svc-pick');
  const cov = await waitFor(() => ev(() => !!window.webtmux.manager.focusedUnit.region.querySelector('.service-cover iframe')), 4000);
  check('a frameable service opens as an iframe over the focused pane', cov !== null);
  const src = await ev(() => window.webtmux.manager.focusedUnit.region.querySelector('.service-cover iframe')?.src);
  check('…at its local address', src === 'http://127.0.0.1:18181/', src);
  const framed = await waitFor(async () => {
    const f = page.frames().find((fr) => fr.url().startsWith('http://127.0.0.1:18181'));
    return f && /stub service 18181/.test(await f.textContent('#stub'));
  }, 6000);
  check('…and the service draws in it', framed !== null);
  check('it is a visit: a recents tab', await ev(() => window.webtmux.manager.toolbar.recent.some((t) => t.id === 'service:nb' && t.kind === 'service')));
  check('…the focused item is the service', await ev(() => window.webtmux.manager.focusedItem()?.id === 'service:nb'));
  // Item 290: one active item — with a service focused only its tab is active, not the window under it.
  check('…only the service tab is active (no window tab)', await waitFor(() => ev(() => {
    const m = window.webtmux.manager; m._refreshToolbar();
    const act = m.toolbar.recent.filter((t) => t.active).map((t) => t.id);
    return act.length === 1 && act[0] === 'service:nb';
  }), 3000) !== null);
  check('…an Exposé tile', await ev(() => window.webtmux.manager.exposeItems().some((e) => e.item.id === 'service:nb' && e.lines.join(' ').includes('127.0.0.1:18181'))));
  check('…a stop on the last-used walk', await ev(() => window.webtmux.manager.mruWalkOrder().order.some((e) => e.id === 'service:nb')));
  check('…and in Last used', await ev(() => window.webtmux.manager.lastUsedWindows().some((e) => e.id === 'service:nb' && e.kind === 'service')));
  const stored = await waitFor(() => /service:nb/.test(tmux('show-options', '-g')), 5000);
  check('the recents tab is stored as its item ref (service:nb) in the shared state', stored !== null);

  // ---- 5. × keeps the service; a window picked there closes the tab ------------------------
  await ev(() => window.webtmux.manager.focusedUnit.region.querySelector('.service-cover .svc-close').click());
  check('× closes the service tab', await ev(() => !window.webtmux.manager.focusedUnit.region.querySelector('.service-cover')));
  check('…and the service keeps running', await ping(18181));
  await ev(() => window.webtmux.manager.pickItem({ kind: 'service', id: 'service:nb', session: '', name: 'nb' }));
  await waitFor(() => ev(() => !!window.webtmux.manager.focusedUnit.region.querySelector('.service-cover')), 3000);
  await ev(() => {
    const m = window.webtmux.manager;
    const u = m.focusedUnit;
    const other = (u.layout.windows || []).find((w) => w.id !== u.layout.activeWindowId) || u.layout.windows[0];
    m.goToWindowIn(u, other.id, m.logicalSession(u));
  });
  check('a window picked in that pane closes the service tab', await waitFor(() => ev(() => !window.webtmux.manager.focusedUnit.region.querySelector('.service-cover')), 3000) !== null);

  // ---- 6. not frameable: a new browser tab ---------------------------------------------------
  await ev(() => { window.__opened.length = 0; });
  await sbClick('.svc-row[data-service="web"] .svc-pick');
  await sleep(300);
  const opened = await ev(() => window.__opened.slice());
  check('a service that cannot be framed opens in a new browser tab', opened.length === 1 && opened[0].u === 'http://127.0.0.1:18182/' && opened[0].t === '_blank',
    JSON.stringify(opened) + ' ' + JSON.stringify(await ev(() => window.webtmux.manager.services.model.services)) + ' ' + option());
  check('…with no iframe', await ev(() => !document.querySelector('.service-cover')));
  check('…and it is a visit too (recents tab)', await ev(() => window.webtmux.manager.toolbar.recent.some((t) => t.id === 'service:web')));

  // ---- 7. Pinned ---------------------------------------------------------------------------
  const pipTile = (id) => ev((id) => {
    const t = window.webtmux.manager.pip.shadowRoot?.querySelector(`.ptile[data-window="${id}"]`);
    return t ? { name: t.querySelector('.plabel .name')?.textContent || '', svc: t.classList.contains('svc'),
      text: [...t.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent).join('\n') } : null;
  }, id);
  await sbClick('.svc-row[data-service="nb"] .svc-pin');
  check('a service row\'s pin pins it', await waitFor(() => ev(() => window.webtmux.manager.pip.hasWindow('service:nb')), 3000) !== null);
  check('…the row\'s pin shows it is pinned', await waitFor(() => ev(() => document.querySelector('webtmux-sidebar').shadowRoot
    .querySelector('.svc-row[data-service="nb"] .svc-pin')?.getAttribute('aria-pressed') === 'true'), 3000) !== null);
  await ev(() => { const p = window.webtmux.manager.pip; if (p.hidden) p.setHidden(false); });
  const tileOk = await waitFor(async () => { const t = await pipTile('service:nb'); return t && t.svc && t.name.includes('nb') && t.text.includes('127.0.0.1:18181'); }, 4000);
  check('…a tile in the pinned bar with its name and address', tileOk !== null, JSON.stringify(await pipTile('service:nb')));
  check('…stored as its item ref in the shared pinned set', await waitFor(() => pipWins().includes('service:nb'), 4000) !== null, JSON.stringify(pipWins()));
  check('…and not asked of the capture cache (a service has no screen)',
    await ev(() => !window.webtmux.manager.captureCache.get?.('service:nb')));
  await ev(() => window.webtmux.manager.pip._activate('service:nb'));
  check('a tap on the pinned tile shows the service (iframe over the focused pane)',
    await waitFor(() => ev(() => window.webtmux.manager.focusedUnit.region.querySelector('.service-cover')?.dataset.service === 'nb'), 3000) !== null);
  check('…and the pin button says the shown service is pinned', await ev(() => window.webtmux.manager.toolbar.previewHasFocused === true));
  await ev(() => window.webtmux.manager.toggleFocusedInPreview());
  check('⌃⌥I over the shown service unpins it', await waitFor(() => ev(() => !window.webtmux.manager.pip.hasWindow('service:nb')), 3000) !== null);
  check('…and it leaves the shared pinned set', await waitFor(() => !pipWins().includes('service:nb'), 4000) !== null, JSON.stringify(pipWins()));
  await ev(() => window.webtmux.manager.toggleFocusedInPreview());
  check('⌃⌥I over the shown service pins it again', await waitFor(() => ev(() => window.webtmux.manager.pip.hasWindow('service:nb')), 3000) !== null);
  await ev(() => window.webtmux.manager.focusedUnit.region.querySelector('.service-cover .svc-close').click());

  // ---- 8. the launcher goes away -------------------------------------------------------------
  launcher.on = false;
  await ev(() => window.webtmux.manager.services.model.refresh());
  await ev(() => window.webtmux.manager._refreshToolbar());
  await sleep(200);
  check('launcher gone: the Services group hides', (await group()) === null);
  check('launcher gone: service tabs hide, entries kept for its return',
    await ev(() => {
      const m = window.webtmux.manager;
      return !m.toolbar.recent.some((t) => t.kind === 'service') && m.recentItems.some((e) => e.id === 'service:nb');
    }));
  check('launcher gone: no service tiles or stops',
    await ev(() => !window.webtmux.manager.exposeItems().some((e) => e.item.kind === 'service')
      && !window.webtmux.manager.mruWalkOrder().order.some((e) => e.kind === 'service')));
  check('launcher gone: the pinned service\'s tile goes', await waitFor(async () => !(await pipTile('service:nb'))
    && !(await ev(() => window.webtmux.manager.pip.hasWindow('service:nb'))), 3000) !== null);
  // Any pin edit now writes the set again: the service entry must ride along untouched.
  await ev(() => { const m = window.webtmux.manager; m.pip.addWindow(m.focusedUnit.layout.activeWindowId, {}); });
  await sleep(1200);
  check('…its stored entry is kept for the launcher\'s return (carried through a pin edit)', pipWins().includes('service:nb'), JSON.stringify(pipWins()));
  launcher.on = true;
  await ev(() => window.webtmux.manager.services.model.refresh());
  check('launcher back: the pinned service\'s tile returns',
    await waitFor(async () => { const t = await pipTile('service:nb'); return t && t.text.includes('127.0.0.1:18181'); }, 4000) !== null);
  await ev(() => { const m = window.webtmux.manager; for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id); });

  void mgr; void s1; void s2;
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  try { tmux('set-option', '-gu', '@wt_services'); } catch (e) { /* fine */ }
  await browser.close();
  s1.srv.close(); s2.srv.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
