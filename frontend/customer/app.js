// Customer auth (register + login) -> Flask API. Session = JWT in localStorage.
const TOKEN_KEY = "foodie.customer.token";
const USER_KEY = "foodie.customer.user";

// Where to go after signing in: ?next=/customer/#cart style paths on this site only.
function nextUrl() {
  const n = new URLSearchParams(location.search).get("next") || "";
  return /^\/(?!\/)[\w\-./?=&%#]*$/.test(n) ? n : "/customer/";
}
const withNext = (page) => page + (location.search.includes("next=") ? "?next=" + encodeURIComponent(nextUrl()) : "");

function say(text, ok = false) {
  const el = document.getElementById("message");
  el.textContent = text || "";
  el.hidden = !text;
  el.className = "fd-alert" + (ok ? " ok" : "");
}

async function post(path, body) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

document.querySelectorAll("[data-eye]").forEach((b) => b.addEventListener("click", () => {
  const i = document.getElementById(b.dataset.eye);
  const show = i.type === "password";
  i.type = show ? "text" : "password";
  b.textContent = show ? "Hide" : "Show";
}));

// keep ?next= when moving between login and sign-up
const signupLink = document.getElementById("signup");
if (signupLink) signupLink.href = withNext("register.html");
const signinLink = document.getElementById("signin");
if (signinLink) signinLink.href = withNext("login.html");

// ---------- Registration ----------
const registerForm = document.getElementById("register-form");
if (registerForm) {
  const f = registerForm;
  if (window.FoodieForm) FoodieForm.liveEmail(f.email, "customer");
  const geoBtn = document.getElementById("geoCity");
  if (window.FoodieLocation && geoBtn) {
    FoodieLocation.bindButton(geoBtn, (loc) => { f.city.value = loc.city || loc.area || ""; }, document.getElementById("geoStatus"));
  }
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (f.password.value.length < 8) return say("Password must be at least 8 characters.");
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await post("/api/customers/register", {
        name: f.name.value.trim(), email: f.email.value.trim().toLowerCase(),
        phone: f.phone.value.trim(), city: f.city.value.trim(), password: f.password.value
      });
      location.href = withNext("login.html") + (location.search.includes("next=") ? "&" : "?") + "registered=1";
    } catch (err) {
      say(err.message);
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------- Login ----------
const loginForm = document.getElementById("login-form");
if (loginForm) {
  if (localStorage.getItem(TOKEN_KEY)) location.replace(nextUrl());
  const q = new URLSearchParams(location.search);
  if (q.get("registered")) say("Account created. Please log in.", true);
  else if (q.get("reset")) say("Password updated. Log in with your new password.", true);
  else if (q.get("next")) document.getElementById("sub").textContent = "Log in to place your order. Your cart is saved.";

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = loginForm.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const data = await post("/api/auth/login", { role: "customer", identifier: loginForm.identity.value, password: loginForm.password.value });
      localStorage.setItem(TOKEN_KEY, data.token);
      localStorage.setItem(USER_KEY, JSON.stringify(data.user));
      location.href = nextUrl();
    } catch (err) {
      say(err.message);
      btn.disabled = false;
    }
  });
}
