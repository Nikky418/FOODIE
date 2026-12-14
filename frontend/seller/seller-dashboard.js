const TOKEN = "foodie.seller.token";
const $ = (s) => document.querySelector(s);

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

let me = null;
let ordersCache = [];
let menuCache = [];
let currentView = "dashboard";

function toast(message) {
  const t = $("#toast");
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.remove("show"), 2400);
}

function logout() {
  localStorage.removeItem(TOKEN);
  location.href = "seller-account.html";
}

async function api(method, path, body) {
  const form = body instanceof FormData;
  const headers = { Authorization: "Bearer " + localStorage.getItem(TOKEN) };
  if (!form) headers["Content-Type"] = "application/json";

  const res = await fetch(path, {
    method,
    headers,
    body: form || !body ? body : JSON.stringify(body)
  });

  const data = await res.json().catch(() => ({}));

  if (res.status === 401) logout();
  if (res.status === 404 && path === "/api/seller/menu/with-photo") {
    throw new Error("Restart FOODIE from the updated project folder, then refresh this page and try again.");
  }
  if (!res.ok) throw new Error(data.error || "Request failed");

  return data;
}

const approved = () => me && me.status === "Approved";

function money(value) {
  return "₹" + Number(value || 0).toLocaleString("en-IN");
}

function dateText(value) {
  if (!value) return " ";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? " " : d.toLocaleString("en-IN");
}

function initials(value) {
  return String(value || "S").trim().charAt(0).toUpperCase() || "S";
}

// --------------------------------------------------
// Page navigation
// --------------------------------------------------

const pageInfo = {
  dashboard: ["Dashboard Overview", "Monitor your restaurant performance."],
  restaurant: ["Restaurant Information", "View and manage your restaurant details."],
  menu: ["Menu Management", "Manage the food items offered by your restaurant."],
  orders: ["Order Management", "View and manage your restaurant orders."],
  offers: ["Offers & Discounts", "Create offers to grow your restaurant business."],
  reviews: ["Customer Reviews", "Monitor your customer feedback."],
  notifications: ["Notifications", "View your latest updates and alerts."],
  support: ["Help & Support", "Raise a request and the Foodie admin team will reply here."],
  profile: ["My Profile", "Manage your seller account information."]
};

const notificationPanel = setupPanelNotifications({
  role: "seller",
  api,
  isActive: () => currentView === "notifications",
  buttonClass: "action-btn"
});

const supportPanel = setupPanelSupport({
  role: "seller",
  api,
  mount: "#supportMount",
  isActive: () => currentView === "support"
});
const refreshSupportBadge = async () => {
  try {
    const { unread } = await api("GET", "/api/seller/support");
    const b = $("#supportBadge");
    b.textContent = unread; b.hidden = !unread;
  } catch (e) { /* ignore */ }
};
refreshSupportBadge();
setInterval(() => { if (!document.hidden) refreshSupportBadge(); }, 20000);
window.addEventListener("foodie:support-created", refreshSupportBadge);

async function loadSellerReviews() {
  const summary = $("#sellerReviewSummary");
  try {
    const { reviews, count, average } = await api("GET", "/api/seller/reviews");
    summary.textContent = count ? `★ ${average}/5 · ${count} restaurant review${count === 1 ? "" : "s"}`
      : "No restaurant reviews yet.";
    $("#sellerReviewList").innerHTML = reviews.map((review) => `
      <article class="order-card">
        <div class="order-top"><strong>${esc(review.customer)} · ${esc(review.order)}</strong>
          <span>★ ${Number(review.rating)}/5</span></div>
        <div class="order-meta">${esc(dateText(review.created_at))}</div>
        <p>${esc(review.comment || "No written comment")}</p>
      </article>`).join("");
  } catch (error) {
    summary.textContent = error.message;
  }
}

