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
const PRIVATE_VIEWS = ["orders", "track", "reviews", "profile", "notifications", "support"];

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
let addressDraft = "";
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
$("#dashboardGreeting").textContent = isGuest ? "Hungry? Let's find something great 👋" : "Welcome back, " + customerName + "! 👋";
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

if (isGuest) {
  // Browsing as a visitor: swap account controls for "Sign in".
  $("#logout").hidden = true;
  $("#signinSide").hidden = false;
  $("#signinSide").onclick = () => goLogin();
  $("#topBell").hidden = true;
  $("#topProfile").hidden = true;
  $("#topSignin").hidden = false;
  $("#topSignin").href = "login.html?next=" + encodeURIComponent("/customer/");
  document.querySelectorAll('.customer-nav [data-view="orders"], .customer-nav [data-view="reviews"], .customer-nav [data-view="profile"], .customer-nav [data-view="notifications"], .customer-nav [data-view="support"]')
    .forEach((b) => { b.title = "Sign in to use this"; });
  document.querySelector(".customer-side-profile small").textContent = "Browsing as guest";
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

  ["dashboard", "restaurants", "cart", "orders", "track", "reviews", "profile", "notifications", "support"]
    .forEach((x) => {
      const section = $("#v-" + x);
      if (section) section.hidden = x !== v;
    });

  document.querySelectorAll(".customer-nav [data-view]").forEach((b) => {
    b.classList.toggle("on", b.dataset.view === v);
  });

  if (v === "dashboard") loadDashboard();
  if (v === "restaurants") loadRestaurants();
  if (v === "cart") { renderCart(); loadCartTracker(); }
  if (v === "orders") loadOrders();
  if (v !== "track") stopTracking();
  if (v === "track") startTracking();
  if (v === "reviews") loadReviews();
  if (v === "profile") renderProfile();
  if (v === "notifications") notificationPanel.load();
  if (v === "support") supportPanel.load();
}

document.querySelectorAll("[data-view]").forEach((b) => {
  b.addEventListener("click", () => show(b.dataset.view));
});

// ---------------- saved addresses (managed in Profile, picked at checkout)

let addresses = [];

async function loadAddresses() {
  if (isGuest) return;
  try { addresses = await api("GET", "/api/customer/addresses"); } catch { /* keep the last list */ }
  renderAddresses();
  if (view === "cart") renderCart();
}

function renderAddresses() {
  const box = $("#addressList");
  if (!box) return;
  box.innerHTML = addresses.length ? addresses.map((a) => `
    <article class="address-card ${a.is_default ? "is-default" : ""}">
      <span class="addr-pin" aria-hidden="true">${a.label === "Work" ? "💼" : a.label === "Home" ? "🏠" : "📍"}</span>
      <div class="addr-body">
        <strong>${esc(a.label)} ${a.is_default ? '<em class="addr-default">Default</em>' : ""}</strong>
        <p>${esc(a.address)}</p>
      </div>
      <div class="addr-btns">
        ${a.is_default ? "" : `<button type="button" class="text-action" data-addr-default="${a.id}">Set default</button>`}
        <button type="button" class="text-action danger" data-addr-delete="${a.id}">Delete</button>
      </div>
    </article>`).join("")
    : '<p class="sub address-empty">No saved addresses yet. Add your first one below.</p>';
}

$("#addressList")?.addEventListener("click", async (e) => {
  const def = e.target.closest("[data-addr-default]");
  const del = e.target.closest("[data-addr-delete]");
  if (!def && !del) return;
  try {
    if (def) {
      await api("PATCH", "/api/customer/addresses/" + def.dataset.addrDefault, { is_default: true });
      toast("Default address updated");
    } else {
      if (!confirm("Delete this address?")) return;
      await api("DELETE", "/api/customer/addresses/" + del.dataset.addrDelete);
      toast("Address deleted");
    }
    await loadAddresses();
  } catch (err) { toast(err.message); }
});

$("#addressForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.currentTarget.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    await api("POST", "/api/customer/addresses", { label: $("#addrLabel").value, address: $("#addrText").value });
    $("#addrText").value = "";
    $("#addrMsg").textContent = "";
    toast("Address saved");
    await loadAddresses();
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; }
});

