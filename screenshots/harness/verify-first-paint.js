// Verification driver: the first paint (index.html's first-paint block, #ttg-loader).
//
// Every request for the page's code — its modules (/js/…), the bundled libraries (/vendor/), Tailwind and
// styles — is held until DELAY ms (default 3000) after the
// navigation starts, as on a slow phone link. Then, for three stored themes (none,
// so the default; classic, dark; linen, light):
//   - at 300 ms the page has PAINTED (first-paint entry), a screen pixel is the
//     theme's terminal background, and "Loading…" is on screen;
//   - at ~2.3 s the seconds have advanced and the phase line names the wait;
//   - once loaded the loader is gone, the terminal is painted, and the loader went
//     only after the terminal had text (recorded at the moment it left);
//   - a reload shows the loader again (the app's reload() path).
// Then a module that 404s: the failure text shows and the loader stays.
// MEASURE=1 just prints the timings (navigation → first paint and its colour,
// → terminal painted), for a before/after comparison on any build.
// Expected colours come from term-theme.js itself.
//
// Run exactly like run.sh does, with DRIVER=verify-first-paint.js.
// Screenshots: screenshots/first-paint-<theme>.png.
const { chromium } = require('playwright');
const zlib = require('zlib');

const URL = 'http://localhost:8090/';
const DELAY = Number(process.env.DELAY || 3000);
const MEASURE = process.env.MEASURE === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();

const HELD = /\/js\/|\/vendor\/|cdn\.tailwindcss\.com/;

// The first pixel of a PNG screenshot (filter bytes do not change pixel 0 of row 0).
function firstPixel(png) {
  let o = 8; const idat = [];
  let colorType = 2;
  while (o < png.length) {
    const len = png.readUInt32BE(o); const type = png.toString('ascii', o + 4, o + 8);
    if (type === 'IHDR') colorType = png[o + 8 + 9];
    if (type === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  void colorType;
  return '#' + [raw[1], raw[2], raw[3]].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// In every page: record when the loader leaves and whether the terminal had text then,
// and the page's own paint timings.
const INIT = () => {
  window.__fp = { removedAt: null, termTextAtRemoval: null };
  new MutationObserver((recs) => {
    for (const r of recs) for (const n of r.removedNodes) {
      if (n.id === 'ttg-loader') {
        window.__fp.removedAt = performance.now();
        const rows = document.querySelector('.xterm-rows');
        window.__fp.termTextAtRemoval = rows ? rows.textContent.trim().length : 0;
      }
    }
  }).observe(document, { childList: true, subtree: true });
};

const sample = () => {
  const l = document.getElementById('ttg-loader');
  const fp = performance.getEntriesByName('first-paint')[0];
  const fcp = performance.getEntriesByName('first-contentful-paint')[0];
  const rect = l && l.getBoundingClientRect();
  return {
    t: performance.now(),
    firstPaint: fp ? fp.startTime : null,
    fcp: fcp ? fcp.startTime : null,
    loader: !!l,
    loaderVisible: !!(l && rect.width > 0 && getComputedStyle(l).opacity !== '0'),
    main: l ? l.querySelector('.ttg-loader-main').textContent : '',
    phase: l ? l.querySelector('.ttg-loader-phase').textContent : '',
    error: l ? l.querySelector('.ttg-loader-error').textContent : '',
    htmlBg: getComputedStyle(document.documentElement).backgroundColor,
    bodyBg: document.body ? getComputedStyle(document.body).backgroundColor : null,
  };
};
const termText = () => { const r = document.querySelector('.xterm-rows'); return r ? r.textContent.trim().length : 0; };

// Through CDP rather than page.screenshot, which waits for the page's fonts and so
// for the very requests this driver holds back.
async function pixel(page) {
  try {
    page.__cdp ||= await page.context().newCDPSession(page);
    const shot = page.__cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 450, y: 520, width: 2, height: 2, scale: 1 } });
    const r = await Promise.race([shot, sleep(1500).then(() => null)]);
    if (!r) return 'none (no frame within 1.5 s)';
    // Low in the middle: under the loader's text, in the terminal once it is painted.
    return firstPixel(Buffer.from(r.data, 'base64'));
  } catch (e) { return `none (${e.message.split('\n')[0].slice(0, 60)})`; }
}