function showView(view) {
  if (!pageInfo[view]) return;

  currentView = view;

  document.querySelectorAll(".page-view").forEach((section) => {
    section.hidden = section.id !== "view-" + view;
  });

  document.querySelectorAll(".nav-link[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });

  $("#pageTitle").textContent = pageInfo[view][0];
  $("#pageSubtitle").textContent = pageInfo[view][1];

  if (view === "reviews") loadSellerReviews();
  if (view === "notifications") notificationPanel.load();
  if (view === "support") supportPanel.load();
  if (view === "orders") loadOrders().catch((e) => toast(e.message));
  if (view === "menu") loadMenu().catch((e) => toast(e.message));
  if (view === "offers") loadSellerOffers().catch((e) => toast(e.message));
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (!button) return;
  showView(button.dataset.view);
});

// --------------------------------------------------
// Registration banner
// --------------------------------------------------

function renderBanner() {
  const b = $("#banner");

  if (approved()) {
    b.hidden = true;
    return;
  }

  b.hidden = false;
  b.className = "registration-banner" +
    (me.status === "Rejected" ? " bad" : "");

  b.innerHTML = me.status === "Rejected"
    ? `<b>Registration rejected.</b> Reason: ${esc(me.reject_reason || "Not given")}.`
    : `<b>Waiting for admin approval.</b> Your registration ID is <b>${esc(me.registration_id || "Pending")}</b>. Orders and menu actions unlock after approval.`;
}

// --------------------------------------------------
// Seller identity
// --------------------------------------------------

function renderIdentity() {
  const owner = me.owner || "Seller";
  const restaurant = me.restaurant || "Your Restaurant";

  $("#who").textContent = restaurant + "   " + owner;
  $("#sideName").textContent = owner;
  $("#welcomeName").textContent = owner;
  $("#welcomeRestaurant").textContent = restaurant;

  $("#sideAvatar").textContent = initials(owner);
  $("#topAvatar").textContent = initials(owner);
}

// --------------------------------------------------
// Restaurant availability
// --------------------------------------------------

function renderAvailability() {
  const section = $("#availability");
  const text = $("#availabilityText");
  const btn = $("#availabilityBtn");

  if (!approved()) {
    section.hidden = true;
    return;
  }

  section.hidden = false;

  if (!me.active) {
    text.textContent =
      "Your restaurant has been deactivated by admin. Contact admin for assistance.";
    btn.textContent = "Deactivated by Admin";
    btn.disabled = true;
    return;
  }

  btn.disabled = false;

  if (me.restaurant_open) {
    text.textContent =
      "Your restaurant is currently OPEN. Customers can place orders.";
    btn.textContent = "Close Restaurant";
  } else {
    text.textContent =
      "Your restaurant is currently CLOSED. Customers cannot place new orders.";
    btn.textContent = "Open Restaurant";
  }
}

async function toggleAvailability() {
  if (!approved() || !me.active) {
    toast("Your restaurant is not currently eligible to open.");
    return;
  }

  const btn = $("#availabilityBtn");
  btn.disabled = true;

  try {
    const result = await api("PATCH", "/api/seller/availability", {
      restaurant_open: !me.restaurant_open
    });

    me.restaurant_open = result.restaurant_open;
    renderAvailability();

    toast(me.restaurant_open
      ? "Restaurant opened successfully"
      : "Restaurant closed successfully");
  } catch (e) {
    toast(e.message);
    renderAvailability();
  }
}

$("#availabilityBtn").onclick = toggleAvailability;

// --------------------------------------------------
// Dashboard statistics
// --------------------------------------------------

function renderStatistics() {
  const today = new Date().toDateString();

  const todayOrders = ordersCache.filter((o) => {
    const d = new Date(o.created_at);
    return !Number.isNaN(d.getTime()) && d.toDateString() === today;
  });

  const pending = ordersCache.filter((o) =>
    ["Pending", "Accepted", "Preparing", "Ready for Pickup"].includes(o.status)
  );

  const deliveredRevenue = ordersCache
    .filter((o) => o.status === "Delivered")
    .reduce((sum, o) => sum + Number(o.total || 0), 0);

  $("#statTotalOrders").textContent = ordersCache.length;
  $("#statTodayOrders").textContent = todayOrders.length;
  $("#statRevenue").textContent = money(deliveredRevenue);
  $("#statPendingOrders").textContent = pending.length;
  $("#statMenuItems").textContent =
    menuCache.filter((m) => m.available).length;
}

