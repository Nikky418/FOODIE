/* Small helpers shared by the sign-up / login pages.
 *   FoodieForm.liveEmail(input, role)  shows "already registered / belongs to an admin" while the person types
 */
(function () {
  var RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function liveEmail(input, role) {
    var hint = document.createElement('div');
    hint.className = 'fd-hint'; hint.setAttribute('aria-live', 'polite');
    hint.style.cssText = 'font-size:12px;min-height:16px;margin-top:4px';
    input.insertAdjacentElement('afterend', hint);
    var timer, seq = 0;

    function paint(text, state) {
      hint.textContent = text || '';
      hint.style.color = state === 'bad' ? '#e5484d' : state === 'ok' ? '#1f9d55' : '';
      input.dataset.emailState = state || ''; input.dataset.emailMsg = state === 'bad' ? text : '';
      input.setCustomValidity(state === 'bad' ? text : '');
    }
    function check() {
      var v = input.value.trim().toLowerCase();
      if (!v) return paint('');
      if (!RE.test(v)) return paint('');
      var mine = ++seq;
      paint('Checking…');
      fetch('/api/auth/email-check?role=' + encodeURIComponent(role) + '&email=' + encodeURIComponent(v))
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (x) {
          if (mine !== seq) return;
          if (!x.ok) return paint('');
          paint(x.d.available ? '✓ Email is available' : x.d.message, x.d.available ? 'ok' : 'bad');
        })
        .catch(function () { if (mine === seq) paint(''); });
    }
    input.addEventListener('input', function () { clearTimeout(timer); paint(''); timer = setTimeout(check, 450); });
    input.addEventListener('blur', function () { clearTimeout(timer); check(); });
    return { check: check };
  }

  window.FoodieForm = { liveEmail: liveEmail };
})();
