const TOKEN_KEY = "foodie.customer.token";
const USER_KEY = "foodie.customer.user";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

let user = null;
try { user = JSON.parse(localStorage.getItem(USER_KEY)); } catch {}

const CART_KEY = "foodie.customer.cart";
const isGuest = !localStorage.getItem(TOKEN_KEY);
// Views that need an account. Guests can browse restaurants and fill a cart; they sign in when they order.
const PRIVATE_VIEWS = ["orders", "reviews", "profile", "notifications", "support"];

let cart = { sellerId: null, name: "", lines: {}, offerId: null };
try {
  const saved = JSON.parse(localStorage.getItem(CART_KEY) || "null");
  if (saved && saved.lines) cart = { offerId: null, ...saved };
} catch {}
const saveCart = () => {
  try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch {}
};

function goLogin(next) {
  const target = next || (location.pathname + location.hash);
  location.href = "login.html?next=" + encodeURIComponent(target);
}
let customerOffers = [];
let view = "dashboard";
const reviewDrafts = new Map();
let restaurantCache = [];
let nearCity = "";
let addressDraft = "";          // text typed by hand at checkout
let addressExtra = "";          // door / flat no.
let addressChoice = "";         // "saved:<id>" | "current" | "manual"
let savedAddresses = [];

const addressLine = (a) => [a.address, a.city, a.pin].filter(Boolean).join(", ");
function currentLocationText() {
  const loc = window.FoodieLocation?.saved();
  return loc?.address || (loc?.label && loc.label !== "Current location" ? loc.label : "");
}

// Checkout: choose where to deliver - a saved address, the place the browser detected, or type one.
function renderAddressChoices() {
  const box = $("#addrChoices");
  if (!box) return;
  const here = currentLocationText();
  if (!addressChoice) {
    const def = savedAddresses.find((a) => a.is_default) || savedAddresses[0];
    addressChoice = def ? "saved:" + def.id : here ? "current" : "manual";
  }
  const row = (value, title, text, extra = "") => `
    <label class="addr-opt ${addressChoice === value ? "on" : ""}">
      <input type="radio" name="addrPick" value="${value}" ${addressChoice === value ? "checked" : ""}>
      <span><b>${title}</b><small>${esc(text)}</small>${extra}</span>
    </label>`;
  box.innerHTML =
    savedAddresses.map((a) => row("saved:" + a.id, (a.label === "Work" ? "🏢 " : a.label === "Home" ? "🏠 " : "📍 ") + esc(a.label) + (a.is_default ? " · Default" : ""), addressLine(a))).join("") +
    row("current", "📍 Current location", here || "Tap “Use my current location” to detect where you are", `<button type="button" class="fd-geo-btn" id="useLoc">📍 Use my current location</button>`) +
    row("manual", "✏️ Another address", addressDraft || "Type the address below", "") +
    `<textarea id="addrManual" rows="2" maxlength="300" placeholder="House no, street, area, city" ${addressChoice === "manual" ? "" : "hidden"}>${esc(addressDraft)}</textarea>` +
    (isGuest ? "" : `<button type="button" class="link-btn" id="addrManage">Manage saved addresses in Settings →</button>`);

  box.querySelectorAll('input[name="addrPick"]').forEach((r) => r.addEventListener("change", () => {
    addressChoice = r.value;
    renderAddressChoices();
  }));
  $("#addrManual")?.addEventListener("input", (e) => { addressDraft = e.target.value; });
  $("#addrManage")?.addEventListener("click", () => { show("profile"); $("#addressBook").scrollIntoView({ behavior: "smooth" }); });
  if (window.FoodieLocation) {
    FoodieLocation.bindButton($("#useLoc"), () => { addressChoice = "current"; renderAddressChoices(); }, $("#addrStatus"));
  }
}

// The address that will be sent with the order (null when nothing usable is chosen).
function chosenAddress() {
  let base = "";
  if (addressChoice.startsWith("saved:")) {
    const a = savedAddresses.find((x) => "saved:" + x.id === addressChoice);
    base = a ? addressLine(a) : "";
  } else if (addressChoice === "current") base = currentLocationText();
  else base = ($("#addrManual")?.value || addressDraft).trim();
  const extra = (addressExtra || "").trim();
  return base ? (extra ? extra + ", " + base : base).slice(0, 300) : "";
}
let orderCache = [];

function toast(m) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = m;
  t.classList.add("show");
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.remove("show"), 2400);
}

function logout() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(CART_KEY);
  location.replace("/customer/");
}

// An expired / rejected session: keep the cart, ask the person to sign in again.
function sessionEnded() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  goLogin("/customer/#cart");
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + localStorage.getItem(TOKEN_KEY)
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const data = await res.json().catch(() => ({}));

  if (res.status === 401 ||
      (res.status === 403 && /deactivated/i.test(data.error || ""))) {
    sessionEnded();
    throw new Error("Please log in again.");
  }

  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