function renderRecentOrders() {
  const target = $("#recentOrders");

  if (!ordersCache.length) {
    target.innerHTML = '<div class="empty-state">No orders received yet.</div>';
    return;
  }

  target.innerHTML = ordersCache.slice(0, 5).map((o) => `
    <div class="recent-table-row">
      <span><b>${esc(o.code)}</b></span>
      <span>${esc(o.customer)}</span>
      <span>${money(o.total)}</span>
      <span>
        <span class="status-pill ${String(o.status).replace(/ /g, "")}">
          ${esc(o.status)}
        </span>
      </span>
      <span>${esc(dateText(o.created_at))}</span>
    </div>
  `).join("");
}

// --------------------------------------------------
// Orders
// --------------------------------------------------

function renderOrders(list) {
  $("#oCount").textContent = list.filter((o) =>
    ["Pending", "Accepted", "Preparing", "Ready for Pickup"].includes(o.status)
  ).length;

  const target = $("#orders");

  if (!approved()) {
    target.innerHTML =
      '<div class="empty-state">Orders will appear after admin approval.</div>';
    return;
  }

  target.innerHTML = list.length
    ? list.map((o) => `
      <article class="order-card">
        <div class="order-top">
          <div>
            <div class="order-code">${esc(o.code)}</div>
            <div class="order-meta">${esc(dateText(o.created_at))}</div>
            <div class="order-meta">
              Customer: ${esc(o.customer)}
              ${o.phone ? "   " + esc(o.phone) : ""}
              <br>Deliver to: ${esc(o.address)}
            </div>
          </div>
          <span class="status-pill ${String(o.status).replace(/ /g, "")}">
            ${esc(o.status)}
          </span>
        </div>

        <div class="order-items">
          ${o.items.map((i) =>
            `${esc(i.emoji)} ${Number(i.qty)}   ${esc(i.name)}`
          ).join("<br>")}
        </div>

        <div class="order-bottom">
          <span class="order-total">${money(o.total)}</span>
          ${o.rider
            ? `<span class="order-meta">Rider: ${esc(o.rider)}</span>`
            : ""}
        </div>

        ${o.can_print_invoice || o.next?.length ? `
          <div class="order-actions">
            ${o.can_print_invoice ? `
              <button class="action-btn" data-invoice-order-id="${Number(o.id)}">
                Print Invoice
              </button>
            ` : ""}
            ${(o.next || []).map((nextStatus) => `
              <button
                class="action-btn ${nextStatus === "Cancelled" ? "danger" : ""}"
                data-order-id="${o.id}"
                data-status="${esc(nextStatus)}">
                ${nextStatus === "Accepted" ? "Accept" :
                  nextStatus === "Cancelled" ? "Reject" :
                  nextStatus === "Preparing" ? "Start Preparing" :
                  nextStatus === "Ready for Pickup" ? "Mark as Ready for Pickup" :
                  esc(nextStatus)}
              </button>
            `).join("")}
          </div>
        ` : ""}

        ${o.review ? `
          <div class="order-meta">
            Customer rating:
            ${"★".repeat(Number(o.review.rating))}
            ${"☆".repeat(5 - Number(o.review.rating))}
            ${esc(o.review.comment)}
          </div>
        ` : ""}
      </article>
    `).join("")
    : '<div class="empty-state">No orders yet. New customer orders will appear here.</div>';
}

async function loadOrders() {
  if (!approved()) {
    ordersCache = [];
    renderOrders([]);
    renderStatistics();
    renderRecentOrders();
    return;
  }

  const list = await api("GET", "/api/seller/orders");
  ordersCache = Array.isArray(list) ? list : [];

  renderOrders(ordersCache);
  renderStatistics();
  renderRecentOrders();
}

