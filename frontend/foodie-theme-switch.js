/* Foodie theme switch: light (orange + white) <-> dark (orange + black).
   Load in <head> (before the page paints) on every page. The choice is remembered on this device and shared by all panels. */
(function () {
  var KEY = 'foodie.theme', root = document.documentElement;
  function stored() { try { var v = localStorage.getItem(KEY); return v === 'dark' || v === 'light' ? v : null; } catch (e) { return null; } }
  function remember(m) { try { localStorage.setItem(KEY, m); } catch (e) { /* private mode: still works for this page view */ } }
  var mode = stored() || 'light';

  function paint(m) {
    root.setAttribute('data-theme', m);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', m === 'dark' ? '#0b0b0c' : '#f26a0f');
    var b = document.getElementById('fdThemeToggle');
    if (b) {
      b.setAttribute('aria-pressed', String(m === 'dark'));
      b.setAttribute('aria-label', m === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      b.title = m === 'dark' ? 'Light mode (orange & white)' : 'Dark mode (orange & black)';
    }
  }
  function set(m, silent) {
    mode = m; remember(m); paint(m);
    if (!silent) { try { window.dispatchEvent(new CustomEvent('foodie:theme', { detail: m })); } catch (e) { /* old browser */ } }
  }
  paint(mode);

  window.FoodieTheme = { get: function () { return mode; }, set: set, toggle: function () { set(mode === 'dark' ? 'light' : 'dark'); } };
  // another tab / panel changed it
  window.addEventListener('storage', function (e) { if (e.key === KEY && (e.newValue === 'dark' || e.newValue === 'light')) { mode = e.newValue; paint(mode); } });

  var css = '.fd-theme-toggle{position:fixed;right:18px;bottom:18px;z-index:9999;width:46px;height:46px;border-radius:50%;border:1px solid #f3c9a8;' +
    'background:#fff;color:#f26a0f;display:grid;place-items:center;cursor:pointer;padding:0;box-shadow:0 8px 24px rgba(120,60,10,.22);transition:transform .15s,background .15s}' +
    '.fd-theme-toggle:hover{transform:scale(1.07)}.fd-theme-toggle:focus-visible{outline:3px solid #f26a0f;outline-offset:3px}' +
    '.fd-theme-toggle svg{width:22px;height:22px}.fd-theme-toggle .moon{display:none}' +
    ':root[data-theme="dark"] .fd-theme-toggle{background:#161618;border-color:#4a3320;color:#ff8a3d;box-shadow:0 8px 24px rgba(0,0,0,.6)}' +
    ':root[data-theme="dark"] .fd-theme-toggle .sun{display:none}:root[data-theme="dark"] .fd-theme-toggle .moon{display:block}' +
    '.fd-theme-toggle.inline{position:static;right:auto;bottom:auto;width:40px;height:40px;flex:none;box-shadow:0 2px 8px rgba(120,60,10,.14)}' +
    ':root[data-theme="dark"] .fd-theme-toggle.inline{box-shadow:none}' +
    '[data-fd-theme-slot]{display:inline-flex;align-items:center}' +
    '@media print{.fd-theme-toggle{display:none}}';
  function mount() {
    if (document.getElementById('fdThemeToggle')) return;
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var b = document.createElement('button');
    b.id = 'fdThemeToggle'; b.type = 'button'; b.className = 'fd-theme-toggle';
    b.innerHTML = '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.4 4.4l1.6 1.6M18 18l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.4 19.6 6 18M18 6l1.6-1.6"/></svg>' +
      '<svg class="moon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1z"/></svg>';
    b.addEventListener('click', function () { window.FoodieTheme.toggle(); });
    var slot = document.querySelector('[data-fd-theme-slot]');
    if (slot) { b.classList.add('inline'); slot.appendChild(b); } else document.body.appendChild(b);
    paint(mode);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
