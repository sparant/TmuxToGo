// Verification driver: a tool's form shown ALONE, never the toolbar's tray
// (tool-form.js, menu-place.js formLayout, settings/tools.js, toolbar.js formsAlone).
//
// The report (iPhone app, 2026-11-17): "selecting 'scrollback buffer' from the toolbar
// brings up the toolbar window, with no obvious way to dismiss it. 'save and transfer'
// same thing … we can just show the corresponding drop down control without the actual
// toolbar". And the rule: "if ever we need to bring up the toolbar … we are probably
// doing it wrong in the iphone app".
//
// HOSTED — the item menu's sweep of configurations (CONFIGS: the iPhone app's closed
// portrait and landscape, with the keyboard up, beside the camera, the fold's split
// halves, flat portrait and landscape), the host listing the tools (hostSettings
// ['tools']). In each, every form — save & transfer, the scrollback buffer, find, the
// split chooser, the clear question, the status menu — opened the way the app opens it
// (runAction / openStatus), and:
//   • the page's tray never comes out (state toolsOpen false, no .tools drawn);
//   • the form's panel lies wholly inside the visible area (viewport minus the host's
//     insets — the keyboard — and off every blocked rectangle), with its title and a
//     × 44 px square that is the element on top at its centre;
//   • it closes — by turns — by a tap on ×, a tap outside it, Escape, and choosing the
//     tool again; the registry's `on` follows it (true open, false closed);
//   • toggleTools answers false.
// SUBMIT (closed portrait): save to ./tf-save.txt (a tap puts the keyboard in the field:
// inputTarget 'field'; Return saves; the file is written; closing gives the keyboard
// back); the scrollback form reads the window's history; find takes typed text; the
// split chooser's Left | right splits; Clear empties the strip.
// HOST FIND (profile hostFind: true): runAction('tools.find'), the page's own openFind and
// ⌃⌥S each post { type: 'find' } to the host and open nothing in the page.
// UNHOSTED TOUCH (390×664, no host): the tray's save button opens the same surface
// (the tray stays: it is the page's own menu there); × closes it.
// DESKTOP (1400×860, no host): unchanged — the tray's save and split open
// their dropdowns under their buttons in the toolbar, no surface; no pin button.
//
// BROWSER=webkit runs it under WebKit. BREAK=tray serves settings/tools.js putting the
// tray out for every form (the old way): the hosted checks must fail.
// Run exactly like run.sh does, with DRIVER=verify-tool-forms.js.
const { chromium, webkit } = require('playwright');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const BREAK = process.env.BREAK || '';
const ENGINE = process.env.BROWSER === 'webkit' ? webkit : chromium;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 1500000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CAMERA = { x: 382, y: 0, width: 84, height: 82 };
const base = { toolbar: 'recents', hostControls: ALL, hostInput: true, insets: Z, sidebar: 'floating', hostSettings: ['tools'] };
const CONFIGS = [
  { name: 'closed portrait 382×678', vp: [382, 678], profile: { ...base } },
  { name: 'closed portrait, side bar hidden 466×678, camera blocked', vp: [466, 678], profile: { ...base, blocked: [CAMERA] } },
  { name: 'closed portrait, keyboard up (198 px left)', vp: [382, 678], profile: { ...base, insets: { ...Z, bottom: 480 } } },
  { name: 'closed landscape 678×382', vp: [678, 382], profile: { ...base } },
  { name: 'closed landscape, keyboard up (150 px left)', vp: [678, 382], profile: { ...base, insets: { ...Z, bottom: 232 } } },
  { name: 'fold split side by side 867×669 (panel right)', vp: [867, 669], profile: { ...base, sidebar: undefined,
    panelRegion: { x: 437, y: 0, width: 430, height: 669 }, hinge: { x: 427, y: 0, width: 10, height: 669 } } },
  { name: 'fold split top and bottom, keyboard up', vp: [734, 900], profile: { ...base, sidebar: undefined, insets: { ...Z, bottom: 340 },
    panelRegion: { x: 0, y: 470, width: 734, height: 430 }, hinge: { x: 0, y: 450, width: 734, height: 20 } } },
  { name: 'flat portrait 669×1100', vp: [669, 1100], profile: { ...base } },
  { name: 'flat landscape 1100×669', vp: [1100, 669], profile: { ...base } },
];
// Each form: how the app opens it, and the tool whose `on` follows it (null: none).
const FORMS = [
  { key: 'save', open: ['runAction', 'tools.saveBuffer'], tool: 'tools.saveBuffer' },
  { key: 'transfer', open: ['runAction', 'tools.transfer'], tool: 'tools.transfer' },
  { key: 'history', open: ['runAction', 'terminal.scrollbackWindow'], tool: 'terminal.scrollbackWindow' },
  { key: 'find', open: ['runAction', 'tools.find'], tool: 'tools.find' },
  { key: 'split', open: ['runAction', 'tools.split'], tool: null },
  { key: 'clear', open: ['page', 'askClearRecentsAlone'], tool: null },
  { key: 'status', open: ['openStatus'], tool: null },
];
const CLOSES = ['x', 'outside', 'escape', 'again'];

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