$("#orders").onclick = async (event) => {
  const invoiceButton = event.target.closest("[data-invoice-order-id]");
  if (invoiceButton) {
    invoiceButton.disabled = true;
    try {
      await openInvoicePreview(() =>
        api("POST", `/api/seller/orders/${invoiceButton.dataset.invoiceOrderId}/invoice`)
      );
    } catch (error) {
      toast(error.message);
    } finally {
      invoiceButton.disabled = false;
    }
    return;
  }

  const button = event.target.closest("[data-order-id]");
  if (!button) return;

  button.disabled = true;

  try {
    await api(
      "PATCH",
      `/api/seller/orders/${button.dataset.orderId}/status`,
      { status: button.dataset.status }
    );

    toast("Order updated successfully");
    await loadOrders();
  } catch (e) {
    toast(e.message);
    button.disabled = false;
  }
};

// --------------------------------------------------
// Menu
// --------------------------------------------------

function renderMenu(list) {
  const target = $("#menu");

  target.innerHTML = list.length
    ? list.map((m) => `
      <article class="menu-item ${m.available ? "" : "unavailable"}">
        <div class="menu-photo-wrap">
          ${m.image_url ? `<img class="menu-photo" src="${esc(m.image_url)}" alt="${esc(m.name)}" onerror="this.hidden=true;this.nextElementSibling.hidden=false">` : ""}
          <div class="menu-emoji" ${m.image_url ? "hidden" : ""}>${esc(m.emoji)}</div>
        </div>
        <div class="menu-info">
          <strong>${esc(m.name)}</strong>
          <small>${m.available ? "Available" : "Unavailable"}</small>
          <label class="photo-upload">${m.image_url ? "Change photo" : "Add photo"}
            <input type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" data-image="${m.id}">
          </label>
          <div class="menu-actions">
        <button data-edit="${m.id}">Edit</button>
            <button data-toggle="${m.id}" data-av="${m.available}">
             ${m.available ? "Mark Sold Out" : "Make Available"}
            </button>
           <button class="delete" data-del="${m.id}">Delete</button>
          </div>
        </div>
        <span class="menu-price">${money(m.price)}</span>
      </article>
    `).join("")
    : '<div class="empty-state">Add your first dish so customers can order from your restaurant.</div>';
}

async function loadMenu() {
  if (!approved()) {
    menuCache = [];
    renderMenu([]);
    renderStatistics();
    return;
  }

  const list = await api("GET", "/api/seller/menu");
  menuCache = Array.isArray(list) ? list : [];

  renderMenu(menuCache);
  renderStatistics();
}

$("#menu").addEventListener("change", (event) => {
  const input = event.target.closest("[data-image]");
  const original = input?.files[0];
  if (!original) return;
  input.value = "";

  openDishPhotoEditor(original, async (photo) => {
    const form = new FormData();
    form.append("image", photo);
    await api("POST", `/api/seller/menu/${input.dataset.image}/image`, form);
    toast("Food photo updated");
    await loadMenu().catch((error) => toast(error.message));
  });
});

$("#menu").onclick = async (event) => {
  const edit = event.target.closest("[data-edit]");
  const toggle = event.target.closest("[data-toggle]");
  const del = event.target.closest("[data-del]");

  if (!edit && !toggle && !del) return;

  try {
    if (edit) {
      const item = menuCache.find(
        m => String(m.id) === String(edit.dataset.edit)
      );

      if (!item) {
        toast("Dish not found");
        return;
      }

      const name = prompt("Enter dish name:", item.name);
      if (name === null) return;

      const cleanName = name.trim();
      if (!cleanName || cleanName.length > 120) {
        toast("Enter a valid dish name (maximum 120 characters)");
        return;
      }

      const price = prompt("Enter dish price (₹):", item.price);
      if (price === null) return;

      if (!/^\d+$/.test(price.trim())) {
        toast("Enter a valid whole-number price");
        return;
      }

      const numericPrice = Number(price);
      if (!Number.isSafeInteger(numericPrice) ||
          numericPrice < 1 || numericPrice > 100000) {
        toast("Price must be between ₹1 and ₹1,00,000");
        return;
      }

      await api("PATCH", `/api/seller/menu/${item.id}`, {
        name: cleanName,
        price: numericPrice
      });

      toast("Dish updated successfully");

    } else if (toggle) {
      await api("PATCH", `/api/seller/menu/${toggle.dataset.toggle}`, {
        available: toggle.dataset.av !== "true"
      });
      toast("Menu availability updated");

    } else if (del) {
      if (!confirm("Delete this dish?")) return;

      await api("DELETE", `/api/seller/menu/${del.dataset.del}`);
      toast("Dish deleted");
    }

    await loadMenu();

  } catch (e) {
    toast(e.message);
  }
};