// Public catalogue (no login needed)
async function catalog(path) {
  const res = await fetch("/api/public" + path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

let customerName = user?.name || (isGuest ? "Guest" : "Customer");
const initial = customerName.trim().charAt(0).toUpperCase() || "C";

$("#welcome").textContent = isGuest ? "Welcome to Foodie!" : "Welcome, " + customerName + "!";
$("#topName").textContent = customerName;
$("#sideName").textContent = customerName;
$("#sideAvatar").textContent = initial;
$("#topAvatar").textContent = initial;
$("#profileAvatar").textContent = initial;
$("#profileName").textContent = customerName;
$("#profileEmail").textContent = user?.email || "Email not available";
$("#profileFullName").value = user?.name || "";
$("#profileEmailInput").value = user?.email || "";
$("#profilePhone").value = user?.phone || "";
$("#profileId").textContent = user?.id ?? "—";
$("#profileCity").textContent = user?.city || "—";

$("#logout").onclick = logout;

// Account drop-down in the header
const acctBtn = $("#topProfile"), acctMenu = $("#acctMenu");
const closeAcct = () => { acctMenu.hidden = true; acctBtn.setAttribute("aria-expanded", "false"); };
acctBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  acctMenu.hidden = !acctMenu.hidden;
  acctBtn.setAttribute("aria-expanded", String(!acctMenu.hidden));
});
acctMenu.addEventListener("click", closeAcct);
document.addEventListener("click", (e) => { if (!e.target.closest("#acct")) closeAcct(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAcct(); });
$("#navSearch").addEventListener("click", () => setTimeout(() => $("#restaurantSearch")?.focus(), 50));

if (isGuest) {
  // Browsing as a visitor: swap account controls for "Sign in".
  $("#logout").hidden = true;
  $("#signinSide").hidden = false;
  $("#signinSide").onclick = () => goLogin();
  $("#topBell").hidden = true;
  $("#acct").hidden = true;
  $("#topSignin").hidden = false;
  $("#topSignin").href = "login.html?next=" + encodeURIComponent("/customer/");
  document.querySelectorAll('.customer-nav [data-view="orders"], .customer-nav [data-view="reviews"], .customer-nav [data-view="profile"], .customer-nav [data-view="notifications"], .customer-nav [data-view="support"]')
    .forEach((b) => { b.title = "Sign in to use this"; });
  $("#acctSub").textContent = "Browsing as guest";
}

const cartCount = () =>
  Object.values(cart.lines).reduce((t, l) => t + l.qty, 0);

const cartTotal = () =>
  Object.values(cart.lines).reduce((t, l) => t + l.qty * l.price, 0);

const updateCartBadge = () => {
  $("#cartCount").textContent = cartCount();
  saveCart();
};

// ---------------- navigation

function show(v) {
  if (isGuest && PRIVATE_VIEWS.includes(v)) {
    toast("Please sign in to continue");
    return goLogin("/customer/#" + v);
  }
  view = v;
  if (location.hash.slice(1) !== v) history.replaceState(null, "", "#" + v);

  ["dashboard", "restaurants", "cart", "orders", "reviews", "profile", "notifications", "support"]
    .forEach((x) => {
      const section = $("#v-" + x);
      if (section) section.hidden = x !== v;
    });

  document.querySelectorAll(".customer-nav [data-view]").forEach((b) => {
    b.classList.toggle("on", b.dataset.view === v);
  });

  if (v === "dashboard") loadDashboard();
  if (v === "restaurants") loadRestaurants();
  if (v === "cart") renderCart();
  if (v === "orders") loadOrders();
  if (v === "reviews") loadReviews();
  if (v === "profile") { renderProfile(); loadAddresses(); }
  if (v === "cart") loadAddresses().then(() => { if (view === "cart") renderCart(); });
  if (v === "notifications") notificationPanel.load();
  if (v === "support") supportPanel.load();
}

document.querySelectorAll("[data-view]").forEach((b) => {
  b.addEventListener("click", () => show(b.dataset.view));
});

// ---------------- customer profile

function renderProfile() {
  $("#profileName").textContent = customerName;
  $("#profileEmail").textContent = user?.email || "Email not available";
  $("#profileFullName").value = user?.name || "";
  $("#profileEmailInput").value = user?.email || "";
  $("#profilePhone").value = user?.phone || "";
  $("#profileId").textContent = user?.id ?? "—";
  $("#profileCity").textContent = user?.city || "—";
  $("#profileCityInput").value = user?.city || "";
}

// ---------------- saved addresses (Settings)

async function loadAddresses() {
  if (isGuest) return;
  try { savedAddresses = await api("GET", "/api/customer/addresses"); } catch { savedAddresses = []; }
  renderAddressBook();
}

function renderAddressBook() {
  const icon = (l) => (l === "Work" ? "🏢" : l === "Home" ? "🏠" : "📍");
  $("#addrList").innerHTML = savedAddresses.length ? savedAddresses.map((a) => `
    <article class="addr-card ${a.is_default ? "is-default" : ""}">
      <span class="addr-ic">${icon(a.label)}</span>
      <div class="addr-body">
        <b>${esc(a.label)} ${a.is_default ? '<em class="addr-tag">Default</em>' : ""}</b>
        <p>${esc(addressLine(a))}</p>
        <div class="addr-row-actions">
          <button type="button" class="link-btn" data-addr-edit="${a.id}">Edit</button>
          ${a.is_default ? "" : `<button type="button" class="link-btn" data-addr-default="${a.id}">Set as default</button>`}
          <button type="button" class="link-btn danger" data-addr-del="${a.id}">Delete</button>
        </div>
      </div>
    </article>`).join("") : '<p class="muted-note">No saved addresses yet. Add one to check out faster.</p>';
}

let editingAddress = null;
function openAddressForm(a) {
  editingAddress = a || null;
  $("#addrForm").hidden = false;
  $("#addrFormTitle").textContent = a ? "Edit address" : "New address";
  $("#addrText").value = a?.address || "";
  $("#addrCity").value = a?.city || user?.city || "";
  $("#addrPin").value = a?.pin || "";
  $("#addrDefault").checked = !!a?.is_default || (!a && !savedAddresses.length);
  $("#addrForm").dataset.lat = a?.lat ?? "";
  $("#addrForm").dataset.lng = a?.lng ?? "";
  const label = a?.label || "Home";
  document.querySelectorAll("#addrForm .chip").forEach((c) => c.classList.toggle("on", c.dataset.label === label));
  $("#addrGeoStatus").textContent = "";
  $("#addrText").focus();
}

$("#addrNew").onclick = () => openAddressForm(null);
$("#addrCancel").onclick = () => { $("#addrForm").hidden = true; };
document.querySelectorAll("#addrForm .chip").forEach((c) => c.addEventListener("click", () => {
  document.querySelectorAll("#addrForm .chip").forEach((x) => x.classList.toggle("on", x === c));
}));
if (window.FoodieLocation) {
  FoodieLocation.bindButton($("#addrGeo"), (loc) => {
    $("#addrText").value = loc.address || loc.label || "";
    $("#addrCity").value = loc.city || loc.area || $("#addrCity").value;
    $("#addrPin").value = (loc.pin || "").replace(/\D/g, "").slice(0, 6);
    $("#addrForm").dataset.lat = loc.lat;
    $("#addrForm").dataset.lng = loc.lng;
  }, $("#addrGeoStatus"));
}

$("#addrForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const body = {
    label: form.querySelector(".chip.on")?.dataset.label || "Home",
    address: $("#addrText").value.trim(),
    city: $("#addrCity").value.trim(),
    pin: $("#addrPin").value.trim(),
    is_default: $("#addrDefault").checked,
    lat: form.dataset.lat || null,
    lng: form.dataset.lng || null
  };
  if (body.address.length < 6) return toast("Enter the full address (house no, street, area).");
  try {
    if (editingAddress) await api("PATCH", "/api/customer/addresses/" + editingAddress.id, body);
    else await api("POST", "/api/customer/addresses", body);
    form.hidden = true;
    addressChoice = "";
    await loadAddresses();
    toast("Address saved");
  } catch (err) { toast(err.message); }
});

