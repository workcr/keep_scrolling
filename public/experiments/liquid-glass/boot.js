// Runs before p5.min.js. p5.js 2.4.0 fetches its error-message translations
// on every load: first ./<language>.json (missing here), then from jsDelivr,
// which this site's Content-Security-Policy blocks. Seeding p5's own cache
// with an empty set skips both requests; messages stay in English.
(function () {
  try {
    var key = navigator.language + '-2.4.0';
    if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, '{}');
  } catch (error) {
    // Storage unavailable (private mode, blocked): p5 falls back on its own.
  }
})();