async function untilPageTime(page, ms) {
  for (;;) {
    const t = await page.evaluate(() => performance.now()).catch(() => 0);
    if (t >= ms) return;
    await sleep(Math.min(50, ms - t));
  }
}

async function navigate(page, how) {
  let release;
  const gate = new Promise((r) => { release = r; });
  page.__gate = gate;
  setTimeout(release, DELAY);
  if (how === 'reload') await page.reload({ waitUntil: 'commit' });
  else await page.goto(URL, { waitUntil: 'commit' });
}

async function newPage(browser, stored, { failModule = false } = {}) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 900, height: 600 } });
  await ctx.addInitScript(({ stored }) => {
    try {
      // The three look values (term-theme.js): a light theme is the light pick under Always light.
      for (const k of ['tmuxtogo-theme', 'tmuxtogo-appearance', 'tmuxtogo-theme-dark', 'tmuxtogo-theme-light']) localStorage.removeItem(k);
      if (stored) {
        const light = ['light', 'cream', 'linen', 'parchment'].includes(stored);
        localStorage.setItem('tmuxtogo-appearance', light ? 'light' : 'dark');
        localStorage.setItem(light ? 'tmuxtogo-theme-light' : 'tmuxtogo-theme-dark', stored);
      }
    } catch (e) {}
  }, { stored });
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  await page.route(HELD, async (route) => {
    await page.__gate;
    if (failModule && /\/js\/split-manager\.js/.test(route.request().url())) return route.fulfill({ status: 404, body: 'not found' });
    return route.continue();
  });
  return { ctx, page };
}

async function waitTerminal(page, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await page.evaluate(() => ({ loader: !!document.getElementById('ttg-loader'), text: (document.querySelector('.xterm-rows')?.textContent || '').trim().length, painted: performance.now() }));
    if (!s.loader && s.text > 0) return s;
    await sleep(100);
  }
  return null;
}

// MEASURE=throttle: no held requests; the whole network slowed (CDP: 300 ms latency,
// 1.5 Mbit/s down) instead, and what the screen shows sampled every ~150 ms until the
// terminal has text: a timeline of colour periods per stored theme.
async function timeline(browser, stored) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 900, height: 600 } });
  await ctx.addInitScript(({ stored }) => {
    try {
      // The three look values (term-theme.js): a light theme is the light pick under Always light.
      for (const k of ['tmuxtogo-theme', 'tmuxtogo-appearance', 'tmuxtogo-theme-dark', 'tmuxtogo-theme-light']) localStorage.removeItem(k);
      if (stored) {
        const light = ['light', 'cream', 'linen', 'parchment'].includes(stored);
        localStorage.setItem('tmuxtogo-appearance', light ? 'light' : 'dark');
        localStorage.setItem(light ? 'tmuxtogo-theme-light' : 'tmuxtogo-theme-dark', stored);
      }
    } catch (e) {}
  }, { stored });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 300, downloadThroughput: 1.5e6 / 8, uploadThroughput: 0.75e6 / 8 });
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'commit' });
  const periods = [];
  for (;;) {
    const px = await pixel(page);
    const st = await page.evaluate(() => ({ loader: !!document.getElementById('ttg-loader'), text: (document.querySelector('.xterm-rows')?.textContent || '').trim().length, main: document.querySelector('.ttg-loader-main')?.textContent || '' })).catch(() => ({}));
    const t = Date.now() - t0;
    const key = `${px.startsWith('none') ? 'no paint' : px}${st.loader ? ' loader' : ''}${st.text ? ' terminal' : ''}`;
    if (!periods.length || periods[periods.length - 1].key !== key) periods.push({ key, from: t });
    if (st.text && !st.loader) break;
    if (t > 60000) { periods.push({ key: 'timed out', from: t }); break; }
    await sleep(100);
  }
  await ctx.close();
  return periods.map((p) => `${p.from} ms: ${p.key}`).join(' | ');
}