$("#addrList").addEventListener("click", async (e) => {
  const edit = e.target.closest("[data-addr-edit]");
  const def = e.target.closest("[data-addr-default]");
  const del = e.target.closest("[data-addr-del]");
  try {
    if (edit) openAddressForm(savedAddresses.find((a) => a.id === Number(edit.dataset.addrEdit)));
    else if (def) { await api("PATCH", "/api/customer/addresses/" + def.dataset.addrDefault, { is_default: true }); addressChoice = ""; await loadAddresses(); }
    else if (del && confirm("Delete this address?")) { await api("DELETE", "/api/customer/addresses/" + del.dataset.addrDel); addressChoice = ""; await loadAddresses(); toast("Address deleted"); }
  } catch (err) { toast(err.message); }
});

$("#customerProfileForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const updated = await api("PATCH", "/api/customer/profile", {
      name: $("#profileFullName").value.trim(),
      phone: $("#profilePhone").value.trim(),
      city: $("#profileCityInput").value.trim()
    });
    user = { ...user, ...updated };
    customerName = user.name || "Customer";
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    $("#welcome").textContent = "Welcome, " + customerName + "!";
    $("#topName").textContent = customerName;
    $("#sideName").textContent = customerName;
    const initial = customerName.trim().charAt(0).toUpperCase() || "C";
    $("#sideAvatar").textContent = initial;
    $("#topAvatar").textContent = initial;
    $("#profileAvatar").textContent = initial;
    renderProfile();
    toast("Profile updated successfully");
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
});

// ---------------- restaurants and dashboard

function restaurantCard(r) {
  return `
    <button class="r-card" type="button"
      data-id="${Number(r.id)}" data-name="${esc(r.name)}">
      <span class="r-emoji">${esc(r.emoji || "🍽️")}</span>
      <b>${esc(r.name)}</b>
      <small>${esc(r.cuisine || "Restaurant")}${r.city ? " · " + esc(r.city) : ""}</small>
      <small>${r.rating ? "★ " + esc(r.rating) + " (" + esc(r.reviews || 0) + " reviews)" : "New restaurant"}
        ${r.price_for_two ? " · ₹" + esc(r.price_for_two) + " for two" : ""}
      </small>
      <small style="color:#16834b;font-weight:700">● OPEN</small>
    </button>`;
}

