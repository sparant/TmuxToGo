// tmuxtogo "fix links" (item 298). The launcher adds this script to a private
// service's HTML screens, only while the person has turned Fix links on for that
// service, and serves it from the service's own origin (pkg/launch/fixlinks.go).
//
// It does three jobs. The link job runs only while the launcher's config says links:true
// (Fix links on for the service); the location job and the snapshot job always run, passively.
// Location job: reports the page's own address (path, query, #fragment) to the frame around
// it on load, hashchange, popstate, pushState and replaceState. It rewrites, blocks and
// follows no link and reads no page content.
// Link job: turns clicked links naming a configured service's port on
// the remote machine into that service's port here; opens links to other hosts
// outside.
// Snapshot job (item 354b): draws the page as a small picture for tmuxtogo's tiles. The picture
// READS THE PAGE'S CONTENT (its DOM, computed styles, same-origin images already
// loaded and same-origin background images from the cache), only when the frame
// around it asks (a message from window.parent, from tmuxtogo's own origin) or when
// the page is hidden, at most once every 2 s, and sends the result (a jpeg of at
// most 60 KB) to tmuxtogo's origins and nowhere else. It sets no cookie, holds no
// secret, and makes no request but those same-origin cache reads: its
// configuration is port numbers and tmuxtogo's own origins.
(function (cfg) {
  'use strict';
  var w = window;
  if (w.__tmuxToGoFixLinks) return;
  w.__tmuxToGoFixLinks = true;
  var loc = w.location;
  // Only a frame directly inside tmuxtogo's page talks to it.
  var framed = false;
  try { framed = w.parent !== w && w.parent === w.top; } catch (e) { framed = false; }

  function loopback(h) {
    h = String(h).toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '0.0.0.0' || /\.localhost$/.test(h);
  }

  // What a click on href does: null (leave it alone), {act:'out', url} (another
  // host), {act:'here', url} (rewritten, the click goes on), or {act:'service',
  // url, port, path} (another configured service: tmuxtogo shows it).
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

  // To tmuxtogo's page only: each message names its origin, so no other page gets it.
  function tell(msg) {
    if (!framed) return;
    var parents = cfg.parents || [];
    for (var i = 0; i < parents.length; i++) {
      try { w.parent.postMessage(msg, parents[i]); } catch (e) { /* not that one */ }
    }
  }
  function report(how) {
    tell({ tmuxtogo: 'location', how: how, path: loc.pathname + loc.search + loc.hash });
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
    else tell({ tmuxtogo: 'open', port: d.port, path: d.path });
  }
  var hist = w.history;
  // Location job: always on, links on or off. It reads only the page's own address
  // (path, query and #fragment) and tells the frame around it; it never changes,
  // blocks or follows a link and reads no page content.
  if (cfg.links) {
    w.addEventListener('click', onClick, false);
    w.addEventListener('auxclick', onClick, false);
  }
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

  // ---- Snapshot (item 354b) ------------------------------------------------
  // The page's current state as a small jpeg, drawn through an SVG foreignObject
  // of a clone with computed styles inlined. Every failure is silent: tmuxtogo then
  // keeps the last picture or its card. Canvas/WebGL/video content, cross-origin
  // images and web fonts, pseudo-elements and shadow DOM may not appear.
  var SHOT_MAX = 60 * 1024;      // data URL characters (tmuxtogo refuses more)
  var SHOT_W = 480, SHOT_H = 320;
  var SHOT_GAP = 2000;           // ms between pictures
  var MAX_NODES = 4000, MAX_SVG = 3 * 1024 * 1024, MAX_ASSET = 150 * 1024, MAX_ASSETS = 8;
  var lastShot = 0, busy = false;
  var PROPS = ['display', 'position', 'top', 'left', 'right', 'bottom', 'float', 'clear', 'z-index',
    'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'box-sizing',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
    'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
    'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
    'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius',
    'color', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
    'opacity', 'visibility', 'overflow-x', 'overflow-y', 'box-shadow', 'transform', 'transform-origin',
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align',
    'text-decoration-line', 'text-transform', 'text-overflow', 'white-space', 'word-break', 'vertical-align',
    'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'justify-content', 'align-items',
    'align-self', 'align-content', 'order', 'gap', 'grid-template-columns', 'grid-template-rows',
    'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end', 'object-fit', 'list-style-type'];
  var DROP = 'script,noscript,iframe,frame,frameset,object,embed,video,audio,link,base,template,meta,title,style';

  function sameOrigin(u) {
    try { return new URL(u, loc.href).origin === loc.origin; } catch (e) { return false; }
  }
  function blobData(blob) {
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result)); };
      r.onerror = no;
      r.readAsDataURL(blob);
    });
  }
  // A background-image url(...) of this origin, read from the cache, as a data URL;
  // anything else (another origin, over budget, too big) is drawn as none.
  var budget;
  function inlineUrl(css) {
    var m = /url\((['"]?)(.*?)\1\)/.exec(css);
    if (!m) return Promise.resolve(css);              // a gradient: nothing to fetch
    if (/^data:/i.test(m[2])) return Promise.resolve(css);
    if (!sameOrigin(m[2]) || budget.n >= MAX_ASSETS) return Promise.resolve('none');
    budget.n++;
    return w.fetch(new URL(m[2], loc.href).href, { cache: 'force-cache', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.blob() : null; })
      .then(function (b) { return b && b.size <= MAX_ASSET ? blobData(b) : null; })
      .then(function (d) { return d ? 'url("' + d + '")' : 'none'; })
      .catch(function () { return 'none'; });
  }
  function scaled(el, w0, h0, fmt, q) {
    var c = document.createElement('canvas');
    var k = Math.min(1, 320 / Math.max(w0, 1));
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
    return c.toDataURL(fmt, q);
  }
  function imgData(el) {
    try {
      if (!el.complete || !el.naturalWidth || el.naturalWidth * el.naturalHeight > 4e6) return null;
      var u = scaled(el, el.naturalWidth, el.naturalHeight, 'image/png');
      return u.length <= MAX_ASSET * 1.4 ? u : scaled(el, el.naturalWidth, el.naturalHeight, 'image/jpeg', 0.6);
    } catch (e) { return null; } // other origin's pixels: not readable
  }

  // The clone of the page with each element's computed style inlined.
  function build() {
    var root = document.documentElement;
    var clone = root.cloneNode(true);
    var a = [root], b = [clone], pending = [];
    var tw1 = document.createTreeWalker(root, 1), tw2 = document.createTreeWalker(clone, 1);
    budget = { n: 0 };
    for (var n = 1; ; n++) {
      var x = tw1.nextNode(), y = tw2.nextNode();
      if (!x || !y) break;
      if (n > MAX_NODES) return null;
      a.push(x); b.push(y);
    }
    a.forEach(function (el, i) {
      var c = b[i];
      var t = String(el.tagName).toLowerCase();
      if (t === 'script' || t === 'style' || t === 'link' || t === 'meta' || t === 'title' || t === 'head') return;
      var cs = w.getComputedStyle(el), out = '';
      for (var k = 0; k < PROPS.length; k++) {
        var v = cs.getPropertyValue(PROPS[k]);
        if (!v) continue;
        if (PROPS[k] === 'background-image' && v !== 'none') {
          pending.push(inlineUrl(v).then(function (u) { c.style.setProperty('background-image', u); }));
          continue;
        }
        out += PROPS[k] + ':' + v.replace(/[<>;]/g, '') + ';';
      }
      c.setAttribute('style', out);
      c.removeAttribute('class');
      if (t === 'img') {
        var d = imgData(el);
        if (d) c.setAttribute('src', d); else c.removeAttribute('src');
        c.removeAttribute('srcset');
      } else if (t === 'canvas') {
        var im = document.createElement('img');
        try { im.setAttribute('src', scaled(el, el.width, el.height, 'image/jpeg', 0.6)); } catch (e) { /* tainted */ }
        im.setAttribute('style', out);
        if (c.parentNode) c.parentNode.replaceChild(im, c);
      } else if (t === 'textarea') {
        c.textContent = el.value;
      } else if (t === 'input') {
        c.setAttribute('value', el.type === 'password' || el.type === 'file' ? '' : el.value);
      }
    });
    clone.querySelectorAll(DROP).forEach(function (el) { if (el.parentNode) el.parentNode.removeChild(el); });
    var vw = Math.max(root.clientWidth, 1), vh = Math.max(root.clientHeight, 1);
    var sx = w.pageXOffset || 0, sy = w.pageYOffset || 0;
    // The page's background is the body's when the root has none: it paints the whole canvas.
    var rcs = w.getComputedStyle(root), bcs = document.body ? w.getComputedStyle(document.body) : null;
    var rbg = '';
    if (bcs && /^(rgba\(0, 0, 0, 0\)|transparent)$/.test(rcs.backgroundColor) && rcs.backgroundImage === 'none') {
      rbg = 'background-color:' + bcs.backgroundColor.replace(/[<>;]/g, '') + ';';
    }
    clone.setAttribute('style', (clone.getAttribute('style') || '') + rbg + 'width:' + vw + 'px;height:' + vh + 'px;position:absolute;left:' + (-sx) + 'px;top:' + (-sy) + 'px;margin:0;');
    clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    return Promise.all(pending).then(function () { return { node: clone, vw: vw, vh: vh }; });
  }

  function render() {
    return Promise.resolve(build()).then(function (r) {
      if (!r) return null;
      var xml = new w.XMLSerializer().serializeToString(r.node);
      if (xml.length > MAX_SVG) return null;
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + r.vw + '" height="' + r.vh + '">' +
        '<rect width="100%" height="100%" fill="#fff"/><foreignObject x="0" y="0" width="100%" height="100%">' +
        '<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:' + r.vw + 'px;height:' + r.vh + 'px;overflow:hidden">' + xml + '</div></foreignObject></svg>';
      return new Promise(function (ok) {
        var img = new w.Image();
        img.onload = function () {
          try {
            var k = Math.min(SHOT_W / r.vw, SHOT_H / r.vh, 1);
            for (var tries = 0; tries < 3; tries++, k *= 0.7) {
              var c = document.createElement('canvas');
              c.width = Math.max(1, Math.round(r.vw * k)); c.height = Math.max(1, Math.round(r.vh * k));
              var g = c.getContext('2d');
              g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
              g.drawImage(img, 0, 0, c.width, c.height);
              for (var q = 0.7; q > 0.2; q -= 0.15) {
                var u = c.toDataURL('image/jpeg', q);
                if (u.length <= SHOT_MAX) return ok(u);
              }
            }
          } catch (e) { /* a tainted canvas: no picture */ }
          ok(null);
        };
        img.onerror = function () { ok(null); };
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      });
    });
  }

  // One picture to the origins given, if the rate limit and a picture allow.
  function snapshot(origins) {
    var now = Date.now();
    if (!framed || busy || now - lastShot < SHOT_GAP) return;
    lastShot = now; busy = true;
    var done = function () { busy = false; };
    try {
      render().then(function (u) {
        if (u && u.length <= SHOT_MAX && /^data:image\/jpeg;base64,[A-Za-z0-9+\/]+={0,2}$/.test(u)) {
          for (var i = 0; i < origins.length; i++) {
            try { w.parent.postMessage({ tmuxtogo: 'snapshot', image: u }, origins[i]); } catch (e) { /* not that one */ }
          }
        }
        done();
      }, done);
    } catch (e) { done(); }
  }

  // Asked: only by window.parent, from one of tmuxtogo's own origins; the reply goes
  // to that origin alone.
  w.addEventListener('message', function (e) {
    if (!framed || e.source !== w.parent || (cfg.parents || []).indexOf(e.origin) < 0) return;
    var d = e.data;
    if (d && typeof d === 'object' && d.tmuxtogo === 'snapshot-request') snapshot([e.origin]);
  });
  // Hidden: one push to tmuxtogo's origins (best effort: a page that is going away
  // may be gone before the picture is drawn).
  w.addEventListener('pagehide', function () { snapshot(cfg.parents || []); });
  if (document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') snapshot(cfg.parents || []);
    });
  }

})(__TMUXTOGO_FIX_CONFIG__);
