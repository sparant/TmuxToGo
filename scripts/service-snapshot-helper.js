// tmuxtogo service snapshot helper (item 354): OPT-IN, for a service page you control.
// (A private service with Fix links on gets pictures from the launcher's script already,
// item 354b: pkg/launch/fixlinks.js; this helper is for services without it.)
//
// tmuxtogo shows a service in a cross-origin frame, so it cannot read its pixels. Include this
// script in the service's page and tmuxtogo's tiles (Pinned, Exposé, Last used) show the page's
// last state instead of a card. It answers only `{ tmuxtogo: 'snapshot-request' }` messages that
// come from the page that frames it, and replies only to that page's origin (set TMUXTOGO_ORIGIN
// below to the address you open tmuxtogo at, for example 'http://127.0.0.1:8090'). It reads this
// page's own DOM and styles; it sends a small jpeg and nothing else.
//
// Limits: drawn through an SVG foreignObject, so images and fonts loaded from other origins, canvas,
// video and iframes inside the page are blank in the picture; same-origin styles are carried over.
(function () {
  'use strict';
  var TMUXTOGO_ORIGIN = 'http://127.0.0.1:8090';
  var W = 320, MAX_CHARS = 60 * 1024;
  if (window.parent === window) return;
  function css() {
    var out = '';
    for (var i = 0; i < document.styleSheets.length; i++) {
      try { for (var r = document.styleSheets[i].cssRules, j = 0; j < r.length; j++) out += r[j].cssText + '\n'; } catch (e) { /* cross-origin sheet */ }
    }
    return out;
  }
  function snap() {
    var vw = Math.max(document.documentElement.clientWidth, 1);
    var vh = Math.max(document.documentElement.clientHeight, 1);
    var clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('script,iframe,video,canvas,img[src^="http"]').forEach(function (n) { n.remove(); });
    var xml = new XMLSerializer().serializeToString(clone);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + vw + '" height="' + vh + '"><style>' +
      css().replace(/</g, '') + '</style><foreignObject width="100%" height="100%">' + xml + '</foreignObject></svg>';
    var img = new Image();
    img.onload = function () {
      var c = document.createElement('canvas'), h = Math.round(W * vh / vw);
      c.width = W; c.height = h;
      var g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, W, h);
      g.drawImage(img, 0, 0, W, h);
      for (var q = 0.6; q > 0.1; q -= 0.15) {
        var url = c.toDataURL('image/jpeg', q);
        if (url.length <= MAX_CHARS) { window.parent.postMessage({ tmuxtogo: 'snapshot', image: url }, TMUXTOGO_ORIGIN); return; }
      }
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || e.origin !== TMUXTOGO_ORIGIN) return;
    if (e.data && e.data.tmuxtogo === 'snapshot-request') snap();
  });
})();