async function newPage(browser, vp, profile, { touch = true } = {}) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: vp[0], height: vp[1] },
    ...(touch ? { isMobile: ENGINE === chromium, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  if (BREAK === 'tray') {
    await ctx.route('**/js/settings/tools.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = 'const makeRoom = (tb, form) => { if (alone(tb)) tb.closeToolForms?.(form); else openTray(tb); };';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, 'const makeRoom = (tb) => { if (tb) { tb.formsAlone = false; tb._toggleTools(); } };');
      await route.fulfill({ response: res, body });
    });
  }
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page, errors };
}

// The page's view of the form surface, the tray and the visible area.
const view = (page) => page.evaluate(() => {
  const tb = window.splitManager.toolbar;
  const fr = document.querySelector('[data-ttg-toolform]')?.shadowRoot || null;
  const panel = fr?.querySelector('.layer.show .panel') || null;
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.height ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } : null; };
  const deepTop = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
    return el;
  };
  const p = window.tmuxToGoHost?.getProfile?.() || {};
  const ins = p.insets || { top: 0, right: 0, bottom: 0, left: 0 };
  const vv = window.visualViewport;
  let l = 0, t = 0, r = innerWidth, b = innerHeight;
  if (vv) { l = Math.max(l, vv.offsetLeft); t = Math.max(t, vv.offsetTop); r = Math.min(r, vv.offsetLeft + vv.width); b = Math.min(b, vv.offsetTop + vv.height); }
  const close = panel?.querySelector('.fclose');
  const cb = R(close);
  const top = cb ? deepTop(cb.l + cb.w / 2, cb.t + cb.h / 2) : null;
  const trayEl = tb.shadowRoot.querySelector('.tools');
  return {
    form: panel?.dataset.form || null, panel: R(panel), title: panel?.querySelector('.ftitle')?.textContent || '',
    close: cb, closeOnTop: !!top && !!close && (top === close || close.contains(top)),
    area: { l: l + ins.left, t: t + ins.top, r: r - ins.right, b: b - ins.bottom }, blocked: p.blocked || [],
    toolsOpen: !!tb.toolsOpen, tray: !!R(trayEl), state: window.tmuxToGoHost?.getState?.() || null,
    flags: { save: !!tb.saveOpen && tb.saveMode !== 'transfer', transfer: !!tb.saveOpen && tb.saveMode === 'transfer', history: !!tb.historyOpen, find: !!tb.findOpen, split: !!tb.splitMenuOpen, clear: !!tb.clearAsk, status: !!tb.linkMenuOpen },
  };
});
const onOf = (page, id) => page.evaluate((i) => window.tmuxToGoHost?.getSettings?.()?.entries?.find((e) => e.id === i)?.on, id);
const hostCmd = (page, args) => args[0] === 'page'
  // Not a tool any more (the recents bar's own menu asks); the form alone is the toolbar's.
  ? page.evaluate((m) => { window.splitManager.toolbar[m](); return true; }, args[1])
  : page.evaluate((a) => window.tmuxToGoHost.command(...a), args);
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(120); } };
const insideArea = (b, a) => !!b && b.l >= a.l - 0.5 && b.t >= a.t - 0.5 && b.r <= a.r + 0.5 && b.b <= a.b + 0.5;
const offBlocked = (b, bl) => bl.every((x) => !(b.l < x.x + x.width && x.x < b.r && b.t < x.y + x.height && x.y < b.b));