if (window.FoodieLocation && $("#addrLoc")) {
  FoodieLocation.bindButton($("#addrLoc"), (loc) => { $("#addrText").value = loc.address || loc.label || ""; }, $("#addrMsg"));
}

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
    $("#dashboardGreeting").textContent = "Welcome back, " + customerName + "! 👋";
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
    ? restaurantCache.slice(0, 6).map(restaurantCard).join("")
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
     <div class="field cart-address">
       <label for="addr" style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">Delivery address
         <button type="button" class="fd-geo-btn" id="useLoc">📍 Use my current location</button></label>
       ${addresses.length ? `<div class="saved-addr" id="savedAddr">${addresses.map((a) => `
         <button type="button" class="addr-chip" data-saved-addr="${a.id}"><b>${a.label === "Work" ? "💼" : a.label === "Home" ? "🏠" : "📍"} ${esc(a.label)}</b><span>${esc(a.address)}</span></button>`).join("")}</div>`
         : (isGuest ? "" : '<small class="fd-hint">Tip: save addresses in My Profile and pick them here in one tap.</small>')}
       <input id="addr" placeholder="House no, street, area, city" maxlength="300" value="${esc(addressDraft)}" autocomplete="street-address">
       <small id="addrStatus" class="fd-hint"></small>
     </div>
     ${isGuest ? '<p class="sub" style="margin:0 0 10px">You\'ll be asked to sign in or create an account when you place your order. Your cart is saved.</p>' : ""}
     <button class="btn cart-place-button" id="place" type="button">${isGuest ? "Sign in to place order" : "Place order"} · ₹${finalTotal}</button>`;

  const addr = $("#addr");
  const markSaved = () => document.querySelectorAll("[data-saved-addr]").forEach((b) => {
    const a = addresses.find((x) => String(x.id) === b.dataset.savedAddr);
    b.classList.toggle("on", !!a && a.address === addressDraft.trim());
  });
  addr.addEventListener("input", () => { addressDraft = addr.value; markSaved(); });
  $("#savedAddr")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-saved-addr]");
    const a = chip && addresses.find((x) => String(x.id) === chip.dataset.savedAddr);
    if (!a) return;
    addressDraft = a.address;
    addr.value = a.address;
    markSaved();
  });
  if (!addressDraft && addresses.length) {
    addressDraft = (addresses.find((x) => x.is_default) || addresses[0]).address;
    addr.value = addressDraft;
  }
  markSaved();
  if (!addressDraft) {
    const loc = window.FoodieLocation?.saved();
    if (loc?.address) { addressDraft = loc.address; addr.value = addressDraft; }
    else if (user?.city) { addr.placeholder = "House no, street, area, " + user.city; }
  }
  if (window.FoodieLocation) {
    FoodieLocation.bindButton($("#useLoc"), (loc) => {
      addressDraft = loc.address || loc.label;
      addr.value = addressDraft;
    }, $("#addrStatus"));
  }
}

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
  const address = $("#addr").value.trim();

  if (!address) return toast("Please enter your delivery address.");
  if (!cartCount()) return toast("Your cart is empty.");
  if (isGuest) {                         // sign-in is only needed now, at checkout
    saveCart();
    return goLogin("/customer/#cart");
  }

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
      ${o.status !== "Cancelled"
        ? `<button class="btn-sm track-btn" data-track="${Number(o.id)}" type="button">📍 ${o.status === "Delivered" ? "View trip" : "Track order"}</button>`
        : ""}
      ${["Delivered", "Cancelled"].includes(o.status)
        ? `<button class="btn-sm reorder-btn" data-reorder="${Number(o.id)}" type="button">↻ Reorder</button>`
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

// ---------------- reorder: put a past order's dishes back in the cart at today's menu prices

async function reorder(button) {
  const order = orderCache.find((o) => o.id === Number(button.dataset.reorder));
  if (!order) return;
  button.disabled = true;
  try {
    const menu = await api("GET", `/api/customer/restaurants/${order.seller_id}/menu`);
    const byName = new Map((menu.items || []).map((m) => [String(m.name).trim().toLowerCase(), m]));
    const lines = {};
    const missing = [];
    for (const it of order.items) {
      const m = byName.get(String(it.name).trim().toLowerCase());
      if (!m) { missing.push(it.name); continue; }
      lines[m.id] = {
        id: m.id, name: m.name, emoji: m.emoji, price: m.price,
        qty: Math.min(20, (lines[m.id]?.qty || 0) + it.qty)
      };
    }
    if (!Object.keys(lines).length) {
      return toast("Sorry, none of these dishes are available right now.");
    }
    if (cart.sellerId && cart.sellerId !== order.seller_id && cartCount() &&
        !confirm("Your cart has items from another restaurant. Replace it with this order?")) {
      return;
    }
    cart = { sellerId: order.seller_id, name: order.restaurant, lines, offerId: null };
    updateCartBadge();
    toast(missing.length
      ? `Added to cart. Not available now: ${missing.join(", ")}`
      : `${order.code} added to your cart`);
    show("cart");
  } catch (err) {
    toast(err.message || "Could not reorder. This restaurant may be unavailable.");
  } finally {
    button.disabled = false;
  }
}

$("#orderList").onclick = async (e) => {
  const trackButton = e.target.closest("[data-track]");
  if (trackButton) return openTracking(Number(trackButton.dataset.track));
  const reorderButton = e.target.closest("[data-reorder]");
  if (reorderButton) return reorder(reorderButton);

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

// ---------------- order status tracker shown on the cart page

const TRACK_STEPS = ["Order placed", "Preparing", "Out for delivery", "Delivered"];
const trackStage = (status) => ({
  Pending: 0, Accepted: 0, Preparing: 1, "Ready for Pickup": 1, "Out for Delivery": 2, Delivered: 3
}[status] ?? 0);
const trackNote = (o) => ({
  Pending: "Waiting for the restaurant to accept",
  Accepted: "Accepted by the restaurant",
  Preparing: "Your food is being prepared",
  "Ready for Pickup": "Ready, waiting for a rider",
  "Out for Delivery": o.rider ? `${o.rider} is on the way` : "On the way to you",
  Delivered: "Delivered. Enjoy your meal!"
}[o.status] || o.status);

function renderCartTracker(list) {
  const box = $("#cartTracker");
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  const rows = list
    .filter((o) => o.status !== "Cancelled" &&
      (o.status !== "Delivered" || new Date(o.created_at).getTime() > dayAgo))
    .slice(0, 5);
  box.hidden = !rows.length;
  if (!rows.length) { box.innerHTML = ""; return; }
  box.innerHTML = `
    <div class="tracker-head">
      <div><h2>Track your orders</h2><p>Live status of your recent orders.</p></div>
      <button class="text-action" type="button" data-view="orders">All orders →</button>
    </div>
    ${rows.map((o) => {
      const stage = trackStage(o.status);
      return `<article class="track-card" data-status="${esc(o.status)}">
        <div class="track-top">
          <div><b>${esc(o.code)}</b> · ${esc(o.restaurant)}<small>${esc(trackNote(o))}</small></div>
          <span class="tag t-${String(o.status).replace(/ /g, "")}">${esc(o.status)}</span>
        </div>
        <button class="btn-sm track-live" data-track="${Number(o.id)}" type="button">📍 Track live on map</button>
        <ol class="track-steps" style="--stage:${stage}">
          ${TRACK_STEPS.map((label, i) => `
            <li class="${i < stage ? "done" : i === stage ? "now" : ""}"><i>${i < stage || (i === stage && stage === 3) ? "✓" : i + 1}</i><span>${label}</span></li>`).join("")}
        </ol>
      </article>`;
    }).join("")}`;
  box.querySelector("[data-view]").onclick = () => show("orders");
  box.querySelectorAll("[data-track]").forEach((b) => { b.onclick = () => openTracking(Number(b.dataset.track)); });
}

async function loadCartTracker() {
  if (isGuest) { $("#cartTracker").hidden = true; return; }
  try {
    const list = await api("GET", "/api/customer/orders");
    orderCache = Array.isArray(list) ? list : orderCache;
    renderCartTracker(orderCache);
  } catch { /* keep what is shown */ }
}

// ---------------- live order status refresh

setInterval(() => {
  if (document.hidden || document.activeElement.matches("input")) return;
  if (view === "orders") loadOrders();
  if (view === "cart") loadCartTracker();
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

// ---------------- live tracking map (animated SVG: restaurant -> rider -> your door)

const SVGNS = "http://www.w3.org/2000/svg";
const TRIP_MINUTES = 18;              // simulated door-to-door time once the rider has picked the order up
let trackId = null, trackOrder = null, trackRaf = 0, trackPoll = 0, trackGeo = null;

const seeded = (n) => { let x = Math.sin(n * 9301 + 49297) * 233280; return () => ((x = Math.sin(x) * 233280) % 1 + 1) % 1; };
const svgEl = (tag, attrs = {}, parent) => {
  const el = document.createElementNS(SVGNS, tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  if (parent) parent.appendChild(el);
  return el;
};

function openTracking(id) {
  trackId = id;
  show("track");
}

function stopTracking() {
  cancelAnimationFrame(trackRaf); clearInterval(trackPoll);
  trackRaf = 0; trackPoll = 0;
}

async function startTracking() {
  if (!trackId) return show("orders");
  stopTracking();
  await refreshTracking(true);
  trackPoll = setInterval(() => { if (!document.hidden) refreshTracking(false); }, 8000);
}

async function refreshTracking(rebuild) {
  try {
    const list = await api("GET", "/api/customer/orders");
    orderCache = Array.isArray(list) ? list : orderCache;
    const o = orderCache.find((x) => x.id === trackId);
    if (!o) { toast("Order not found"); return show("orders"); }
    const first = !trackOrder || trackOrder.id !== o.id;
    trackOrder = o;
    if (rebuild || first) buildTrackMap(o);
    paintTracking(o);
  } catch (e) { toast(e.message); }
}

function buildTrackMap(o) {
  const svg = $("#lt-map");
  svg.innerHTML = "";
  const rnd = seeded(o.id);
  // streets
  const g = svgEl("g", { class: "lt-streets" }, svg);
  for (let x = -20; x < 430; x += 38 + Math.floor(rnd() * 22)) svgEl("line", { x1: x, y1: 0, x2: x + (rnd() * 24 - 12), y2: 420 }, g);
  for (let y = -10; y < 430; y += 34 + Math.floor(rnd() * 24)) svgEl("line", { x1: 0, y1: y, x2: 400, y2: y + (rnd() * 20 - 10) }, g);
  for (let i = 0; i < 3; i++) svgEl("line", { x1: rnd() * 400, y1: 0, x2: rnd() * 400, y2: 420, class: "lt-main" }, g);
  const park = svgEl("rect", { x: 250 + rnd() * 40, y: 60 + rnd() * 30, width: 80, height: 70, rx: 14, class: "lt-park" }, svg);
  // route: restaurant (lower left) -> home (upper right), right-angled like city streets
  const R = { x: 60 + rnd() * 50, y: 300 + rnd() * 60 }, H = { x: 290 + rnd() * 60, y: 70 + rnd() * 40 };
  const m1 = 150 + rnd() * 60, m2 = 190 + rnd() * 50, m3 = 170 + rnd() * 60;
  const d = `M${R.x} ${R.y} L${R.x} ${m2 + 60} L${m1} ${m2 + 60} L${m1} ${m3} L${H.x - 40} ${m3} L${H.x - 40} ${H.y} L${H.x} ${H.y}`;
  const base = svgEl("path", { d, class: "lt-route-base" }, svg);
  const done = svgEl("path", { d, class: "lt-route-done" }, svg);
  const len = base.getTotalLength();
  done.style.strokeDasharray = len; done.style.strokeDashoffset = len;
  // pins
  const rest = svgEl("g", { class: "lt-pin", transform: `translate(${R.x} ${R.y})` }, svg);
  svgEl("circle", { r: 16, class: "lt-pulse" }, rest);
  svgEl("circle", { r: 14, class: "lt-pin-bg" }, rest);
  svgEl("text", { class: "lt-emoji", "text-anchor": "middle", y: 6 }, rest).textContent = "🍽️";
  const home = svgEl("g", { class: "lt-pin", transform: `translate(${H.x} ${H.y})` }, svg);
  svgEl("circle", { r: 15, class: "lt-pin-home" }, home);
  svgEl("text", { class: "lt-emoji", "text-anchor": "middle", y: 6 }, home).textContent = "🏠";
  // rider
  const rider = svgEl("g", { class: "lt-rider-marker" }, svg);
  svgEl("ellipse", { cx: 0, cy: 14, rx: 14, ry: 4, class: "lt-shadow" }, rider);
  const flip = svgEl("g", {}, rider);
  svgEl("text", { class: "lt-scooter", "text-anchor": "middle", y: 10 }, flip).textContent = "🛵";
  trackGeo = { base, done, len, rider, flip, R, H, lastX: R.x };
}

function trackProgress(o) {
  if (o.status === "Delivered") return 1;
  if (o.status !== "Out for Delivery") return 0;
  const key = "foodie.track." + o.id;
  let t0 = Number(localStorage.getItem(key));
  if (!t0) { t0 = Date.now(); try { localStorage.setItem(key, String(t0)); } catch {} }
  return Math.min(0.96, (Date.now() - t0) / (TRIP_MINUTES * 60000));
}

function paintTracking(o) {
  const stage = trackStage(o.status);
  const headline = {
    Pending: "Waiting for the restaurant", Accepted: "Restaurant accepted your order",
    Preparing: "Your food is being prepared", "Ready for Pickup": "Food is ready, finding a rider",
    "Out for Delivery": "Order is on the way", Delivered: "Order delivered", Cancelled: "Order cancelled"
  }[o.status] || o.status;
  $("#lt-title").textContent = `${o.code} · ${o.restaurant}`;
  $("#lt-sub").textContent = o.status === "Delivered" ? "This trip is complete." : "Live map of your delivery.";
  $("#lt-headline").textContent = headline;
  $("#lt-addr").textContent = o.address || "Your saved address";
  $("#lt-share-for").textContent = `Send ${o.code} tracking to a friend or family member`;
  $("#liveTrack").dataset.status = o.status;

  $("#lt-steps").innerHTML = TRACK_STEPS.map((label, i) => `
    <li class="${i < stage || o.status === "Delivered" ? "done" : i === stage ? "now" : ""}"><i>${i < stage || o.status === "Delivered" ? "✓" : i + 1}</i><span>${label}</span></li>`).join("");

  const phone = o.rider_phone ? String(o.rider_phone).replace(/\D/g, "") : "";
  $("#lt-rider").innerHTML = o.rider ? `
    <div class="lt-avatar">${esc(o.rider.trim().charAt(0).toUpperCase())}</div>
    <div class="lt-rider-info"><b>${esc(o.rider)}</b><small>Your delivery partner</small></div>
    ${phone ? `<a class="lt-call" href="tel:+91${phone}" aria-label="Call ${esc(o.rider)}">📞</a>` : ""}`
    : `<div class="lt-avatar wait">🛵</div><div class="lt-rider-info"><b>Delivery partner not assigned yet</b><small>You will see them here once a rider picks up your order.</small></div>`;

  stopRaf();
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tick = () => {
    const t = trackGeo; if (!t || !trackOrder) return;
    const p = trackProgress(trackOrder);
    const at = t.base.getPointAtLength(t.len * p);
    const ahead = t.base.getPointAtLength(Math.min(t.len, t.len * p + 2));
    t.rider.setAttribute("transform", `translate(${at.x} ${at.y - 6})`);
    if (Math.abs(ahead.x - at.x) > .1) t.flip.setAttribute("transform", ahead.x < at.x ? "scale(-1 1)" : "scale(1 1)");
    t.done.style.strokeDashoffset = t.len * (1 - p);
    const left = Math.max(1, Math.ceil((1 - p) * TRIP_MINUTES));
    $("#lt-eta").textContent = trackOrder.status === "Delivered" ? "Delivered ✓"
      : trackOrder.status === "Out for Delivery" ? `${left} min${left === 1 ? "" : "s"} • On time`
      : trackOrder.status === "Cancelled" ? "Cancelled" : "Preparing • ETA after pickup";
    $("#liveTrack").classList.toggle("is-moving", trackOrder.status === "Out for Delivery");
    if (trackView() && trackOrder.status === "Out for Delivery") trackRaf = reduce ? setTimeout(tick, 5000) : requestAnimationFrame(tick);
  };
  tick();
}
const trackView = () => view === "track";
const stopRaf = () => { cancelAnimationFrame(trackRaf); clearTimeout(trackRaf); trackRaf = 0; };

$("#lt-refresh").onclick = () => refreshTracking(false);
$("#lt-locate").onclick = () => { toast(trackOrder?.address ? "Delivering to: " + trackOrder.address : "Delivery address not available"); };
$("#lt-share").onclick = async () => {
  if (!trackOrder) return;
  const text = `Track my Foodie order ${trackOrder.code} from ${trackOrder.restaurant}: status is "${trackOrder.status}".`;
  try {
    if (navigator.share) await navigator.share({ title: "Foodie order tracking", text, url: location.origin + "/customer/" });
    else { await navigator.clipboard.writeText(text); toast("Tracking message copied"); }
  } catch { /* cancelled */ }
};

loadAddresses();
updateCartBadge();
const startView = location.hash.slice(1);
show(["dashboard", "restaurants", "cart", ...PRIVATE_VIEWS].includes(startView) ? startView : "dashboard");
