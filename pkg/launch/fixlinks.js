// webtmux "fix links" (item 298). The launcher adds this script to a private
// service's HTML screens, only while the person has turned Fix links on for that
// service, and serves it from the service's own origin (pkg/launch/fixlinks.go).
//
// It does three things: turns clicked links naming a configured service's port on
// the remote machine into that service's port here; opens links to other hosts
// outside; reports in-page address changes to the webtmux frame around it. It
// reads no input and no content, makes no request, and holds no secret: its
// configuration is port numbers and webtmux's own origins.
(function (cfg) {
  'use strict';
  var w = window;
  if (w.__webtmuxFixLinks) return;
  w.__webtmuxFixLinks = true;
  var loc = w.location;
  // Only a frame directly inside webtmux's page talks to it.
  var framed = false;
  try { framed = w.parent !== w && w.parent === w.top; } catch (e) { framed = false; }

  function loopback(h) {
    h = String(h).toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '0.0.0.0' || /\.localhost$/.test(h);
  }

  // What a click on href does: null (leave it alone), {act:'out', url} (another
  // host), {act:'here', url} (rewritten, the click goes on), or {act:'service',
  // url, port, path} (another configured service: webtmux shows it).
  function decide(href) {
    var u;
    try { u = new URL(href, loc.href); } catch (e) { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.origin === loc.origin) return null;
    if (!loopback(u.hostname)) return { act: 'out', url: u.href };
    var port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    var list = cfg.services || [];
    var hit = null;
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].r === port && (!hit || list[i].self)) hit = list[i];
    }
    // Already this computer's port of a service, under another loopback name.
    if (!hit) {
      for (i = 0; i < list.length; i++) if (list[i].l === port) hit = list[i];
    }
    if (!hit) return null;
    u.hostname = loc.hostname;
    u.port = String(hit.l);
    if (!hit.open) u.protocol = 'http:'; // a private service's front end speaks http
    if (u.href === href) return null;
    if (hit.self || !framed) return { act: 'here', url: u.href };
    return { act: 'service', url: u.href, port: hit.r, path: u.pathname + u.search + u.hash };
  }

  // To webtmux's page only: each message names its origin, so no other page gets it.
  function tell(msg) {
    if (!framed) return;
    var parents = cfg.parents || [];
    for (var i = 0; i < parents.length; i++) {
      try { w.parent.postMessage(msg, parents[i]); } catch (e) { /* not that one */ }
    }
  }
  function report(how) {
    tell({ webtmux: 'location', how: how, path: loc.pathname + loc.search + loc.hash });
  }

  function anchorOf(e) {
    var path = e.composedPath ? e.composedPath() : [e.target];
    for (var i = 0; i < path.length; i++) {
      var n = path[i];
      var tag = n && n.tagName ? String(n.tagName).toUpperCase() : '';
      if ((tag === 'A' || tag === 'AREA') && typeof n.href === 'string' && n.href) return n;
    }
    return null;
  }

  // After the service's own handlers: a click it took over is its own.
  function onClick(e) {
    if (e.defaultPrevented || (e.type === 'auxclick' && e.button !== 1)) return;
    var a = anchorOf(e);
    if (!a || (a.hasAttribute && a.hasAttribute('download'))) return;
    var d = decide(a.href);
    if (!d) return;
    if (d.act === 'here') { a.href = d.url; return; }
    e.preventDefault();
    if (d.act === 'out') w.open(d.url, '_blank', 'noopener,noreferrer');
    else tell({ webtmux: 'open', port: d.port, path: d.path });
  }
  w.addEventListener('click', onClick, false);
  w.addEventListener('auxclick', onClick, false);

  var hist = w.history;
  [['pushState', 'push'], ['replaceState', 'replace']].forEach(function (p) {
    var orig = hist[p[0]];
    if (typeof orig !== 'function') return;
    hist[p[0]] = function () {
      var r = orig.apply(this, arguments);
      report(p[1]);
      return r;
    };
  });
  w.addEventListener('popstate', function () { report('pop'); });
  w.addEventListener('hashchange', function () { report('pop'); });
  report('load');
})(__WEBTMUX_FIX_CONFIG__);