// Remembered windows for the strip (clear needs some).
async function visitWindows(page, n) {
  for (let i = 0; i < n; i++) {
    await page.evaluate(async () => {
      const m = window.splitManager;
      const held = new Set(m.recentItems.map((e) => e.id));
      held.add(m.focusedUnit?.layout?.activeWindowId);
      const fresh = (m._placements || []).find((p) => !held.has(p.id));
      if (!fresh) return;
      m.goToWindow(fresh.id, fresh.session);
      for (let k = 0; k < 30 && m.focusedUnit?.layout?.activeWindowId !== fresh.id; k++) await new Promise((r) => setTimeout(r, 200));
    });
    await sleep(500);
  }
}

async function closeBy(page, how, f, v) {
  if (how === 'x') await page.touchscreen.tap(v.close.l + v.close.w / 2, v.close.t + v.close.h / 2);
  else if (how === 'escape') await page.keyboard.press('Escape');
  else if (how === 'again') await hostCmd(page, f.open);
  else {
    // A point in the visible area outside the panel (above it, else beside it).
    const a = v.area, p = v.panel;
    const pt = p.t - a.t > 12 ? { x: (a.l + a.r) / 2, y: a.t + 6 } : p.l - a.l > 12 ? { x: a.l + 6, y: (a.t + a.b) / 2 } : { x: a.r - 3, y: (p.t + p.b) / 2 };
    const at = await page.evaluate(([x, y]) => {
      let el = document.elementFromPoint(x, y);
      const path = [];
      while (el) { path.push(el.tagName + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '')); if (!el.shadowRoot) break; const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
      return path.join(' > ');
    }, [pt.x, pt.y]);
    await page.touchscreen.tap(pt.x, pt.y);
    return `${Math.round(pt.x)},${Math.round(pt.y)} on ${at}`;
  }
  return '';
}

