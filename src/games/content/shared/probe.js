/* Classic storage probe: if localStorage is unavailable, replace it (and
   sessionStorage) with an in-memory shim so the game can still boot. This must
   load before the game's own scripts, so it stays a classic script. */
(function () {
  try { localStorage.getItem('__probe'); return; } catch (e) { /* blocked */ }
  var m = {};
  function k(i) { return Object.keys(m)[i] || null; }
  var s = {
    getItem: function (x) { return Object.prototype.hasOwnProperty.call(m, x) ? m[x] : null; },
    setItem: function (x, v) { m[x] = String(v); },
    removeItem: function (x) { delete m[x]; },
    clear: function () { m = {}; },
    key: k,
  };
  Object.defineProperty(s, 'length', { get: function () { return Object.keys(m).length; } });
  try { Object.defineProperty(window, 'localStorage', { value: s, configurable: true }); } catch (e) {}
  try { Object.defineProperty(window, 'sessionStorage', { value: s, configurable: true }); } catch (e) {}
})();
