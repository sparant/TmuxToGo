// Reconnect stall: sockets closed, reopened, and closed again seconds later (two tunnel
// kills 5 s apart) must end with every unit open, no connecting/retrying text left, and
// the host bridge's link live only when every unit is open. Also: a socket that dies
// before the server's SetReconnect arrived still retries, and the bridge `reconnect`
// command retries a unit in a pending backoff at once.
const { chromium } = require('playwright');
const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' - ' + detail : ''}`);
}
let page;
const units = (fn, a) => page.evaluate(([f, x]) => eval(f)(window.splitManager.units, x), [fn.toString(), a]);
async function waitFor(pred, ms = 15000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await pred()) return true; await sleep(250); }
  return false;
}
const allOpen = () => units((us) => us.every((u) => u.ws && u.ws.readyState === 1));
const bridgeLink = () => page.evaluate(async () => {
  const m = await import(TTG_ASSETS + 'js/host-bridge.js');
  const s = m.readState(window.splitManager);
  return { link: s.link, reconnecting: s.reconnecting };
});
const loaderText = () => page.evaluate(() => {
  const l = document.getElementById('ttg-loader');
  return l ? l.textContent : '';
});

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1200, height: 800 } });
  page = await ctx.newPage();
  await page.goto(URL);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout, null, { timeout: 20000 });
  await units((us) => { for (const u of us) u.reconnectInterval = 1; });
  check('start: all open', await allOpen());

  // 1. close all, let them reopen, close again ~4 s later.
  await units((us) => { for (const u of us) u.ws.close(); });
  check('first drop: link not live while closed', (await bridgeLink()).link !== 'live');
  check('first drop: reopened', await waitFor(allOpen));
  await sleep(4000);
  await units((us) => { for (const u of us) u.ws.close(); });
  check('second drop: reopened', await waitFor(allOpen));
  await sleep(1500);
  const b = await bridgeLink();
  check('after: bridge live', b.link === 'live' && !b.reconnecting, JSON.stringify(b));
  check('after: no retry timers', await units((us) => us.every((u) => !u._reconnectTimer)));
  check('after: no loading text', !/Retrying|Connecting/.test(await loaderText()), await loaderText());

  // 2. socket dies before SetReconnect arrived: still retries.
  await units((us) => { for (const u of us) { u.reconnectInterval = null; u.ws.close(); } });
  check('unknown interval: reopened', await waitFor(allOpen, 20000));

  // 3. bridge reconnect command cancels a pending backoff.
  await units((us) => { for (const u of us) { u.reconnectInterval = 60; u.ws.close(); } });
  await sleep(500);
  const mid = await bridgeLink();
  check('closed with backoff: link lost, reconnecting', mid.link === 'lost' && mid.reconnecting, JSON.stringify(mid));
  await page.evaluate(() => window.splitManager.reconnectAll());
  check('reconnect command: reopened at once', await waitFor(allOpen, 5000));
  await units((us) => { for (const u of us) u.reconnectInterval = 1; });

  // 4. every unit open => live.
  await sleep(1500);
  check('end: bridge live', (await bridgeLink()).link === 'live');
  await browser.close();
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