const dishPhotoEditor = $("#dishPhotoEditor");
const editorPreview = $("#dishPhotoEditorPreview");
const editorScale = $("#dishPhotoScale");
const editorSubmit = $("#applyDishPhoto");
let photoEdit = null;
let dishPhoto = null;
let dishPhotoOriginal = null;

function photoDimensions(width, height, percent) {
  const scale = percent / 100;
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

function updatePhotoDimensions() {
  const [width, height] = photoDimensions(editorPreview.naturalWidth, editorPreview.naturalHeight, Number(editorScale.value));
  $("#dishPhotoDimensions").textContent = `${editorScale.value}% · ${width} × ${height} px`;
  return [width, height];
}

function openDishPhotoEditor(file, apply, initialScale = 100) {
  if (photoEdit) return;
  const url = URL.createObjectURL(file);
  photoEdit = { file, url, apply };
  editorScale.value = initialScale;
  editorSubmit.disabled = true;
  $("#dishPhotoError").textContent = "";
  $("#dishPhotoDimensions").textContent = "Loading photo…";

  editorPreview.onload = () => {
    updatePhotoDimensions();
    editorSubmit.disabled = false;
  };
  editorPreview.onerror = () => {
    $("#dishPhotoError").textContent = "Choose a valid JPG, PNG or WebP photo.";
  };
  editorPreview.src = url;
  dishPhotoEditor.showModal();
}

editorScale.addEventListener("input", updatePhotoDimensions);
$("#cancelDishPhoto").onclick = () => dishPhotoEditor.close();
dishPhotoEditor.addEventListener("cancel", (event) => {
  if ($("#dishPhotoEditorForm").getAttribute("aria-busy") === "true") event.preventDefault();
});
dishPhotoEditor.addEventListener("close", () => {
  URL.revokeObjectURL(photoEdit.url);
  editorPreview.removeAttribute("src");
  photoEdit = null;
});

$("#dishPhotoEditorForm").onsubmit = async (event) => {
  event.preventDefault();
  if (editorSubmit.disabled || !photoEdit) return;
  const form = event.currentTarget;
  const cancel = $("#cancelDishPhoto");
  form.setAttribute("aria-busy", "true");
  editorSubmit.disabled = cancel.disabled = editorScale.disabled = true;
  $("#dishPhotoError").textContent = "";

  try {
    const percent = Number(editorScale.value);
    const [width, height] = updatePhotoDimensions();
    if (width * height > 25_000_000) throw new Error("Choose a smaller image size.");
    let photo = photoEdit.file;
    if (percent !== 100) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(editorPreview, 0, 0, width, height);
      const type = photo.type === "image/jpeg" ? "image/jpeg" : "image/png";
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.92));
      if (!blob) throw new Error("The photo could not be resized.");
      const extension = type === "image/jpeg" ? "jpg" : "png";
      photo = new File([blob], `dish-photo.${extension}`, { type });
    }
    if (photo.size > 5 * 1024 * 1024) throw new Error("Choose a smaller size to keep the photo under 5 MB.");
    await photoEdit.apply(photo, percent);
    dishPhotoEditor.close();
  } catch (error) {
    $("#dishPhotoError").textContent = error.message;
  } finally {
    form.removeAttribute("aria-busy");
    editorSubmit.disabled = cancel.disabled = editorScale.disabled = false;
  }
};

function clearDishPreview() {
  const preview = $("#dImagePreview");
  if (preview.src.startsWith("blob:")) URL.revokeObjectURL(preview.src);
  preview.removeAttribute("src");
  preview.hidden = true;
  $("#resizeDishPhoto").hidden = true;
  dishPhoto = dishPhotoOriginal = null;
}

