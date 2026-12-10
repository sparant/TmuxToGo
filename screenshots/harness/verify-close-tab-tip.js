// Verification driver: the × on a recents tab names ⌃⌥D only on the CURRENT window's
// tab — the shortcut removes the window you are on, so another tab's × must not
// claim it — and ⌃⌥D really does take that tab off the strip.
//
// Run exactly like run.sh does, with DRIVER=verify-close-tab-tip.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

// Hover the × of the tab at index i (shown on hover of the tab) and read the hint.
async function closeTip(i) {
  const r = await page.evaluate((k) => document.querySelector('tmuxtogo-toolbar').shadowRoot
    .querySelectorAll('.tab')[k].getBoundingClientRect().toJSON(), i);
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 3 });
  await sleep(300);
  const c = await page.evaluate((k) => document.querySelector('tmuxtogo-toolbar').shadowRoot
    .querySelectorAll('.tab')[k].querySelector('.close').getBoundingClientRect().toJSON(), i);
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 3 });
  await sleep(1500);
  return page.evaluate(() => {
    const t = [...document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('*')]
      .find((el) => el.textContent.startsWith('Remove this tab from Recent'));
    return t ? t.textContent : '';
  });
}
const tabs = () => page.evaluate(() => [...document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelectorAll('.tab')]
  .map((t) => ({ name: t.querySelector('.wname')?.textContent.trim(), active: t.classList.contains('active') })));

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, httpCredentials: { username: 'wt', password: 'wt' } });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  const ids = await mgr((m) => (m.focusedUnit.layout?.windows || []).map((w) => w.id));
  for (const id of ids.slice(0, 4)) { await mgr((m, i) => m.goToWindow(i, ''), id); await sleep(1100); }
  let t = await tabs();
  const ai = t.findIndex((x) => x.active);
  const oi = t.findIndex((x) => !x.active);
  check('setup: a current tab and another tab', ai >= 0 && oi >= 0, JSON.stringify(t));

  const onActive = await closeTip(ai);
  check('× on the current tab names the shortcut', /Shortcut: .*D$/.test(onActive) && onActive.includes('keeps running'), JSON.stringify(onActive));
  const onOther = await closeTip(oi);
  check('× on another tab does not', onOther.startsWith('Remove this tab') && !onOther.includes('Shortcut'), JSON.stringify(onOther));

  await page.mouse.move(700, 600); await sleep(800);
  const gone = t[ai].name;
  await page.keyboard.press('Control+Alt+d'); await sleep(1500);
  t = await tabs();
  check('⌃⌥D takes the current window off the strip', !t.some((x) => x.name === gone), `${gone} / ${JSON.stringify(t)}`);

  await browser.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