(async () => {
  const { THEMES, THEME_DEFAULT } = await import('/src/resources/js/term-theme.js');
  const browser = await chromium.launch();
  if (process.env.MEASURE === 'throttle') {
    for (const stored of [null, 'classic', 'linen']) {
      console.log(`TIMELINE ${stored || 'none'} (theme ${THEMES[stored || THEME_DEFAULT].xterm.background}): ${await timeline(browser, stored)}`);
    }
    await browser.close();
    process.exit(0);
  }
  const cases = [['none', null], ['classic', 'classic'], ['linen', 'linen']];
  for (const [label, stored] of cases) {
    const want = THEMES[stored || THEME_DEFAULT].xterm.background;
    const { ctx, page } = await newPage(browser, stored);
    await navigate(page);
    await untilPageTime(page, 300);
    const s1 = await page.evaluate(sample);
    const px = await pixel(page);
    if (label === 'classic' || label === 'linen') await page.screenshot({ path: `/src/screenshots/first-paint-${label}.png` }).catch(() => {});
    await untilPageTime(page, 2300);
    const s2 = await page.evaluate(sample);
    if (MEASURE) {
      // Just after the held requests are let go: what the first frame shows.
      await untilPageTime(page, DELAY + 120);
      const s3 = await page.evaluate(sample);
      console.log(`MEASURE ${label}: at ${Math.round(s3.t)} ms pixel ${await pixel(page)}, body ${s3.bodyBg}, terminal text ${await page.evaluate(termText)}`);
    }
    const done = await waitTerminal(page);
    const fp = await page.evaluate(() => window.__fp);
    const termAt = fp.removedAt;
    console.log(`MEASURE ${label}: first paint ${s1.firstPaint == null ? 'not yet at 300 ms' : Math.round(s1.firstPaint) + ' ms'}, pixel at 300 ms ${px} (theme ${want}), html ${s1.htmlBg}, body ${s1.bodyBg}; loader left at ${termAt == null ? '-' : Math.round(termAt) + ' ms'}`);
    if (MEASURE) {
      // Without a loader: when did the terminal get text?
      const t = await page.evaluate(() => performance.now());
      console.log(`MEASURE ${label}: terminal painted by ${done ? Math.round(t) + ' ms (polled)' : 'never'}; paint entries ${JSON.stringify(await page.evaluate(() => performance.getEntriesByType('paint').map((e) => [e.name, Math.round(e.startTime)])))}`);
      await ctx.close();
      continue;
    }
    check(`${label}: painted by 300 ms`, s1.firstPaint != null && s1.firstPaint <= 300, `first-paint ${s1.firstPaint}`);
    check(`${label}: the screen at 300 ms is the theme's background ${want}`, px === want, `pixel ${px}`);
    check(`${label}: "Loading…" is on screen at 300 ms`, s1.loaderVisible && /^Loading…/.test(s1.main), JSON.stringify(s1.main));
    const sec = (t) => Number((t.match(/(\d+) s$/) || [0, 0])[1]);
    check(`${label}: the seconds advance`, sec(s2.main) >= 2 && sec(s2.main) > sec(s1.main), `${JSON.stringify(s1.main)} → ${JSON.stringify(s2.main)}`);
    check(`${label}: the phase line names the wait after 2 s`, /…$/.test(s2.phase) && s2.phase.length > 3, JSON.stringify(s2.phase));
    check(`${label}: after load the loader is gone and the terminal painted`, !!done);
    check(`${label}: the loader left only once the terminal had text`, fp.termTextAtRemoval > 0, `text at removal ${fp.termTextAtRemoval}`);
    const after = await page.evaluate(() => getComputedStyle(document.querySelector('.xterm')).backgroundColor);
    const rgb = (h) => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
    check(`${label}: the terminal underneath is the same colour`, after === rgb(want), after);
    if (label === 'linen') {
      await navigate(page, 'reload');
      await untilPageTime(page, 300);
      const r = await page.evaluate(sample);
      const rpx = await pixel(page);
      check('reload: the loader shows again, in the theme', r.loaderVisible && rpx === want, `${JSON.stringify(r.main)} pixel ${rpx}`);
      check('reload: and goes once the terminal is painted', !!(await waitTerminal(page)));
    }
    await ctx.close();
  }
  if (!MEASURE) {
    const { ctx, page } = await newPage(browser, 'soft', { failModule: true });
    await navigate(page);
    await sleep(DELAY + 4000);
    const s = await page.evaluate(sample);
    await page.screenshot({ path: '/src/screenshots/first-paint-failed.png' }).catch(() => {});
    check('a module that 404s: the failure is shown', s.loader && /did not load/.test(s.error), JSON.stringify(s.error));
    check('a module that 404s: the clock keeps going (not frozen)', /\d+ s$/.test(s.main), JSON.stringify(s.main));
    await ctx.close();

    // A native host's handler: the `loading` message arrives once the loader is on
    // screen, well before the page's code (held) — with the theme's colours.
    const h = await newPage(browser, 'linen');
    await h.page.addInitScript(() => {
      window.__hostMsgs = [];
      window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push({ at: performance.now(), m: JSON.parse(JSON.stringify(m)) }) } } };
    });
    await navigate(h.page);
    await untilPageTime(h.page, 400);
    const early = await h.page.evaluate(() => window.__hostMsgs);
    check('hosted: `loading` arrives before 400 ms with the theme colours, first of all messages',
      early.length === 1 && early[0].m.type === 'loading' && early[0].m.background === THEMES.linen.xterm.background && early[0].at < 400,
      JSON.stringify(early));
    await waitTerminal(h.page);
    const later = await h.page.evaluate(() => window.__hostMsgs.map((x) => x.m.type));
    check('hosted: exactly one `loading`, then hello', later.filter((t) => t === 'loading').length === 1 && later.includes('hello'), JSON.stringify(later.slice(0, 4)));
    const readyMsgs = await h.page.evaluate(() => window.__hostMsgs.filter((x) => x.m.type === 'ready'));
    check('hosted: exactly one `ready`, after `loading`, once the terminal has text and the loader has gone',
      readyMsgs.length === 1 && later.indexOf('ready') > later.indexOf('loading') && typeof readyMsgs[0].m.t === 'number', JSON.stringify(readyMsgs));
    // `ready` times the connect for the app's connection log: the page's steps in order, each
    // once, ending at `drawn` (the moment it was sent).
    const st = readyMsgs[0]?.m.steps || [];
    const names = st.map((x) => x[0]);
    const want = ['index', 'page code', 'socket opening', 'socket open', 'first layout', 'first output', 'drawn'];
    check('hosted: `ready` carries the connect\'s steps in order, each once, ending at `drawn`',
      want.every((n) => names.includes(n)) && new Set(names).size === names.length &&
      st.every((x, i) => typeof x[1] === 'number' && (i === 0 || x[1] >= st[i - 1][1])) &&
      names[names.length - 1] === 'drawn' && st[st.length - 1][1] <= readyMsgs[0].m.t &&
      names.indexOf('socket open') < names.indexOf('first layout') && names.indexOf('first layout') < names.indexOf('first output'),
      JSON.stringify(st));
    const afterReady = await h.page.evaluate(() => ({ loader: !!document.getElementById('ttg-loader'), text: (document.querySelector('.xterm-rows')?.textContent || '').trim().length }));
    check('hosted: when `ready` came the terminal was drawn (loader leaves in the same moment)', afterReady.text > 0, JSON.stringify(afterReady));
    await h.ctx.close();

    // The server closes every socket (refused attach): the loader says so and steps
    // aside, so the page's own lost-connection state (the toolbar's link) shows.
    const w = await newPage(browser, 'linen');
    await w.page.addInitScript(() => {
      window.__hostMsgs = [];
      window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m.type) } } };
    });
    await w.page.routeWebSocket(/\/ws$/, (ws) => { setTimeout(() => ws.close({ code: 1011, reason: 'refused' }), 50); });
    await navigate(w.page);
    await sleep(DELAY + 3000);
    const ws = await w.page.evaluate(() => {
      const l = document.getElementById('ttg-loader');
      const bar = document.querySelector('tmuxtogo-toolbar')?.getBoundingClientRect();
      const hit = bar && document.elementFromPoint(bar.left + 20, bar.top + bar.height / 2);
      return { loader: !!l, aside: !!l?.classList.contains('ttg-loader-aside'), error: l?.querySelector('.ttg-loader-error').textContent || '', main: l?.querySelector('.ttg-loader-main').textContent || '', toolbarShows: !!hit && hit.tagName === 'TMUXTOGO-TOOLBAR' };
    });
    await w.page.screenshot({ path: '/src/screenshots/first-paint-socket.png' }).catch(() => {});
    check('socket closed: the loader says so', ws.loader && /Reconnecting — attempt \d+ of \d+/.test(ws.error), JSON.stringify(ws.error));
    check('socket closed: it steps aside and the toolbar (link state) shows', ws.aside && ws.toolbarShows, JSON.stringify(ws));
    check('socket closed: no `ready` (nothing was drawn)', !(await w.page.evaluate(() => window.__hostMsgs)).includes('ready'));
    await w.ctx.close();
  }
  await browser.close();
  console.log(failed ? `FAILED ${failed}` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
