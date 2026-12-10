// Verification driver (tmuxtogo item 137): a pinned window's tile shows what is being
// typed into the window — in the MOUNTED docked bar and in a floating corner pin, on a
// desktop profile and a phone (touch) profile, whether the pinned window is the one the
// focused pane shows or another one. Waits on state (the tile's xterm buffer), no fixed
// sleeps in the assertions. Run like run.sh does, with DRIVER=verify-pinned-live.js.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const T = (a) => execSync(`tmux -S /tmp/wt.sock ${a}`).toString().trim();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const PROFILES = {
  desktop: { viewport: { width: 1400, height: 900 } },
  phone: { viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const tileText = (page, id) => page.evaluate((id) => {
  const b = document.querySelector('tmuxtogo-pip')._terms.get(id)?.term?.buffer?.active; let s = '';
  if (b) for (let i = 0; i < b.length; i++) s += b.getLine(i)?.translateToString(true) || '';
  return s;
}, id);
// What the tile has actually RENDERED (xterm's DOM rows), not just its buffer: xterm pauses
// its renderer while it thinks the terminal is out of the viewport, and then the buffer
// keeps moving under a tile that looks frozen.
const tileShown = (page, id, text) => page.evaluate(({ id, text }) => {
  const pip = document.querySelector('tmuxtogo-pip');
  const rec = pip._terms.get(id);
  return !!rec && (rec.screen.querySelector('.xterm-rows')?.textContent || '').includes(text);
}, { id, text });
async function seen(page, id, text) {
  try {
    await page.waitForFunction(({ id, text }) => {
      const rec = document.querySelector('tmuxtogo-pip')._terms.get(id);
      return !!rec && (rec.screen.querySelector('.xterm-rows')?.textContent || '').includes(text);
    }, { id, text }, { timeout: 12000, polling: 100 });
    return true;
  } catch (e) { return false; }
}
async function seenBuffer(page, id, text) {
  try {
    await page.waitForFunction(({ id, text }) => {
      const b = document.querySelector('tmuxtogo-pip')._terms.get(id)?.term?.buffer?.active; let s = '';
      if (b) for (let i = 0; i < b.length; i++) s += b.getLine(i)?.translateToString(true) || '';
      return s.includes(text);
    }, { id, text }, { timeout: 12000, polling: 100 });
    return true;
  } catch (e) { return false; }
}
(async () => {
  const browser = await chromium.launch();
  const pinned = T(`new-window -d -P -F '#{window_id}' -t dev: -n pinlive 'bash --norc'`);
  const other = T(`new-window -d -P -F '#{window_id}' -t dev: -n pinother 'bash --norc'`);
  let n = 0;
  for (const [pname, opts] of Object.entries(PROFILES)) {
    const ctx = await browser.newContext({ ...opts, httpCredentials: { username: 'wt', password: 'wt' } });
    const page = await ctx.newPage();
    await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
    for (const slot of ['bar', 'tl']) {
      for (const shown of ['pinned', 'other']) {
        T(`select-window -t ${shown === 'pinned' ? pinned : other}`);
        await page.evaluate(({ id, slot }) => {
          const pip = document.querySelector('tmuxtogo-pip');
          for (const w of [...pip._wins]) pip.removeWindow(w.windowId);
          pip.addWindow(id, { index: 99, name: 'pinlive', session: 'dev' }, slot);
        }, { id: pinned, slot });
        const label = `${pname} ${slot === 'bar' ? 'docked bar' : 'floating pin'}, pinned window ${shown === 'pinned' ? 'shown' : 'not shown'}`;
        let ok = true; let last = '';
        for (let k = 0; k < 3; k++) {
          const mark = `LIVE${++n}x${Date.now() % 100000}`;
          T(`send-keys -t ${pinned} -l 'echo ${mark}'`);
          if (!(await seen(page, pinned, mark))) { ok = false; last = (await tileText(page, pinned)).slice(-60); break; }
        }
        check(label, ok, ok ? '' : `tile stuck at: ${last}`);
        T(`send-keys -t ${pinned} C-u`);
      }
    }
    await ctx.close();
  }
  // Desktop, mounted docked bar: after the tab is hidden and shown again, and after the
  // websocket drops and reconnects, the tiles still follow what is typed.
  {
    const ctx = await browser.newContext({ ...PROFILES.desktop, httpCredentials: { username: 'wt', password: 'wt' } });
    const page = await ctx.newPage();
    await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
    await page.evaluate((id) => {
      const pip = document.querySelector('tmuxtogo-pip');
      for (const w of [...pip._wins]) pip.removeWindow(w.windowId);
      pip.addWindow(id, { index: 99, name: 'pinlive', session: 'dev' });
    }, pinned);
    const typeAndSee = async (label) => {
      const mark = `LIVE${++n}y${Date.now() % 100000}`;
      T(`send-keys -t ${pinned} -l 'echo ${mark}'`);
      check(label, await seen(page, pinned, mark));
    };
    await typeAndSee('desktop docked bar, before hide');
    const vis = (v) => page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }, v);
    await vis('hidden');
    T(`send-keys -t ${pinned} -l 'x'`);
    await vis('visible');
    await typeAndSee('desktop docked bar, after tab hidden then visible');
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => { for (const u of window.splitManager.units) { try { u.ws.close(); } catch (e) {} } });
      await page.waitForFunction(() => window.splitManager.units.some((u) => u.isConnected()), null, { timeout: 60000 });
      await typeAndSee(`desktop docked bar, after websocket drop and reconnect #${i + 1}`);
    }
    await ctx.close();
  }
  // Two clients on one server. The desktop keeps the mounted docked bar open the whole
  // time; a phone client connects, edits the shared pinned set (hide/show, unpin, pin,
  // move to a corner and back, reorder) and disconnects. Every remote push re-applies the
  // set on the desktop; its tiles must keep following what is typed into every pinned
  // window after each step.
  {
    const third = T(`new-window -d -P -F '#{window_id}' -t dev: -n pinthird 'bash --norc'`);
    const dctx = await browser.newContext({ ...PROFILES.desktop, httpCredentials: { username: 'wt', password: 'wt' } });
    const desk = await dctx.newPage();
    await desk.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
    await desk.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
    await desk.evaluate(({ a, b }) => {
      const pip = document.querySelector('tmuxtogo-pip');
      for (const w of [...pip._wins]) pip.removeWindow(w.windowId);
      pip.addWindow(a, { index: 98, name: 'pinlive', session: 'dev' });
      pip.addWindow(b, { index: 99, name: 'pinother', session: 'dev' });
    }, { a: pinned, b: other });
    const both = async (label) => {
      for (const id of [pinned, other, third]) {
        if (!(await desk.evaluate((id) => { const p = document.querySelector('tmuxtogo-pip'); return p._has(id) && p._drawn; }, id))) continue;
        const mark = `LIVE${++n}z${Date.now() % 100000}`;
        T(`send-keys -t ${id} -l 'echo ${mark}'`);
        const ok = await seen(desk, id, mark);
        check(`${label} [${id}]`, ok, ok ? '' : `tile stuck at: ${(await tileText(desk, id)).slice(-60)}`);
      }
    };
    await both('two clients: desktop before phone connects');
    const pctx = await browser.newContext({ ...PROFILES.phone, httpCredentials: { username: 'wt', password: 'wt' } });
    const ph = await pctx.newPage();
    await ph.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
    await ph.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
    await both('two clients: phone connected');
    const steps = [
      ['phone hides the bar', (id) => { const p = document.querySelector('tmuxtogo-pip'); p.setHidden(true); }],
      ['phone shows the bar', () => { document.querySelector('tmuxtogo-pip').setHidden(false); }],
      ['phone unpins one', ({ b }) => { document.querySelector('tmuxtogo-pip').removeWindow(b); }],
      ['phone pins it again in a corner', ({ b }) => { document.querySelector('tmuxtogo-pip').addWindow(b, { index: 99, name: 'pinother', session: 'dev' }, 'tl'); }],
      ['phone moves it back to the bar', ({ b }) => { document.querySelector('tmuxtogo-pip').setSlot(b, 'bar'); }],
      ['phone pins a third window', ({ c }) => { document.querySelector('tmuxtogo-pip').addWindow(c, { index: 100, name: 'pinthird', session: 'dev' }); }],
      ['phone unpins all and pins one', ({ a, c }) => { const p = document.querySelector('tmuxtogo-pip'); for (const w of [...p._wins]) p.removeWindow(w.windowId); p.addWindow(a, { index: 98, name: 'pinlive', session: 'dev' }); }],
    ];
    for (const [label, fn] of steps) {
      await ph.evaluate(fn, { a: pinned, b: other, c: third });
      // let the push reach the desktop (no restoring: its tiles must follow on their own)
      await desk.waitForTimeout(1500);
      await both(`two clients: ${label}`);
    }
    await pctx.close();
    await both('two clients: phone disconnected');
    await dctx.close();
  }
  // A tab that is frozen / backgrounded for a while (screen lock) while the window keeps
  // printing, then comes back: the tile follows again without being poked.
  {
    const ctx = await browser.newContext({ ...PROFILES.desktop, httpCredentials: { username: 'wt', password: 'wt' } });
    const page = await ctx.newPage();
    await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
    await page.evaluate((id) => {
      const pip = document.querySelector('tmuxtogo-pip');
      for (const w of [...pip._wins]) pip.removeWindow(w.windowId);
      pip.addWindow(id, { index: 99, name: 'pinlive', session: 'dev' });
    }, pinned);
    const cdp = await ctx.newCDPSession(page);
    const typeAndSee2 = async (label) => {
      const mark = `LIVE${++n}f${Date.now() % 100000}`;
      T(`send-keys -t ${pinned} -l 'echo ${mark}'`);
      check(label, await seen(page, pinned, mark));
    };
    await typeAndSee2('frozen tab, before');
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    for (let i = 0; i < 3; i++) T(`send-keys -t ${pinned} -l 'while frozen ${i}'`);
    await new Promise((r) => setTimeout(r, 4000));
    await cdp.send('Page.setWebLifecycleState', { state: 'active' });
    await typeAndSee2('frozen tab, after it is active again');
    const other2 = await ctx.newPage();
    await other2.goto('about:blank');
    await other2.bringToFront();
    const vs = await page.evaluate(() => document.visibilityState);
    console.log('visibilityState with another tab in front:', vs);
    T(`send-keys -t ${pinned} -l 'behind'`);
    await new Promise((r) => setTimeout(r, 5000));
    await page.bringToFront();
    await typeAndSee2('another tab in front for a while, then back');
    await ctx.close();
  }
  // xterm applies writes from its own queue, and a write callback that throws leaves the
  // queue stuck for good: later writes are accepted and never shown. The tile then freezes
  // while the hover preview (another terminal) stays live, until the bar is hidden and
  // shown again (which rebuilds the terminals). Two ways to get there: the tile's own
  // crop step throwing, and anything else leaving the queue stuck.
  {
    const ctx = await browser.newContext({ ...PROFILES.desktop, httpCredentials: { username: 'wt', password: 'wt' } });
    const page = await ctx.newPage();
    await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
    await page.evaluate((id) => {
      const pip = document.querySelector('tmuxtogo-pip');
      for (const w of [...pip._wins]) pip.removeWindow(w.windowId);
      pip.addWindow(id, { index: 99, name: 'pinlive', session: 'dev' });
    }, pinned);
    const typeAndSee3 = async (label) => {
      const mark = `LIVE${++n}w${Date.now() % 100000}`;
      T(`send-keys -t ${pinned} -l 'echo ${mark}'`);
      check(label, await seen(page, pinned, mark));
    };
    await typeAndSee3('wedge: before');
    await page.evaluate(() => {
      const pip = document.querySelector('tmuxtogo-pip');
      const orig = pip._recrop.bind(pip);
      let left = 1;
      pip._recrop = (id) => { if (left-- > 0) throw new Error('crop failed (test)'); return orig(id); };
    });
    await typeAndSee3('wedge: after the crop step threw once');
    await typeAndSee3('wedge: and again');
    await page.evaluate((id) => {
      const rec = document.querySelector('tmuxtogo-pip')._terms.get(id);
      rec.term.write('x', () => { throw new Error('stuck queue (test)'); });
    }, pinned);
    await typeAndSee3('wedge: after the write queue was left stuck');
    await typeAndSee3('wedge: and again after that');
    await ctx.close();
  }
  // The same wedge in an Exposé tile (and the thumbnails of the other windows with it).
  {
    const ctx = await browser.newContext({ ...PROFILES.desktop, httpCredentials: { username: 'wt', password: 'wt' } });
    const page = await ctx.newPage();
    await page.goto('http://localhost:8090/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
    await page.evaluate(() => window.splitManager.expose.openOverlay());
    const exposeSeen = async (text) => {
      try {
        await page.waitForFunction(({ id, text }) => {
          const rec = window.splitManager.expose._tiles.find((t) => t.entry && t.entry.windowId === id && t.term);
          const b = rec?.term?.buffer?.active; let s = '';
          if (b) for (let i = 0; i < b.length; i++) s += b.getLine(i)?.translateToString(true) || '';
          return s.includes(text);
        }, { id: pinned, text }, { timeout: 15000, polling: 100 });
        return true;
      } catch (e) { return false; }
    };
    const typeAndSeeX = async (label) => {
      const mark = `LIVE${++n}e${Date.now() % 100000}`;
      T(`send-keys -t ${pinned} -l 'echo ${mark}'`);
      check(label, await exposeSeen(mark));
    };
    await typeAndSeeX('exposé tile: before');
    await page.evaluate((id) => {
      const rec = window.splitManager.expose._tiles.find((t) => t.entry && t.entry.windowId === id && t.term);
      rec.term.write('x', () => { throw new Error('stuck queue (test)'); });
    }, pinned);
    await typeAndSeeX('exposé tile: after the write queue was left stuck');
    await typeAndSeeX('exposé tile: and again after that');
    await ctx.close();
  }
  await browser.close();
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad ? `${bad} FAILED` : 'ALL PASS');
  process.exit(bad ? 1 : 0);
})();