function renderRestaurantLists() {
  const search = ($("#restaurantSearch")?.value || "").trim().toLowerCase();
  const city = ($("#cityFilter")?.value || "").trim().toLowerCase();

  const near = (nearCity || "").toLowerCase();
  const rank = (r) => (near && (r.city || "").toLowerCase() === near ? 0 : 1);
  restaurantCache.sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));

  const filtered = restaurantCache.filter((r) => {
    const text = `${r.name || ""} ${r.city || ""} ${r.cuisine || ""}`.toLowerCase();
    return (!search || text.includes(search)) &&
      (!city || (r.city || "").toLowerCase() === city);
  });

  $("#restaurantCount").textContent = `${filtered.length} restaurant(s)`;

  $("#restList").innerHTML = filtered.length
    ? filtered.map(restaurantCard).join("")
    : '<p class="sub">No restaurants match your search. Try another name or city.</p>';

  $("#dashboardRestaurants").innerHTML = restaurantCache.length
    ? restaurantCache.slice(0, 8).map(restaurantCard).join("")
    : '<p class="sub">No restaurants are open yet. Check back soon!</p>';
}

function fillCityFilter() {
  const select = $("#cityFilter");
  const current = select.value;
  const cities = [...new Set(
    restaurantCache.map((r) => (r.city || "").trim()).filter(Boolean)
  )].sort();

  select.innerHTML = '<option value="">All Cities</option>' +
    cities.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");

  if (cities.includes(current)) select.value = current;
}

async function loadCustomerOffers() {
  const host = $("#customerOffersList");
  if (!host) return;

  try {
    const offers = await catalog("/offers");
    customerOffers = Array.isArray(offers) ? offers : [];
    if (!customerOffers.length) {
      host.innerHTML = '<p class="muted-count">No active offers right now.</p>';
      return;
    }

    host.innerHTML = offers.map(offer => {
      const value = Number(offer.discount_value || 0);
      const discount = offer.discount_type === "percentage"
        ? `${value}% OFF` : `₹${value} OFF`;
      const dishes = Array.isArray(offer.items) ? offer.items : [];

      return `
        <article class="white-panel" style="padding:18px;border-radius:14px">
          <div style="display:flex;justify-content:space-between;gap:12px;align-items:start;flex-wrap:wrap">
            <div>
              <span class="hero-kicker">${esc(offer.restaurant_name || "Foodie")}</span>
              <h3 style="margin:8px 0">${esc(offer.code || "SPECIAL OFFER")}</h3>
              <p>${esc(offer.description || "Special discount available")}</p>
            </div>
            <strong style="color:var(--orange,#f97316);font-size:20px">${discount}</strong>
          </div>
          <p class="muted-count" style="margin-top:10px">Valid until ${esc(offer.expiry || "—")}</p>
          ${dishes.length ? `
            <div style="display:grid;gap:9px;margin-top:12px">
              ${dishes.map(item => `
                <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;padding:9px 0;border-top:1px solid var(--line,#eee)">
                  <span>${esc(item.emoji || "🍽️")} ${esc(item.name)}</span>
                  <span style="white-space:nowrap">
                    <s style="color:var(--mute,#888)">₹${esc(item.price)}</s>
                    <strong style="margin-left:7px;color:var(--orange,#f97316)">₹${esc(item.offer_price)}</strong>
                  </span>
                </div>
              `).join("")}
            </div>
          ` : '<p class="muted-count" style="margin-top:10px">Applies to eligible dishes at this restaurant.</p>'}
        </article>`;
    }).join("");
  } catch (error) {
    host.innerHTML = '<p class="muted-count">Offers are temporarily unavailable.</p>';
    console.error("Customer offers:", error);
  }
}

async function fetchRestaurants() {
  const list = await catalog("/restaurants");
  restaurantCache = Array.isArray(list) ? list : [];
  fillCityFilter();
  renderRestaurantLists();
  return restaurantCache;
}

async function loadDashboard() {
  try {
    await fetchRestaurants();
  } catch (e) {
    toast(e.message);
  }
}

async function loadRestaurants() {
  $("#menuBox").hidden = true;
  $("#restList").hidden = false;
  $("#customerOffers").hidden = false;

  try {
    await Promise.all([fetchRestaurants(), loadCustomerOffers()]);
  } catch (e) {
    toast(e.message);
  }
}

async function openRestaurant(id, name) {
  try {
    const m = await catalog(`/restaurants/${id}/menu`);

    show("restaurants");
    $("#restList").hidden = true;
    $("#customerOffers").hidden = true;
    $("#menuBox").hidden = false;
    $("#menuTitle").textContent = m.restaurant || name || "Restaurant";

    $("#menuList").innerHTML = m.items.length
      ? m.items.map((i) => `
        <div class="m-row">
          <span class="food-image-wrap">
            ${i.image_url ? `<img class="food-image" src="${esc(i.image_url)}" alt="${esc(i.name)}" loading="lazy" onerror="this.hidden=true;this.nextElementSibling.hidden=false">` : ""}
            <span class="r-emoji" ${i.image_url ? "hidden" : ""}>${esc(i.emoji || "🍽️")}</span>
          </span>
          <span class="m-n">${esc(i.name)}</span>
          <b>₹${esc(i.price)}</b>
          <button class="btn-sm"
            data-add='${esc(JSON.stringify({
              id: i.id, name: i.name, emoji: i.emoji, price: i.price
            }))}'
            data-seller="${Number(id)}"
            data-rest="${esc(m.restaurant || name || "")}">Add</button>
        </div>`).join("")
      : '<p class="sub">This restaurant has not added dishes yet.</p>';
  } catch (e) {
    toast(e.message);
  }
}