async function hostedSweep(browser, cfg) {
  const { ctx, page, errors } = await newPage(browser, cfg.vp, cfg.profile);
  await visitWindows(page, 2);
  let k = 0;
  for (const f of FORMS) {
    // "again" means nothing for the clear question and the status menu's own toggle
    // is openStatus; both close by the other three.
    const how = CLOSES[k++ % CLOSES.length] === 'again' && f.key === 'clear' ? 'escape' : CLOSES[(k - 1) % CLOSES.length];
    if (f.key === 'clear') await visitWindows(page, 1);
    const ok = await hostCmd(page, f.open);
    const v = await until(async () => { const x = await view(page); return x.form === f.key ? x : null; }) || await view(page);
    const tag = `${cfg.name}: ${f.key}`;
    check(`${tag}: opens alone (${f.open.join(' ')}), the tray never out`, ok === true && v.form === f.key && !v.toolsOpen && !v.tray && v.state?.toolsOpen !== true,
      JSON.stringify({ ok, form: v.form, toolsOpen: v.toolsOpen, tray: v.tray }));
    check(`${tag}: wholly inside the visible area, off the blocked rectangles`, insideArea(v.panel, v.area) && offBlocked(v.panel || {}, v.blocked),
      JSON.stringify({ panel: v.panel, area: v.area }));
    check(`${tag}: a title and a 44 px × on top`, !!v.title && v.close && v.close.w >= 43.5 && v.close.h >= 43.5 && v.closeOnTop,
      JSON.stringify({ title: v.title, close: v.close, onTop: v.closeOnTop }));
    if (f.tool) check(`${tag}: its tool is marked on`, (await until(async () => (await onOf(page, f.tool)) === true)) === true);
    await sleep(250);
    const where = await closeBy(page, how, f, v);
    const gone = await until(async () => { const x = await view(page); return !x.form && !x.flags[f.key] ? x : null; });
    check(`${tag}: closes by ${how}`, !!gone, `${where} ${gone ? '' : JSON.stringify(await view(page))}`);
    if (f.tool) check(`${tag}: … and its tool is no longer marked`, (await until(async () => (await onOf(page, f.tool)) === false)) === true);
  }
  check(`${cfg.name}: toggleTools answers false; the tray stays in`, (await hostCmd(page, ['toggleTools'])) === false && !(await view(page)).toolsOpen);
  check(`${cfg.name}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function submitPart(browser) {
  const cfg = CONFIGS[0];
  const { ctx, page, errors } = await newPage(browser, cfg.vp, cfg.profile);
  const tag = 'submit';
  // Save: a tap puts the keyboard in the field; Return saves the pane to a file.
  const target = '/root/work/tf-save.txt';
  try { fs.unlinkSync(target); } catch {}
  await hostCmd(page, ['runAction', 'tools.saveBuffer']);
  await until(async () => (await view(page)).form === 'save');
  const fieldAt = await page.evaluate(() => {
    const el = document.querySelector('[data-ttg-toolform]').shadowRoot.querySelector('.save-path');
    const r = el?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, focused: el.getRootNode().activeElement === el } : null;
  });
  check(`${tag}: the save form does not take the keyboard by itself`, !!fieldAt && !fieldAt.focused && (await view(page)).state?.inputTarget !== 'field');
  if (fieldAt) await page.touchscreen.tap(fieldAt.x, fieldAt.y);
  check(`${tag}: a tap on its path field gives it the keyboard (inputTarget field)`, !!(await until(async () => (await view(page)).state?.inputTarget === 'field')));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await page.keyboard.type('./tf-save.txt');
  await page.keyboard.press('Enter');
  const saved = await until(async () => fs.existsSync(target), 8000);
  check(`${tag}: Return saves the pane to ./tf-save.txt`, !!saved, saved ? '' : JSON.stringify(await page.evaluate(() => window.splitManager.toolbar.saveStatus)));
  await page.keyboard.press('Escape');
  await until(async () => !(await view(page)).form);
  check(`${tag}: closing gives the keyboard back (inputTarget not field)`, !!(await until(async () => (await view(page)).state?.inputTarget !== 'field')),
    JSON.stringify((await view(page)).state?.inputTarget));
  // The scrollback buffer reads this window's history.
  await hostCmd(page, ['runAction', 'terminal.scrollbackWindow']);
  const hist = await until(() => page.evaluate(() => !!window.splitManager.toolbar.historyInfo && !!document.querySelector('[data-ttg-toolform]')
    .shadowRoot.querySelector('.save-menu.hist .save-label')), 6000);
  check(`${tag}: the scrollback form reads the window's history`, !!hist);
  await hostCmd(page, ['runAction', 'terminal.scrollbackWindow']);
  // Find takes typed text.
  await hostCmd(page, ['runAction', 'tools.find']);
  await until(async () => (await view(page)).form === 'find');
  const q = await page.evaluate(() => { const r = document.querySelector('[data-ttg-toolform]').shadowRoot.querySelector('.find-q')?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
  if (q) await page.touchscreen.tap(q.x, q.y);
  await page.keyboard.type('xyzzy');
  check(`${tag}: find takes typed text`, !!(await until(() => page.evaluate(() => window.splitManager.find?.query === 'xyzzy'))));
  await page.keyboard.press('Escape');
  await until(async () => !(await view(page)).form);
  // The split chooser splits.
  const u0 = await page.evaluate(() => window.splitManager.units.length);
  await hostCmd(page, ['runAction', 'tools.split']);
  await until(async () => (await view(page)).form === 'split');
  const lr = await page.evaluate(() => {
    const b = [...document.querySelector('[data-ttg-toolform]').shadowRoot.querySelectorAll('.split-menu .mitem')].find((x) => /Left \| right/.test(x.textContent));
    const r = b?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  });
  if (lr) await page.touchscreen.tap(lr.x, lr.y);
  const split = await until(() => page.evaluate((n) => window.splitManager.units.length === n + 1, u0), 5000);
  check(`${tag}: the split chooser's Left | right splits, and the form closes`, !!split && !(await view(page)).form);
  await page.evaluate(() => { const m = window.splitManager; while (m.units.length > 1) m.closeView(m.units[m.units.length - 1], { quiet: true }); });
  await sleep(600);
  // Clear empties the strip.
  await visitWindows(page, 2);
  await hostCmd(page, ['page', 'askClearRecentsAlone']);
  await until(async () => (await view(page)).form === 'clear');
  const yes = await page.evaluate(() => { const r = document.querySelector('[data-ttg-toolform]').shadowRoot.querySelector('.clear-yes')?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
  if (yes) await page.touchscreen.tap(yes.x, yes.y);
  check(`${tag}: Clear empties the strip`, !!(await until(() => page.evaluate(() => window.splitManager.toolbar.recentTotal === 0), 5000)));
  check(`${tag}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function hostFindPart(browser) {
  // The host finds (profile hostFind: true; tools.find's hostHandles 'hostFind'):
  // splitManager.requestFind hands it over, the bridge posts { type: 'find' }.
  const { ctx, page } = await newPage(browser, [382, 678], { ...base, hostFind: true });
  const hello = await page.evaluate(() => window.__hostMsgs.find((m) => m.type === 'hello'));
  check('host find: hello lists hostHandles and hostFind, the profile has hostFind', hello?.features?.includes('hostHandles') && hello?.features?.includes('hostFind')
    && hello?.profile?.hostFind === true, JSON.stringify({ f: hello?.features, p: hello?.profile?.hostFind }));
  const ok = await hostCmd(page, ['runAction', 'tools.find']);
  await page.evaluate(() => window.splitManager.toolbar.openFind());
  await page.evaluate(() => window.splitManager.toggleFind());
  await sleep(500);
  const sent = await page.evaluate(() => window.__hostMsgs.filter((m) => m.type === 'find').length);
  const v = await view(page);
  check('host find: runAction(tools.find), the page\'s openFind and ⌃⌥S each ask the host (find) and open nothing in the page',
    ok === true && sent === 3 && !v.form && !v.flags.find && !v.toolsOpen && !v.tray, JSON.stringify({ ok, sent, form: v.form, find: v.flags.find }));
  await ctx.close();
}

async function unhostedTouchPart(browser) {
  const { ctx, page, errors } = await newPage(browser, [390, 664], null);
  await page.evaluate(() => { const tb = window.splitManager.toolbar; if (!tb.toolsOpen) tb._toggleTools(); });
  await sleep(500);
  const btn = await page.evaluate(() => { const b = window.splitManager.toolbar.shadowRoot.querySelector('[data-tool="tools.saveBuffer"]'); const r = b?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
  if (btn) await page.touchscreen.tap(btn.x, btn.y);
  const v = await until(async () => { const x = await view(page); return x.form === 'save' ? x : null; }) || await view(page);
  check('touch, no host: the tray\'s save opens the form as its own surface, wholly on screen', !!btn && v.form === 'save' && insideArea(v.panel, v.area)
    && !(await page.evaluate(() => !!window.splitManager.toolbar.shadowRoot.querySelector('.save-menu'))), JSON.stringify({ btn, form: v.form, panel: v.panel }));
  check('touch, no host: … with a 44 px × on top', v.close && v.close.w >= 43.5 && v.closeOnTop);
  if (v.close) await page.touchscreen.tap(v.close.l + v.close.w / 2, v.close.t + v.close.h / 2);
  check('touch, no host: × closes it', !!(await until(async () => !(await view(page)).form && !(await view(page)).flags.save)));
  check('touch, no host: no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function desktopPart(browser) {
  const { ctx, page, errors } = await newPage(browser, [1400, 860], null, { touch: false });
  await page.evaluate(() => { const tb = window.splitManager.toolbar; if (!tb.toolsOpen) tb._toggleTools(); });
  await sleep(500);
  for (const [tool, sel] of [['tools.saveBuffer', '.save-menu:not(.hist)'], ['tools.transfer', '.save-menu:not(.hist)'], ['tools.split', '.split-menu']]) {
    await page.evaluate((t) => window.splitManager.toolbar.shadowRoot.querySelector(`[data-tool="${t}"]`)?.click(), tool);
    await sleep(500);
    const d = await page.evaluate((s) => {
      const sr = window.splitManager.toolbar.shadowRoot;
      const m = sr.querySelector(s), b = m?.closest('.save-wrap, .split-wrap')?.querySelector('button');
      const r = m?.getBoundingClientRect(), br = b?.getBoundingClientRect();
      return { menu: !!r && r.width > 0, under: !!r && !!br && r.top >= br.bottom - 1, tray: !!window.splitManager.toolbar.toolsOpen };
    }, sel);
    const v = await view(page);
    check(`desktop: the tray's ${tool} opens its dropdown under its button, in the toolbar, no surface`, d.menu && d.under && d.tray && !v.form, JSON.stringify({ ...d, form: v.form }));
    await page.evaluate((t) => window.splitManager.toolbar.shadowRoot.querySelector(`[data-tool="${t}"]`)?.click(), tool);
    await sleep(300);
  }
  // The scrollback settings (Terminal): a row in the mouse & text menu opens the form as a surface of its own.
  check('desktop: the tray has no scrollback button', !(await page.evaluate(() => !!window.splitManager.toolbar.shadowRoot.querySelector('[data-tool="tools.history"], button[aria-label="Scrollback buffer"]'))));
  await page.evaluate(() => window.splitManager.toolbar.shadowRoot.querySelector('.mouse-wrap .tbtn')?.click());
  await sleep(500);
  await page.evaluate(() => window.splitManager.toolbar.shadowRoot.querySelector('button[data-scrollback]')?.click());
  const hv = await until(async () => { const v = await view(page); return v.form === 'history' ? v : null; }, 6000);
  check('desktop: Terminal settings > Scrollback opens the form as a surface of its own', !!hv && !!hv.flags.history && hv.title === 'Scrollback', JSON.stringify(hv && { form: hv.form, title: hv.title }));
  await page.keyboard.press('Escape');
  check('desktop: Escape closes it', !!(await until(async () => !(await view(page)).form)));
  check('desktop: no pin/unpin button in the tray', !(await page.evaluate(() => !!window.splitManager.toolbar.shadowRoot.querySelector('button[aria-label="Pin or unpin the focused window"]'))));
  check('desktop: no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

(async () => {
  const browser = await ENGINE.launch();
  try {
    const only = process.env.ONLY;
    for (const cfg of CONFIGS.filter((c) => !only || c.name.includes(only))) await hostedSweep(browser, cfg);
    if (!only) {
      await submitPart(browser);
      await hostFindPart(browser);
      await unhostedTouchPart(browser);
      await desktopPart(browser);
    }
  } catch (e) {
    check('driver ran to the end', false, String(e && e.stack || e));
  }
  await browser.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
