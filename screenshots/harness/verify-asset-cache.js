// Verification driver: a second load of the page fetches none of its files again, and asks
// for no password again (user, 2026-12-20: "why does 'Starting TmuxToGo' take almost 10 s").
//
// THE COST. Every connect from the phone loaded the page's ~200 modules anew (every file was
// no-store) through the SSH tunnel, each behind its own Basic challenge round trip (iOS's web
// view answers a challenge per request): 8.4 s of a 15 s connect on cellular. Now the files
// are served under the build's own path (b/<id>/, server/assets.go) and kept for good, and a
// browser that answered Basic once carries a sign-in cookie.
//
// What is checked, in Chromium and in WebKit (the phone's engine), from the server's own
// request log (/tmp/tmuxtogo.log, run.sh): the first load fetches the build's files (the
// check is not blind); a second load in the same browser fetches none of them, nothing from
// the old uncached paths, nor config.js / auth_token.js (inline in the index), and is answered
// without a single 401; the terminal draws, signed in (the desktop browser's login still works).
const { chromium, webkit } = require('playwright');
const { readFileSync } = require('fs');

const URL = 'http://localhost:8090/';
const LOG = '/tmp/tmuxtogo.log';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const logLines = () => readFileSync(LOG, 'utf8').split('\n');
const gets = (lines, re) => lines.filter((l) => / GET /.test(l) && re.test(l));

async function loadOnce(page) {
  await page.goto(URL);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout, null, { timeout: 20000 });
  await sleep(1500); // the page's own late imports (dynamic import of opt-in modules)
}

async function run(name, engine) {
  const browser = await engine.launch();
  // WebKit, the phone's engine, answers the challenge as the app does (httpCredentials), so its
  // second load shows the sign-in cookie at work. Chromium sends the password with every request
  // instead: Playwright answers its challenges through request interception, which Chromium does
  // not serve from its cache (a harness effect, not the page's).
  const ctx = await browser.newContext(name === 'webkit'
    ? { httpCredentials: { username: 'wt', password: 'wt' } }
    : { extraHTTPHeaders: { Authorization: 'Basic ' + Buffer.from('wt:wt').toString('base64') } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  const at0 = logLines().length;
  await loadOnce(page);
  const first = logLines().slice(at0);
  const assets = await page.evaluate(() => window.TTG_ASSETS || '');
  const build = assets.replace(/^\.\//, '/');
  const firstBuild = gets(first, new RegExp(` GET ${build.replace(/[/.]/g, '\\$&')}`));
  check(`${name}: the first load fetches the build's files from ${build}`, /^\/b\/[0-9a-f]{12}\/$/.test(build) && firstBuild.length > 50,
    `${firstBuild.length} files`);

  // The app's own sequence on a reconnect: the web view goes to a blank page, then loads the
  // page again (a navigation to the URL it already shows would be a reload instead).
  await page.goto('about:blank');
  const at1 = logLines().length;
  await loadOnce(page);
  const second = logLines().slice(at1);
  const again = gets(second, /\/b\/[0-9a-f]{12}\//);
  const old = gets(second, / GET \/(js|vendor|fonts|css)\//);
  const challenged = second.filter((l) => / 401 /.test(l));
  check(`${name}: a second load fetches none of the build's files again`, again.length === 0,
    again.length ? again.slice(0, 3).join(' | ') : 'none');
  check(`${name}: ...and nothing from the old uncached paths`, old.length === 0, old.slice(0, 3).join(' | ') || 'none');
  // perf/page-fast: the config comes inline in the index, so nothing is fetched before the code runs.
  const blocking = gets(second, / GET \/(config|auth_token)\.js/);
  check(`${name}: ...and no config.js or auth_token.js (the index carries them)`, blocking.length === 0, blocking.slice(0, 2).join(' | ') || 'none');
  check(`${name}: ...and the terminal drew, signed in`, await page.evaluate(() => !!window.splitManager?.units?.[0]?.layout && (window.gotty_auth_token || '') === 'wt:wt'));
  check(`${name}: ...and is never asked for the password again`, challenged.length === 0,
    challenged.length ? `${challenged.length} challenges: ${challenged.slice(0, 2).join(' | ')}` : 'none');
  check(`${name}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// A desktop browser signs in as before: without the password the index is a Basic challenge (the
// browser's own prompt), and with it the page loads and draws (Chromium answers the challenge).
async function desktopLogin() {
  const browser = await chromium.launch();
  const bare = await browser.newContext();
  const p0 = await bare.newPage();
  const res = await p0.goto(URL);
  check('desktop: no password, the index is a Basic challenge (the browser asks)', res.status() === 401
    && /Basic realm="TmuxToGo"/.test(res.headers()['www-authenticate'] || ''), `${res.status()} ${res.headers()['www-authenticate']}`);
  await bare.close();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await loadOnce(page);
  check('desktop: answering the challenge signs in and the terminal draws', await page.evaluate(() => !!window.splitManager?.units?.[0]?.layout));
  check('desktop: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

(async () => {
  await desktopLogin();
  await run('chromium', chromium);
  await run('webkit', webkit);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