function editNewDishPhoto(original, scale = 100) {
  openDishPhotoEditor(original, (photo, percent) => {
    clearDishPreview();
    dishPhoto = photo;
    dishPhotoOriginal = { file: original, scale: percent };
    const preview = $("#dImagePreview");
    preview.src = URL.createObjectURL(photo);
    preview.hidden = false;
    $("#resizeDishPhoto").hidden = false;
  }, scale);
}

$("#dImage").addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (file) editNewDishPhoto(file);
  event.target.value = "";
});
$("#resizeDishPhoto").onclick = () => {
  if (dishPhotoOriginal) editNewDishPhoto(dishPhotoOriginal.file, dishPhotoOriginal.scale);
};

$("#dishForm").onsubmit = async (event) => {
  event.preventDefault();
  if (!approved()) return toast("Your seller account is not approved yet.");

  const form = event.currentTarget;
  const button = form.querySelector("[type=submit]");
  const photo = dishPhoto;
  if (!photo) return toast("Choose a food photo.");

  const fields = new FormData();
  fields.append("name", $("#dName").value.trim());
  fields.append("price", $("#dPrice").value);
  fields.append("image", photo);

  button.disabled = true;
  try {
    await api("POST", "/api/seller/menu/with-photo", fields);
    form.reset();
    clearDishPreview();
    toast("Dish and photo added successfully");
    await loadMenu();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};

// --------------------------------------------------
// Existing seller profile information (read-only)
// --------------------------------------------------


function renderProfile() {
  // Load the authenticated seller's restaurant details into the form.
  const restaurantFields = {
    restaurantName: me.restaurant_name,
    businessType: me.business_type,
    restaurantCuisine: me.cuisine,
    restaurantPhone: me.restaurant_phone,
    restaurantEmail: me.restaurant_email,
    established: me.established,
    openingTime: me.opening_time,
    closingTime: me.closing_time,
    priceForTwo: me.price_for_two,
    restaurantCapacity: me.capacity,
    restaurantCity: me.restaurant_city,
    restaurantPin: me.restaurant_pin,
    restaurantAddress: me.restaurant_address,
    restaurantDescription: me.description
  };

  const restaurantForm = $("#restaurantProfileForm");

if (restaurantForm && !restaurantForm.dataset.loaded) {
  Object.entries(restaurantFields).forEach(([id, value]) => {
    const field = document.getElementById(id);

    if (field) {
      field.value = value ?? "";
    }
  });

  restaurantForm.dataset.loaded = "true";
}

  // Keep the separate seller account profile.
  $("#sellerProfileContent").innerHTML = `
    <div class="order-card">
      <div class="order-code">${esc(me.owner || "Seller")}</div>
      <div class="order-meta">Account Type: Restaurant Owner</div>
      <div class="order-meta">Seller ID: ${esc(me.id)}</div>
      <div class="order-meta">Restaurant: ${esc(me.restaurant || " ")}</div>
      <div class="order-meta">Approval Status: ${esc(me.status || " ")}</div>
      <div class="order-meta">
        Your account details are displayed from your authenticated seller account.
      </div>
    </div>
  `;
}

// --------------------------------------------------

// --------------------------------------------------
// Seller Offers
// --------------------------------------------------

function offerDishChoices(selected = []) {
  const target = $("#offerDishList");
  const chosen = new Set(selected.map(Number));

  target.innerHTML = menuCache.length
    ? menuCache.map(item => `
        <label class="offer-dish-choice">
          <input type="checkbox" name="offerDish" value="${item.id}"
            ${chosen.has(Number(item.id)) ? "checked" : ""}>
          ${esc(item.name)} · ${money(item.price)}
        </label>
      `).join("")
    : '<div class="empty-state">Add menu dishes before creating offers.</div>';
}

function resetOfferForm() {
  $("#sellerOfferForm").reset();
  $("#offerEditId").value = "";
  $("#offerFormHeading").textContent = "Create New Offer";
  $("#offerSaveButton").textContent = "Create Offer";
  $("#offerCancelEdit").hidden = true;
  $("#offerDishPicker").hidden = true;
  $("#offerDishList").innerHTML = "";
  $("#offerStartDate").value = new Date().toISOString().slice(0, 10);
  $("#offerDiscountType").value = "percentage";
  $("#offerScope").value = "restaurant";
}

function renderSellerOffers(offers) {
  const target = $("#sellerOffersList");

  if (!offers.length) {
    target.innerHTML = '<div class="empty-state">You have not created any offers yet.</div>';
    return;
  }

  target.innerHTML = offers.map(o => `
    <article class="order-card">
      <div class="order-code">${esc(o.code)}</div>
      <div class="order-meta">${esc(o.description)}</div>
      <div class="order-meta">
        Discount: ${o.discount_type === "percentage"
          ? `${Number(o.discount_value)}%`
          : money(o.discount_value)}
      </div>
      <div class="order-meta">
        Applies to: ${o.scope === "items" ? "Selected dishes" : "Entire restaurant"}
      </div>
      ${o.items?.length ? `
        <div class="order-meta">Dishes: ${o.items.map(i => esc(i.name)).join(", ")}</div>
      ` : ""}
      <div class="order-meta">Valid: ${esc(o.start_date)} to ${esc(o.expiry)}</div>
      <div class="order-meta">Status: <strong>${esc(o.status)}</strong></div>
      <div class="form-actions">
        <button type="button" data-offer-edit="${o.id}">Edit</button>
        <button type="button" data-offer-status="${o.id}"
          data-status="${o.status === "Active" ? "Inactive" : "Active"}">
          ${o.status === "Active" ? "Deactivate" : "Activate"}
        </button>
        <button type="button" class="delete" data-offer-delete="${o.id}">Delete</button>
      </div>
    </article>
  `).join("");
}

async function loadSellerOffers() {
  const target = $("#sellerOffersList");

  if (!approved()) {
    target.innerHTML = '<div class="empty-state">Offers are available after your seller account is approved.</div>';
    return;
  }

  const offers = await api("GET", "/api/seller/offers");
  renderSellerOffers(Array.isArray(offers) ? offers : []);
}

$("#offerScope").addEventListener("change", () => {
  const selectedScope = $("#offerScope").value;
  $("#offerDishPicker").hidden = selectedScope !== "items";
  if (selectedScope === "items") offerDishChoices();
});

$("#sellerOfferForm").addEventListener("submit", async event => {
  event.preventDefault();

  const id = $("#offerEditId").value;
  const scope = $("#offerScope").value;

  const payload = {
    code: $("#offerCode").value.trim(),
    description: $("#offerDescription").value.trim(),
    discount_type: $("#offerDiscountType").value,
    discount_value: Number($("#offerDiscountValue").value),
    scope,
    start_date: $("#offerStartDate").value,
    expiry: $("#offerExpiry").value,
    item_ids: scope === "items"
      ? [...document.querySelectorAll('input[name="offerDish"]:checked')].map(el => Number(el.value))
      : []
  };

  try {
    await api(id ? "PATCH" : "POST",
      id ? `/api/seller/offers/${id}` : "/api/seller/offers",
      payload
    );

    toast(id ? "Offer updated successfully" : "Offer created successfully");
    resetOfferForm();
    await loadSellerOffers();
  } catch (e) {
    toast(e.message);
  }
});

$("#offerCancelEdit").addEventListener("click", resetOfferForm);

$("#sellerOffersList").addEventListener("click", async event => {
  const edit = event.target.closest("[data-offer-edit]");
  const status = event.target.closest("[data-offer-status]");
  const del = event.target.closest("[data-offer-delete]");

  if (!edit && !status && !del) return;

  try {
    if (edit) {
      const offers = await api("GET", "/api/seller/offers");
      const offer = offers.find(o => Number(o.id) === Number(edit.dataset.offerEdit));
      if (!offer) throw new Error("Offer not found.");

      await loadMenu();

      $("#offerEditId").value = offer.id;
      $("#offerCode").value = offer.code;
      $("#offerDescription").value = offer.description;
      $("#offerDiscountType").value = offer.discount_type;
      $("#offerDiscountValue").value = offer.discount_value;
      $("#offerScope").value = offer.scope;
      $("#offerStartDate").value = offer.start_date;
      $("#offerExpiry").value = offer.expiry;

      $("#offerDishPicker").hidden = offer.scope !== "items";
      if (offer.scope === "items") {
        offerDishChoices((offer.items || []).map(item => item.id));
      }

      $("#offerFormHeading").textContent = "Edit Offer";
      $("#offerSaveButton").textContent = "Save Changes";
      $("#offerCancelEdit").hidden = false;
      $("#sellerOfferForm").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    if (status) {
      await api("PATCH", `/api/seller/offers/${status.dataset.offerStatus}`, {
        status: status.dataset.status
      });
      toast(`Offer ${status.dataset.status.toLowerCase()}`);
      await loadSellerOffers();
      return;
    }

    if (del && confirm("Delete this offer permanently?")) {
      await api("DELETE", `/api/seller/offers/${del.dataset.offerDelete}`);
      toast("Offer deleted");
      await loadSellerOffers();
    }
  } catch (e) {
    toast(e.message);
  }
});

resetOfferForm();

// // Initialization and refresh
// --------------------------------------------------

async function refreshDashboard() {
  me = await api("GET", "/api/seller/me");

  renderIdentity();
  renderBanner();
  renderAvailability();
  renderProfile();

  await loadOrders();
}

// Save Restaurant Profile
const restaurantProfileForm = $("#restaurantProfileForm");

if (restaurantProfileForm) {
  restaurantProfileForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const form = event.currentTarget;
    const saveButton = form.querySelector('button[type="submit"]');

    const getValue = (id) =>
      document.getElementById(id).value.trim();

    const getNumber = (id) => {
      const value = getValue(id);
      return value === "" ? null : Number(value);
    };

    const payload = {
      restaurant_name: getValue("restaurantName"),
      business_type: getValue("businessType"),
      cuisine: getValue("restaurantCuisine"),
      restaurant_phone: getValue("restaurantPhone"),
      restaurant_email: getValue("restaurantEmail"),
      established: getValue("established"),
      opening_time: getValue("openingTime"),
      closing_time: getValue("closingTime"),
      price_for_two: getNumber("priceForTwo"),
      capacity: getNumber("restaurantCapacity"),
      restaurant_city: getValue("restaurantCity"),
      restaurant_pin: getValue("restaurantPin"),
      restaurant_address: getValue("restaurantAddress"),
      description: getValue("restaurantDescription")
    };

    if (
      (payload.price_for_two !== null &&
        (!Number.isSafeInteger(payload.price_for_two) ||
          payload.price_for_two < 0)) ||
      (payload.capacity !== null &&
        (!Number.isSafeInteger(payload.capacity) ||
          payload.capacity < 0))
    ) {
      toast("Enter valid whole numbers for price and capacity.");
      return;
    }

    try {
      saveButton.disabled = true;
      saveButton.textContent = "Saving...";

      const result = await api(
        "PATCH",
        "/api/seller/profile",
        payload
      );

      // Reload the saved values from the backend.
      form.dataset.loaded = "";
      await refreshDashboard();

      toast(result.message || "Restaurant profile updated successfully.");

    } catch (error) {
      toast(error.message || "Unable to save restaurant details.");
      console.error("Restaurant profile update failed:", error);

    } finally {
      saveButton.disabled = false;
      saveButton.textContent = "Save Restaurant Details";
    }
  });
}


$("#logout").onclick = logout;

(async function init() {
  if (!localStorage.getItem(TOKEN)) return logout();

  try {
    await refreshDashboard();
    await loadMenu();
    showView("dashboard");

    setInterval(async () => {
      try {
        await refreshDashboard();
        if (currentView === "menu") await loadMenu();
        if (currentView === "offers") await loadSellerOffers();
        if (currentView === "reviews") await loadSellerReviews();
      } catch (e) {
        console.error("Dashboard refresh failed:", e);
      }
    }, 8000);

  } catch (e) {
    toast(e.message);
    console.error("Seller dashboard initialization failed:", e);
  }
})();
