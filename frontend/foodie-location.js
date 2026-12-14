/* Foodie location helper, shared by every panel.
 *   FoodieLocation.get({force})            -> Promise<{lat,lng,area,city,state,pin,address,label}>
 *   FoodieLocation.saved()                  -> last detected location (or null)
 *   FoodieLocation.chip(el, {onChange})     -> renders a "📍 area" button inside el
 *   FoodieLocation.bindButton(btn, fn, st)  -> "Use my current location" button; fn(loc) fills the form
 * The browser asks the person for permission; nothing is read without it (needs https:// or localhost).
 */
(function () {
  var KEY = 'foodie.location';
  var PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

  function saved() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function save(loc) { try { localStorage.setItem(KEY, JSON.stringify(loc)); } catch (e) {} }

  function position() {
    return new Promise(function (resolve, reject) {
      if (!('geolocation' in navigator)) return reject(new Error('Your browser does not support location.'));
      if (window.isSecureContext === false) return reject(new Error('Location needs a secure (https) connection.'));
      navigator.geolocation.getCurrentPosition(resolve, function (e) {
        reject(new Error(e && e.code === 1 ? 'Location permission is blocked. Allow it in your browser settings, then try again.'
          : e && e.code === 3 ? 'Finding your location timed out. Please try again.' : 'We could not detect your location.'));
      }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 120000 });
    });
  }

  function viaServer(lat, lng) {
    return fetch('/api/geo/reverse?lat=' + lat + '&lng=' + lng).then(function (r) { if (!r.ok) throw 0; return r.json(); });
  }
  function viaPublic(lat, lng) {            // fallback when the server can't reach OpenStreetMap
    return fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + lat + '&longitude=' + lng + '&localityLanguage=en')
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) {
        return { lat: lat, lng: lng, area: d.locality || '', city: d.city || d.principalSubdivision || '', state: d.principalSubdivision || '',
          pin: d.postcode || '', road: '', house: '', address: [d.locality, d.city, d.principalSubdivision, d.postcode].filter(Boolean).join(', ') };
      });
  }

  function label(loc) { return loc.area || loc.city || loc.state || 'Current location'; }

  function get(opts) {
    opts = opts || {};
    return position().then(function (p) {
      var lat = +p.coords.latitude.toFixed(6), lng = +p.coords.longitude.toFixed(6);
      return viaServer(lat, lng).catch(function () { return viaPublic(lat, lng); })
        .catch(function () { return { lat: lat, lng: lng, area: '', city: '', state: '', pin: '', address: '' }; })
        .then(function (loc) { loc.label = label(loc); loc.at = Date.now(); save(loc); document.dispatchEvent(new CustomEvent('foodie:location', { detail: loc })); return loc; });
    });
  }

  function chip(el, o) {
    o = o || {};
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'fd-loc'; b.title = 'Detect my location';
    el.appendChild(b);
    function paint(loc, busy) {
      b.classList.toggle('busy', !!busy);
      b.innerHTML = PIN + '<span>' + (busy ? 'Detecting location…' : loc ? esc(loc.label || label(loc)) : 'Detect location') + '</span>';
    }
    function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function run(silent) {
      paint(saved(), true);
      return get().then(function (loc) { paint(loc); if (o.onChange) o.onChange(loc); return loc; })
        .catch(function (e) { paint(saved()); if (silent !== true) { if (o.onError) o.onError(e); else alert(e.message); } });
    }
    b.addEventListener('click', function () { run(false); });
    paint(saved());
    if (saved() && o.onChange) o.onChange(saved());
    // First visit: ask once automatically if allowed to, or if the page asked for it (customer storefront).
    var auto = function () { if (!saved()) run(true); };   // automatic attempts stay quiet if refused
    if (o.auto === 'granted' && navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'geolocation' }).then(function (s) { if (s.state === 'granted') auto(); }).catch(function () {});
    } else if (o.auto === true) { auto(); }
    return { refresh: run, button: b };
  }

  function bindButton(btn, fill, status) {
    var original = btn.textContent;
    btn.addEventListener('click', function () {
      btn.disabled = true; btn.textContent = 'Detecting…'; if (status) status.textContent = '';
      get().then(function (loc) { fill(loc); if (status) { status.textContent = 'Location filled: ' + (loc.address || loc.label); status.classList.remove('bad'); } })
        .catch(function (e) { if (status) { status.textContent = e.message; status.classList.add('bad'); } else alert(e.message); })
        .then(function () { btn.disabled = false; btn.textContent = original; });
    });
  }

  window.FoodieLocation = { get: get, saved: saved, chip: chip, bindButton: bindButton, label: label };
})();
