/* Forgot password for every panel: /forgot-password?role=customer|seller|rider|admin */
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var LOGIN = { customer: '/customer/login.html', seller: '/seller/seller-account.html', rider: '/rider/login.html', admin: '/admin/' };
  var NAMES = { customer: 'Customer', seller: 'Seller', rider: 'Rider', admin: 'Admin' };
  var params = new URLSearchParams(location.search);
  var role = LOGIN[params.get('role')] ? params.get('role') : 'customer';
  var cooldown = 0, timer = null;

  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.'); return d; }); });
  }
  function say(text, ok) { var a = $('#alert'); a.textContent = text || ''; a.hidden = !text; a.className = 'fd-alert' + (ok ? ' ok' : ''); }

  // role picker (only shown when the page is opened without a role)
  var roles = $('#roles');
  Object.keys(NAMES).forEach(function (r) {
    var b = document.createElement('button'); b.type = 'button'; b.textContent = NAMES[r]; b.dataset.role = r;
    b.addEventListener('click', function () { role = r; paint(); });
    roles.appendChild(b);
  });
  roles.hidden = !!params.get('role');
  function paint() {
    roles.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.role === role)); });
    $('#back').href = LOGIN[role];
    $('#sub').textContent = "Enter the email of your " + NAMES[role].toLowerCase() + " account and we'll send you a 6-digit code.";
    document.title = 'Reset ' + NAMES[role].toLowerCase() + ' password | Foodie';
  }
  paint();

  function startCooldown(sec) {
    cooldown = sec; clearInterval(timer);
    var b = $('#resend');
    function tick() { b.disabled = cooldown > 0; b.textContent = cooldown > 0 ? 'Resend code in ' + cooldown + 's' : 'Resend code'; if (cooldown-- <= 0) clearInterval(timer); }
    tick(); timer = setInterval(tick, 1000);
  }
  function sendCode() {
    var email = $('#email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say('Enter a valid email address.'); return Promise.resolve(false); }
    say('');
    $('#send').disabled = true;
    return post('/api/auth/forgot', { role: role, email: email }).then(function (d) {
      $('#step1').hidden = true; $('#step2').hidden = false; roles.hidden = true;
      $('#title').innerHTML = 'Check your <em>email</em>';
      $('#sub').textContent = 'Enter the code and choose a new password.';
      $('#sentTo').textContent = 'Code sent to ' + email + ' (valid for 10 minutes). Check spam if you can’t see it.';
      say(d.message, true); startCooldown(45); $('#code').focus();
      return true;
    }).catch(function (e) { say(e.message); return false; })
      .then(function (r) { $('#send').disabled = false; return r; });
  }

  $('#step1').addEventListener('submit', function (e) { e.preventDefault(); sendCode(); });
  $('#resend').addEventListener('click', function () { if (cooldown <= 0) sendCode(); });
  $('#change').addEventListener('click', function () {
    $('#step2').hidden = true; $('#step1').hidden = false; roles.hidden = !!params.get('role'); say('');
    $('#title').innerHTML = 'Forgot your <em>password?</em>'; paint();
  });
  document.querySelectorAll('[data-eye]').forEach(function (b) {
    b.addEventListener('click', function () {
      var i = document.getElementById(b.dataset.eye); var show = i.type === 'password';
      i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show';
    });
  });
  $('#code').addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 6); });

  $('#step2').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#code').value, pw = $('#pw').value;
    if (code.length !== 6) return say('Enter the 6-digit code from your email.');
    if (pw.length < 8) return say('Password must be at least 8 characters.');
    if (pw !== $('#pw2').value) return say('Passwords do not match.');
    say(''); $('#reset').disabled = true;
    post('/api/auth/reset', { role: role, email: $('#email').value.trim().toLowerCase(), code: code, password: pw })
      .then(function () {
        say('Password updated. Taking you to log in…', true);
        setTimeout(function () { location.href = LOGIN[role] + (role === 'admin' ? '' : '?reset=1'); }, 1400);
      })
      .catch(function (err) { say(err.message); $('#reset').disabled = false; });
  });
})();
