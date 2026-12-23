// The page's config (config.js's lines: tmuxtogo_launch_token, ...) comes inline in the index
// since perf/page-fast (server/handlers.go configScript), and still as config.js for a custom
// index. A driver that rewrites a config line routes both with this matcher:
//   page.route(CONFIG_ROUTE, async (route) => { ...replace(/var tmuxtogo_launch_token = '[^']*';/, ...) })
const CONFIG_ROUTE = (u) => u.pathname === '/' || u.pathname.endsWith('/config.js');
module.exports = { CONFIG_ROUTE };
