/* Help & Support widget for the Customer, Seller and Rider panels.
   Every request created here is stored as a ticket and shows up in the Admin panel → Support. */
function setupPanelSupport({ role, api, mount, isActive }) {
  const root = typeof mount === "string" ? document.querySelector(mount) : mount;
  const endpoint = `/api/${role}/support`;
  const MINE = role;
  const state = { tickets: [], categories: [], filter: "all", openId: null, thread: null, creating: false, loaded: false, error: "" };
  let draft = { category: "", priority: "Normal", order_ref: "", subject: "", message: "" };
  let replyDraft = "";
  let busy = false;

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const when = (iso) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  const ago = (iso) => {
    const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 6e4));
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} d ago`;
  };
  const pill = (s) => `<span class="sp-pill ${esc(s.split(" ")[0])}">${esc(s)}</span>`;
  const QUICK = {
    customer: ["Order not delivered", "Wrong or missing item", "Refund request", "Payment failed", "Change account details"],
    seller: ["Payout not received", "Update menu prices", "Order dispute", "Profile change request", "App not working"],
    rider: ["Earnings mismatch", "Customer not reachable", "Wrong pickup address", "Vehicle / profile update", "Safety concern"],
  }[role] || [];

  const counts = () => ({
    all: state.tickets.length,
    open: state.tickets.filter((t) => t.status === "Open" || t.status === "In Progress").length,
    resolved: state.tickets.filter((t) => t.status === "Resolved" || t.status === "Closed").length,
    unread: state.tickets.filter((t) => t.unread).length,
  });

  function visible() {
    return state.tickets.filter((t) =>
      state.filter === "all" ? true
        : state.filter === "open" ? ["Open", "In Progress"].includes(t.status)
        : ["Resolved", "Closed"].includes(t.status));
  }

  function listHTML() {
    const items = visible();
    if (!items.length) {
      return `<div class="sp-empty"><span>🎧</span>${state.tickets.length ? "No tickets in this tab." : "No support requests yet.<br>Tap “New request” to contact the Foodie team."}</div>`;
    }
    return items.map((t) => `
      <button class="sp-item ${t.id === state.openId ? "on" : ""}" data-open="${t.id}">
        <div class="row"><b>${esc(t.subject)}</b>${t.unread ? '<i class="sp-dot" title="New reply"></i>' : ""}</div>
        <p>${esc(t.preview)}</p>
        <div class="row"><span>${pill(t.status)}</span><small>${esc(t.code)} · ${ago(t.updated_at)}</small></div>
      </button>`).join("");
  }

  function threadHTML() {
    const t = state.thread;
    if (state.creating) return formHTML();
    if (!t) {
      return `<div class="sp-empty" style="padding:60px 18px"><span>💬</span>Select a request to see the conversation,<br>or start a new one.</div>
        ${QUICK.length ? `<div class="sp-quick">${QUICK.map((q) => `<button data-quick="${esc(q)}">${esc(q)}</button>`).join("")}</div>` : ""}`;
    }
    const msgs = t.messages.map((m) => {
      const mine = m.sender === MINE;
      return `<div class="sp-msg ${mine ? "me" : "them"}">${mine ? "" : '<span class="who">Foodie Support</span>'}${esc(m.body)}<small>${when(m.created_at)}</small></div>`;
    }).join("");
    const closed = t.status === "Closed";
    return `
      <div class="sp-thread-h">
        <button class="sp-btn ghost small sp-back" data-back>← Back</button>
        <h4>${esc(t.subject)}</h4>
        <div class="sp-meta">${pill(t.status)}<span>${esc(t.code)}</span><span>· ${esc(t.category)}</span>
          ${t.order_ref ? `<span>· Order #${esc(t.order_ref)}</span>` : ""}<span>· Opened ${when(t.created_at)}</span>
          ${closed ? "" : `<button class="sp-btn ghost small" data-close style="margin-left:auto">Close request</button>`}</div>
      </div>
      <div class="sp-msgs" id="spMsgs">${msgs}</div>
      ${closed
        ? `<div class="sp-closed">This request is closed. Need more help? <a href="#" data-new style="color:var(--sp-accent-d);font-weight:700">Raise a new request</a></div>`
        : `<form class="sp-compose" data-reply><textarea rows="1" maxlength="2000" placeholder="Type your reply…" aria-label="Reply">${esc(replyDraft)}</textarea><button class="sp-btn" ${busy ? "disabled" : ""}>Send</button></form>`}`;
  }

  function formHTML() {
    const cats = state.categories.length ? state.categories : ["Other"];
    if (!draft.category) draft.category = cats[0];
    return `
      <form class="sp-form" data-create novalidate>
        <div class="sp-col-h" style="padding:0 0 8px;border:0">New support request
          <button type="button" class="sp-btn ghost small" data-cancel>Cancel</button></div>
        <div class="two">
          <label>Category<select name="category">${cats.map((c) => `<option ${c === draft.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
          <label>Priority<select name="priority">${["Low", "Normal", "High", "Urgent"].map((p) => `<option ${p === draft.priority ? "selected" : ""}>${p}</option>`).join("")}</select></label>
        </div>
        ${role === "customer" || role === "rider" || role === "seller"
          ? `<label>Order number <small style="color:var(--sp-mute)">(optional)</small><input name="order_ref" maxlength="20" placeholder="e.g. FO12" value="${esc(draft.order_ref)}"></label>` : ""}
        <label>Subject<input name="subject" maxlength="150" placeholder="Short summary of the problem" value="${esc(draft.subject)}"></label>
        <label>Describe the problem<textarea name="message" rows="6" maxlength="2000" placeholder="Tell us what happened…">${esc(draft.message)}</textarea>
          <div class="count"><span id="spCount">${draft.message.length}</span>/2000</div></label>
        <div class="sp-error" role="alert">${esc(state.error)}</div>
        <div class="actions"><button type="submit" class="sp-btn" ${busy ? "disabled" : ""}>${busy ? "Sending…" : "Send to Admin"}</button></div>
      </form>`;
  }

  function render(keepScroll = true) {
    if (!root) return;
    const c = counts();
    const msgBox = root.querySelector("#spMsgs");
    const atBottom = !msgBox || msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 40;
    const focused = document.activeElement;
    root.innerHTML = `
      <div class="sp">
        <div class="sp-hero">
          <div><h3>🎧 Help &amp; Support</h3><p>Facing a problem? Send a request and the Foodie admin team will reply right here. Typical reply time: a few hours.</p></div>
          <button class="sp-btn" data-new>＋ New request</button>
        </div>
        <div class="sp-stats">
          <div class="sp-stat"><span>All requests</span><b>${c.all}</b></div>
          <div class="sp-stat"><span>Open</span><b>${c.open}</b></div>
          <div class="sp-stat"><span>Resolved / closed</span><b>${c.resolved}</b></div>
          <div class="sp-stat"><span>New replies</span><b>${c.unread}</b></div>
        </div>
        <div class="sp-grid ${state.openId || state.creating ? "has-open" : ""}">
          <section class="sp-col list">
            <div class="sp-tabs">${[["all", "All"], ["open", "Open"], ["resolved", "Resolved"]].map(([k, l]) => `<button data-filter="${k}" class="${state.filter === k ? "on" : ""}">${l}</button>`).join("")}</div>
            <div class="sp-list">${state.loaded ? listHTML() : '<div class="sp-empty">Loading…</div>'}</div>
          </section>
          <section class="sp-col detail">${threadHTML()}</section>
        </div>
      </div>`;
    const box = root.querySelector("#spMsgs");
    if (box && (atBottom || !keepScroll)) box.scrollTop = box.scrollHeight;
    if (focused && focused.tagName === "TEXTAREA" && root.querySelector("[data-reply] textarea") && replyDraft) {
      const ta = root.querySelector("[data-reply] textarea"); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  async function loadList() {
    const data = await api("GET", endpoint);
    state.tickets = data.tickets;
    state.categories = data.categories;
    state.loaded = true;
  }
  async function loadThread(id) {
    state.thread = await api("GET", `${endpoint}/${id}`);
    const row = state.tickets.find((t) => t.id === id);
    if (row) row.unread = false;
  }

  async function refresh(full) {
    try {
      await loadList();
      if (state.openId) {
        const row = state.tickets.find((t) => t.id === state.openId);
        if (!state.thread || full || (row && row.updated_at !== state.thread.updated_at)) await loadThread(state.openId);
      }
    } catch (e) { state.error = e.message; }
    if (!typing()) render();
  }
  const typing = () => {
    const a = document.activeElement;
    return a && root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && (a.value || "").length > 0;
  };

  root.addEventListener("click", async (e) => {
    const t = e.target;
    const open = t.closest("[data-open]");
    if (open) {
      state.creating = false; state.openId = Number(open.dataset.open); replyDraft = "";
      try { await loadThread(state.openId); } catch (er) { state.error = er.message; }
      return render(false);
    }
    if (t.closest("[data-new]")) { e.preventDefault(); state.creating = true; state.openId = null; state.thread = null; state.error = ""; return render(); }
    if (t.closest("[data-cancel]") || t.closest("[data-back]")) { state.creating = false; state.openId = null; state.thread = null; return render(); }
    const f = t.closest("[data-filter]");
    if (f) { state.filter = f.dataset.filter; return render(); }
    const q = t.closest("[data-quick]");
    if (q) { draft = { ...draft, subject: q.dataset.quick }; state.creating = true; state.openId = null; state.thread = null; render(); root.querySelector('[name="message"]')?.focus(); return; }
    if (t.closest("[data-close]")) {
      if (!confirm("Close this request? You can raise a new one any time.")) return;
      try { state.thread = await api("PATCH", `${endpoint}/${state.openId}/close`); await loadList(); } catch (er) { state.error = er.message; }
      render();
    }
  });

  root.addEventListener("input", (e) => {
    const n = e.target.name;
    if (e.target.closest("[data-create]") && n) {
      draft[n] = e.target.value;
      if (n === "message") root.querySelector("#spCount").textContent = e.target.value.length;
    }
    if (e.target.closest("[data-reply]")) replyDraft = e.target.value;
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.closest("[data-reply]")) e.target.closest("form").requestSubmit();
  });

  root.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    if (e.target.matches("[data-create]")) {
      if (draft.subject.trim().length < 4) { state.error = "Please enter a subject (at least 4 characters)."; return render(); }
      if (draft.message.trim().length < 10) { state.error = "Please describe your problem (at least 10 characters)."; return render(); }
      busy = true; state.error = ""; render();
      try {
        const created = await api("POST", endpoint, draft);
        draft = { category: "", priority: "Normal", order_ref: "", subject: "", message: "" };
        state.creating = false; state.openId = created.id; state.thread = created;
        await loadList();
        window.dispatchEvent(new CustomEvent("foodie:support-created", { detail: created }));
      } catch (er) { state.error = er.message; }
      busy = false; render(false);
    } else if (e.target.matches("[data-reply]")) {
      const text = e.target.querySelector("textarea").value.trim();
      if (!text) return;
      busy = true;
      try {
        state.thread = await api("POST", `${endpoint}/${state.openId}/messages`, { message: text });
        replyDraft = ""; await loadList();
      } catch (er) { state.error = er.message; alert(er.message); }
      busy = false; render(false);
    }
  });

  setInterval(() => { if (!document.hidden && isActive() && !busy) refresh(false); }, 8000);
  return { load: () => refresh(true), unread: () => counts().unread };
}
