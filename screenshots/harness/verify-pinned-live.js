// Verification driver (webtmux item 137): a pinned window's tile shows what is being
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
  const b = document.querySelector('webtmux-pip')._terms.get(id)?.term?.buffer?.active; let s = '';
  if (b) for (let i = 0; i < b.length; i++) s += b.getLine(i)?.translateToString(true) || '';
  return s;
}, id);
async function seen(page, id, text) {
  try {
    await page.waitForFunction(({ id, text }) => {
      const b = document.querySelector('webtmux-pip')._terms.get(id)?.term?.buffer?.active; let s = '';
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
          const pip = document.querySelector('webtmux-pip');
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
      const pip = document.querySelector('webtmux-pip');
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
  await browser.close();
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad ? `${bad} FAILED` : 'ALL PASS');
  process.exit(bad ? 1 : 0);
})();