$("#restList").onclick = (e) => {
  const card = e.target.closest(".r-card");
  if (card) openRestaurant(card.dataset.id, card.dataset.name);
};

$("#dashboardRestaurants").onclick = (e) => {
  const card = e.target.closest(".r-card");
  if (card) openRestaurant(card.dataset.id, card.dataset.name);
};

$("#backRest").onclick = () => {
  $("#menuBox").hidden = true;
  $("#restList").hidden = false;
  $("#customerOffers").hidden = false;
};

$("#menuList").onclick = (e) => {
  const b = e.target.closest("[data-add]");
  if (!b) return;

  const item = JSON.parse(b.dataset.add);
  const sid = +b.dataset.seller;

  if (cart.sellerId && cart.sellerId !== sid && cartCount() &&
      !confirm("Your cart has items from another restaurant. Start a new cart?")) {
    return;
  }

  if (cart.sellerId !== sid) {
    cart = { sellerId: sid, name: b.dataset.rest, lines: {} };
  }

  (cart.lines[item.id] ??= { ...item, qty: 0 }).qty++;
  updateCartBadge();
  toast(item.name + " added to cart");
};

function searchFromDashboard() {
  $("#restaurantSearch").value = $("#homeSearch").value.trim();
  $("#cityFilter").value = "";
  show("restaurants");
}

$("#homeSearchBtn").onclick = searchFromDashboard;
$("#homeSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter") searchFromDashboard();
});

$("#restaurantSearchBtn").onclick = renderRestaurantLists;
$("#restaurantSearch").addEventListener("input", renderRestaurantLists);
$("#restaurantSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter") renderRestaurantLists();
});
$("#cityFilter").onchange = renderRestaurantLists;
$("#statusFilter").onchange = renderRestaurantLists;

$("#clearFilters").onclick = () => {
  $("#restaurantSearch").value = "";
  $("#cityFilter").value = "";
  $("#statusFilter").value = "";
  renderRestaurantLists();
};

document.querySelectorAll("[data-category]").forEach((b) => {
  b.addEventListener("click", () => {
    $("#restaurantSearch").value = b.dataset.category;
    $("#cityFilter").value = "";
    show("restaurants");
  });
});

document.querySelectorAll("[data-promo]").forEach((b) => {
  b.addEventListener("click", () => {
    if (b.dataset.promo === "cart") return show("cart");
    $("#restaurantSearch").value = "";
    $("#cityFilter").value = "";
    show("restaurants");
  });
});

// ---------------- cart and checkout

function cartOfferDiscount(offer, lines) {
  if (!offer) return 0;

  const eligibleIds = new Set(
    (Array.isArray(offer.items) ? offer.items : []).map((item) => Number(item.id))
  );

  return lines.reduce((sum, line) => {
    if (offer.scope === "items" && !eligibleIds.has(Number(line.id))) return sum;

    const value = Number(offer.discount_value || 0);
    const perItem = offer.discount_type === "percentage"
      ? Math.round(line.price * value / 100)
      : value;

    return sum + Math.min(line.price, Math.max(0, perItem)) * line.qty;
  }, 0);
}

function cartOfferDiscount(offer, lines) {
  if (!offer) return 0;

  const eligibleIds = new Set(
    (Array.isArray(offer.items) ? offer.items : []).map((item) => Number(item.id))
  );

  return lines.reduce((sum, line) => {
    if (offer.scope === "items" && !eligibleIds.has(Number(line.id))) return sum;

    const value = Number(offer.discount_value || 0);
    const perItem = offer.discount_type === "percentage"
      ? Math.round(line.price * value / 100)
      : value;

    return sum + Math.min(line.price, Math.max(0, perItem)) * line.qty;
  }, 0);
}

function renderCart() {
  const lines = Object.values(cart.lines).filter((l) => l.qty > 0);

  if (!lines.length) {
    $("#cartBox").innerHTML = `
      <div style="text-align:center;padding:35px 15px">
        <div style="font-size:55px">🛒</div>
        <h2>Your Cart is Empty!</h2>
        <p class="sub">Looks like you haven't added anything to your cart yet.</p>
        <button class="btn" type="button" data-view="restaurants">Explore Restaurants</button>
      </div>`;
    $("#cartBox").querySelector("[data-view]").onclick = () => show("restaurants");
    return;
  }

  const offers = customerOffers.filter(
    (offer) => Number(offer.seller_id) === Number(cart.sellerId)
  );

  if (!offers.some((offer) => Number(offer.id) === Number(cart.offerId))) {
    cart.offerId = null;
  }

  const selectedOffer = offers.find(
    (offer) => Number(offer.id) === Number(cart.offerId)
  ) || null;

  const subtotal = cartTotal();
  const discount = cartOfferDiscount(selectedOffer, lines);
  const finalTotal = Math.max(0, subtotal - discount);

  const offerCards = offers.length ? offers.map((offer) => {
    const isApplied = selectedOffer && Number(selectedOffer.id) === Number(offer.id);
    const possibleSaving = cartOfferDiscount(offer, lines);
    const canApply = possibleSaving > 0;
    const discountLabel = offer.discount_type === "percentage"
      ? `${Number(offer.discount_value)}% OFF`
      : `₹${Number(offer.discount_value)} OFF`;

    return `
      <article class="coupon-card ${isApplied ? "coupon-applied" : ""} ${!canApply ? "coupon-unavailable" : ""}">
        <div class="coupon-side">
          <span class="coupon-percent">${offer.discount_type === "percentage" ? "%" : "₹"}</span>
          <span class="coupon-side-caption">OFFER</span>
        </div>
        <div class="coupon-content">
          <div class="coupon-topline">
            <span class="coupon-code">${esc(offer.code || "SPECIAL OFFER")}</span>
            ${isApplied ? '<span class="coupon-applied-tag">✓ APPLIED</span>' : ""}
          </div>
          <strong class="coupon-discount">${discountLabel}</strong>
          <p class="coupon-description">${esc(offer.description || "Enjoy a special discount on your order.")}</p>
          <div class="coupon-bottom">
            <span class="coupon-expiry">Valid till ${esc(offer.expiry || "Not specified")}</span>
            ${canApply
              ? `<span class="coupon-saving">${isApplied ? "You're saving" : "Save"} ₹${possibleSaving}</span>`
              : '<span class="coupon-unavailable-text">Add eligible dishes to use</span>'}
          </div>
        </div>
        <div class="coupon-action-wrap">
          ${isApplied
            ? `<button class="coupon-action coupon-remove" type="button" data-offer-action="remove">REMOVE</button>`
            : `<button class="coupon-action" type="button" data-offer-action="apply" data-offer-id="${Number(offer.id)}" ${!canApply ? "disabled" : ""}>APPLY</button>`}
        </div>
      </article>`;
  }).join("") : `
    <div class="coupon-empty">
      <span>🏷️</span>
      <div><b>No offers available right now</b><small>Check back later for exciting deals.</small></div>
    </div>`;

  $("#cartBox").innerHTML =
    `<div class="cart-items-heading"><span>YOUR ITEMS</span><span>${cartCount()} ITEM(S)</span></div>` +
    lines.map((l) => `
      <div class="m-row">
        <span class="r-emoji">${esc(l.emoji)}</span>
        <span class="m-n">${esc(l.name)}</span>
        <span class="qty">
          <button data-q="-1" data-id="${l.id}" type="button" aria-label="Decrease quantity">−</button>
          ${l.qty}
          <button data-q="1" data-id="${l.id}" type="button" aria-label="Increase quantity">+</button>
        </span>
        <b>₹${l.qty * l.price}</b>
      </div>`).join("") +
    `<section class="cart-offers">
       <div class="cart-offers-heading">
         <div class="cart-offers-icon">%</div>
         <div><h3>Offers & discounts</h3><p>Save more on your delicious order</p></div>
       </div>
       <div class="coupon-list">${offerCards}</div>
     </section>
     <section class="bill-card">
       <h3>Bill details</h3>
       <div class="bill-row"><span>Item total</span><span>₹${subtotal}</span></div>
       ${discount ? `<div class="bill-row bill-saving"><span>Coupon discount</span><strong>−₹${discount}</strong></div>` : ""}
       <div class="bill-divider"></div>
       <div class="bill-row bill-payable"><strong>To pay</strong><strong>₹${finalTotal}</strong></div>
       ${discount ? `<div class="savings-message">🎉 You're saving ₹${discount} on this order!</div>` : ""}
     </section>
     <section class="cart-address" aria-labelledby="addrTitle">
       <h3 id="addrTitle">Delivery address</h3>
       <div id="addrChoices" class="addr-choices"></div>
       <label class="addr-flat">Door / flat no. &amp; landmark <span>(optional)</span>
         <input id="addrFlat" maxlength="80" placeholder="e.g. Flat 302, near the temple" value="${esc(addressExtra)}"></label>
       <small id="addrStatus" class="fd-hint"></small>
     </section>
     ${isGuest ? '<p class="sub" style="margin:0 0 10px">You\'ll be asked to sign in or create an account when you place your order. Your cart is saved.</p>' : ""}
     <button class="btn cart-place-button" id="place" type="button">${isGuest ? "Sign in to place order" : "Place order"} · ₹${finalTotal}</button>`;

  renderAddressChoices();
  $("#addrFlat").addEventListener("input", (e) => { addressExtra = e.target.value; });}

$("#cartBox").onclick = async (e) => {
  const offerButton = e.target.closest("[data-offer-action]");
  if (offerButton) {
    if (offerButton.dataset.offerAction === "remove") {
      cart.offerId = null;
    } else {
      cart.offerId = Number(offerButton.dataset.offerId);
    }
    renderCart();
    return;
  }

  const q = e.target.closest("[data-q]");

  if (q) {
    const l = cart.lines[q.dataset.id];
    l.qty += +q.dataset.q;
    if (l.qty <= 0) delete cart.lines[q.dataset.id];
    updateCartBadge();
    renderCart();
    return;
  }

  if (!e.target.closest("#place")) return;

  const btn = e.target.closest("#place");
  if (!cartCount()) return toast("Your cart is empty.");
  if (isGuest) {                         // sign-in is only needed now, at checkout
    saveCart();
    return goLogin("/customer/#cart");
  }
  const address = chosenAddress();
  if (!address) return toast("Please choose or enter your delivery address.");

  btn.disabled = true;

  try {
    const order = await api("POST", "/api/customer/orders", {
      seller_id: cart.sellerId,
      address,
      offer_id: cart.offerId || null,
      items: Object.values(cart.lines).map((l) => ({
        menu_item_id: l.id,
        qty: l.qty
      }))
    });

    cart = { sellerId: null, name: "", lines: {}, offerId: null };
    addressDraft = "";
    addressExtra = "";
    updateCartBadge();
    $("#checkoutInvoiceMessage").textContent = `Order ${order.code} placed. Your invoice is ready.`;
    $("#checkoutInvoiceButton").dataset.invoice = order.id;
    $("#checkoutInvoice").hidden = false;
    show("orders");
  } catch (e) {
    toast(e.message);
    btn.disabled = false;
  }
};

// ---------------- orders and restaurant ratings

function updateOrderSummaries(list) {
  const active = list.filter((o) =>
    !["Delivered", "Cancelled"].includes(o.status)
  );
  const delivered = list.filter((o) => o.status === "Delivered");

  $("#totalOrders").textContent = list.length;
  $("#activeOrders").textContent = active.length;
  $("#deliveredOrders").textContent = delivered.length;
}

function reviewBlock(order, kind) {
  const delivery = kind === "rider";
  if (delivery && !order.rider) return "";
  const label = delivery ? "Delivery" : "Restaurant";
  const review = delivery ? order.rider_review : order.review;
  const draft = reviewDrafts.get(`${order.id}:${kind}`) || {};

  if (review) {
    return `<div class="rate"><b>${label} review · ★ ${Number(review.rating)}/5</b>
      <p>${esc(review.comment || "No written comment")}</p></div>`;
  }
  return `<div class="rate" data-review-order="${Number(order.id)}" data-review-kind="${kind}">
    <p class="muted-note">${delivery ? "How was your delivery?" : "How was your restaurant experience?"}</p>
    <div class="stars pick">
      ${[1, 2, 3, 4, 5].map((n) => `
        <button type="button" data-star="${n}" aria-label="${n} out of 5 stars"
          aria-pressed="${draft.rating === n}" class="${draft.rating >= n ? "on" : ""}">★</button>
      `).join("")}
    </div>
    <input class="rc" aria-label="${label} comment" placeholder="Comment (optional)"
      maxlength="500" value="${esc(draft.comment)}">
    <button type="button" class="btn-sm" data-submit-review>Submit ${label.toLowerCase()} review</button>
  </div>`;
}

function renderOrderList(list) {
  $("#orderList").innerHTML = list.length ? list.map((o) => `
    <div class="o-card">
      <div class="o-h">
        <div>
          <b>${esc(o.code)}</b> · ${esc(o.restaurant)}
          <small>${new Date(o.created_at).toLocaleString("en-IN")}</small>
        </div>
        <span class="tag t-${String(o.status).replace(/ /g, "")}">${esc(o.status)}</span>
      </div>
      <div class="o-items">
        ${o.items.map((i) => `${esc(i.emoji)} ${i.qty} × ${esc(i.name)}`).join("<br>")}
      </div>
      <div class="o-h">
        <b>₹${esc(o.total)}</b>
        ${o.rider ? `<small>Rider: ${esc(o.rider)}</small>` : ""}
      </div>
      ${o.has_invoice
        ? `<button class="btn-sm" data-invoice="${Number(o.id)}" type="button">View Invoice</button>`
        : ""}
      ${o.status === "Pending"
        ? `<button class="btn-sm no" data-cancel="${o.id}" type="button">Cancel order</button>`
        : ""}
      ${o.status === "Delivered" ? reviewBlock(o, "restaurant") + reviewBlock(o, "rider") : ""}
    </div>`).join("") : '<p class="sub">No orders yet. Your orders will appear here.</p>';
}

async function loadOrders() {
  try {
    const list = await api("GET", "/api/customer/orders");
    orderCache = Array.isArray(list) ? list : [];
    renderOrderList(orderCache);
    updateOrderSummaries(orderCache);
    renderReviewSummaries(orderCache);
  } catch (e) {
    toast(e.message);
  }
}

async function viewOrderInvoice(button) {
  button.disabled = true;
  try {
    await openInvoicePreview(() => api("GET", `/api/customer/orders/${button.dataset.invoice}/invoice`));
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

$("#checkoutInvoiceButton").onclick = (event) => viewOrderInvoice(event.currentTarget);

$("#orderList").onclick = async (e) => {
  const invoiceButton = e.target.closest("[data-invoice]");
  if (invoiceButton) return viewOrderInvoice(invoiceButton);

  const c = e.target.closest("[data-cancel]");
  if (!c) return;
  try {
    if (!confirm("Cancel this order?")) return;
    await api("POST", `/api/customer/orders/${c.dataset.cancel}/cancel`);
    toast("Order cancelled");
    await loadOrders();
  } catch (e) {
    toast(e.message);
  }
};

// ---------------- customer reviews

function renderReviewSummaries(list) {
  const delivered = list.filter((order) => order.status === "Delivered");
  const riderOrders = delivered.filter((order) => order.rider);

  $("#restaurantReviewCount").textContent = delivered.filter((order) => order.review).length;
  $("#riderReviewCount").textContent = riderOrders.filter((order) => order.rider_review).length;
  $("#eligibleReviewCount").textContent = delivered.filter((order) =>
    !order.review || (order.rider && !order.rider_review)).length;

  for (const [selector, orders, kind] of [
    ["#restaurantReviewList", delivered, "restaurant"],
    ["#riderReviewList", riderOrders, "rider"]
  ]) {
    $(selector).innerHTML = orders.length ? orders.map((order) => `
      <article class="o-card">
        <b>${esc(order.code)} · ${esc(kind === "rider" ? order.rider : order.restaurant)}</b>
        ${reviewBlock(order, kind)}
      </article>`).join("") : '<p class="muted-note">No delivered orders available to review yet.</p>';
  }
}

function reviewDraftFor(form) {
  const key = `${form.dataset.reviewOrder}:${form.dataset.reviewKind}`;
  if (!reviewDrafts.has(key)) reviewDrafts.set(key, {});
  return reviewDrafts.get(key);
}

document.addEventListener("input", (event) => {
  const form = event.target.closest("[data-review-order]");
  if (form && event.target.matches(".rc")) reviewDraftFor(form).comment = event.target.value;
});

document.addEventListener("click", async (event) => {
  const form = event.target.closest("[data-review-order]");
  if (!form) return;
  const star = event.target.closest("[data-star]");
  const submit = event.target.closest("[data-submit-review]");
  if (!star && !submit) return;

  const draft = reviewDraftFor(form);
  if (star) {
    draft.rating = Number(star.dataset.star);
    form.querySelectorAll("[data-star]").forEach((button) => {
      const value = Number(button.dataset.star);
      button.classList.toggle("on", value <= draft.rating);
      button.setAttribute("aria-pressed", String(value === draft.rating));
    });
    return;
  }

  if (!draft.rating) return toast("Tap a star rating first");
  const { reviewOrder, reviewKind } = form.dataset;
  const endpoint = reviewKind === "rider" ? "rider-review" : "review";
  submit.disabled = true;
  try {
    await api("POST", `/api/customer/orders/${reviewOrder}/${endpoint}`, {
      rating: draft.rating,
      comment: form.querySelector(".rc").value
    });
    reviewDrafts.delete(`${reviewOrder}:${reviewKind}`);
    toast(reviewKind === "rider" ? "Delivery review submitted" : "Restaurant review submitted");
    if (view === "reviews") await loadReviews();
    if (view === "orders") await loadOrders();
  } catch (error) {
    toast(error.message);
  } finally {
    submit.disabled = false;
  }
});

async function loadReviews() {
  try {
    const list = await api("GET", "/api/customer/orders");
    orderCache = Array.isArray(list) ? list : [];
    renderReviewSummaries(orderCache);
  } catch (e) {
    toast(e.message);
  }
}

// ---------------- notifications

const notificationPanel = isGuest ? { load() {} } : setupPanelNotifications({
  role: "customer",
  api,
  isActive: () => view === "notifications",
  buttonClass: "btn-sm",
  onCounts: ({ total, unread }) => {
    $("#totalNotifications").textContent = total;
    $("#unreadNotifications").textContent = unread;
    $("#readNotifications").textContent = total - unread;
  }
});

// ---------------- help & support

const supportPanel = isGuest ? { load() {} } : setupPanelSupport({
  role: "customer",
  api,
  mount: "#supportMount",
  isActive: () => view === "support"
});
// show a badge on the menu when the admin has replied
const supportBadge = async () => {
  try {
    const { unread } = await api("GET", "/api/customer/support");
    const b = $("#supportBadge");
    b.textContent = unread; b.hidden = !unread;
  } catch (e) { /* ignore */ }
};
if (!isGuest) {
  supportBadge();
  setInterval(() => { if (!document.hidden) supportBadge(); }, 20000);
  window.addEventListener("foodie:support-created", supportBadge);
}

// ---------------- live order status refresh

setInterval(() => {
  if (view === "orders" && !document.activeElement.matches("input")) {
    loadOrders();
  }
}, 8000);

// Location: detect once (the browser asks permission), show it in the top bar, rank nearby restaurants first.
if (window.FoodieLocation) {
  FoodieLocation.chip($("#locChip"), {
    auto: true,
    onChange: (loc) => {
      nearCity = loc.city || "";
      if (restaurantCache.length) renderRestaurantLists();
    },
    onError: (e) => toast(e.message)
  });
}

updateCartBadge();
const startView = location.hash.slice(1);
show(["dashboard", "restaurants", "cart", ...PRIVATE_VIEWS].includes(startView) ? startView : "dashboard");
