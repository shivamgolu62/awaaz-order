"use strict";

/* ============================ Awaaz-Order client ============================ */

const DEMO_TRANSCRIPTS = [
  "Bhaiya do half plate paneer momo aur ek masala chai parcel kar do",
  "Ek samosa aur do pani puri dine in",
  "Ek paneer momo hata do",
  "Bhaiya ek paneer dena",
  "Ek pizza aur burger dena"
];

const state = {
  view: "split",
  menu: [],
  categories: [],
  cart: [], // [{id, qty, portion}]
  orderType: "DINE_IN",
  lastTranscript: "",
  mutedSpeech: false,
  chimeMuted: false,
  ws: null,
  wsState: "connecting",
  reconnectTimer: null,
  reconnectAttempt: 0,
  seenOrderIds: new Set(),
  firstSnapshot: true,
  audioUnlocked: false,
  audioCtx: null,
  recognition: null,
  listening: false,
  recognitionLang: "hi-IN",
  lastAlternatives: [],
  disambigOptions: [],
  selectedCategory: "All",
  pendingOrder: null,
  submitting: false
};

const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ------------------------------ Utilities ------------------------------ */

function rupees(n) { return "₹" + Number(n || 0); }

function toast(message, type = "success", ms = 3200) {
  const stack = $("toastStack");
  if (!stack) return;
  const node = document.createElement("div");
  node.className = "toast " + type;
  node.textContent = message;
  stack.appendChild(node);
  const timer = setTimeout(() => {
    node.style.opacity = "0";
    node.style.transition = "opacity 0.2s";
    setTimeout(() => node.remove(), 220);
  }, ms);
  node.addEventListener("click", () => { clearTimeout(timer); node.remove(); });
}

async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers["content-type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { ok: false, error: text || res.statusText }; }
  if (!res.ok || (json && json.ok === false)) {
    const err = new Error((json && json.error) || res.statusText || "Request failed");
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

function findMenuItem(id) { return state.menu.find((m) => m.id === id) || null; }

function priceForPortion(item, portion) {
  if (!item) return 0;
  if (portion === "half" && typeof item.halfPrice === "number") return item.halfPrice;
  return item.price;
}

function cartTotal() {
  return state.cart.reduce((sum, line) => {
    return sum + priceForPortion(findMenuItem(line.id), line.portion) * line.qty;
  }, 0);
}

function cartCount() {
  return state.cart.reduce((sum, line) => sum + line.qty, 0);
}

function cartToPayload() {
  return state.cart.map((l) => ({ id: l.id, qty: l.qty, portion: l.portion }));
}

/* ------------------------------ Rendering ------------------------------ */

function renderViewMode() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/customer") state.view = "customer";
  else if (path === "/vendor") state.view = "vendor";
  else state.view = "split";
  document.body.setAttribute("data-view", state.view);
  document.body.className = "view-" + state.view;
  $$(".view-link").forEach((a) => {
    const v = a.getAttribute("data-view");
    if (v === state.view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

function renderCategories() {
  const tabs = $("categoryTabs");
  if (!tabs) return;
  const cats = ["All"].concat(state.categories);
  tabs.innerHTML = "";
  cats.forEach((cat) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cat-tab" + (state.selectedCategory === cat ? " active" : "");
    btn.textContent = cat;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", state.selectedCategory === cat ? "true" : "false");
    btn.addEventListener("click", () => {
      state.selectedCategory = cat;
      renderCategories();
      renderMenu();
    });
    tabs.appendChild(btn);
  });
}

/* --- Menu: every portion is a clearly labelled row (Full ₹X / Half ₹Y) --- */

/* --- Menu: every portion is a clearly labelled price pill (never a bare stepper) --- */
/* Dual-priced items: "Full ₹60" / "Half ₹40" pills morphing into "Full ₹60  − 1 +".
   Single-priced items: one "Add ₹30" pill morphing into "− 1 +". */

function portionRowHtml(item, portion, price, qty, hasHalf) {
  const label = hasHalf ? (portion === "half" ? "Half" : "Full") : "Add";
  const name = item.name;

  if (qty <= 0) {
    return `
      <div class="portion-row" data-portion="${portion}" data-id="${escapeAttr(item.id)}">
        <button type="button" class="portion-hit" data-add="${escapeAttr(item.id)}" data-portion="${portion}"
                aria-label="${escapeAttr(label)} ${rupees(price)} + Add ${escapeAttr(label)} ${escapeAttr(name)} for ${rupees(price)}">
          <span class="portion-label">${label}</span>
          <span class="portion-price">${rupees(price)}</span>
          <span class="portion-add" aria-hidden="true">+</span>
        </button>
      </div>`;
  }

  // already in the cart -> saffron-tinted stepper
  const head = hasHalf
    ? `<span class="portion-label">${label}</span><span class="portion-price">${rupees(price)}</span>`
    : "";
  return `
    <div class="portion-row active" data-portion="${portion}" data-id="${escapeAttr(item.id)}">
      ${head}
      <span class="stepper">
        <button type="button" class="qty-btn" data-dec="${escapeAttr(item.id)}" data-portion="${portion}"
                aria-label="Remove one ${escapeAttr(label)} ${escapeAttr(name)}">−</button>
        <span class="qty-badge" aria-label="${label} quantity">${qty}</span>
        <button type="button" class="qty-btn" data-inc="${escapeAttr(item.id)}" data-portion="${portion}"
                aria-label="Add one ${escapeAttr(label)} ${escapeAttr(name)}">+</button>
      </span>
    </div>`;
}

function renderMenu() {
  const grid = $("menuGrid");
  if (!grid) return;
  grid.innerHTML = "";
  const items = state.menu.filter((m) => state.selectedCategory === "All" || m.category === state.selectedCategory);
  items.forEach((item) => {
    const card = document.createElement("article");

    const lineFull = state.cart.find((l) => l.id === item.id && l.portion === "full");
    const lineHalf = state.cart.find((l) => l.id === item.id && l.portion === "half");
    const qtyFull = lineFull ? lineFull.qty : 0;
    const qtyHalf = lineHalf ? lineHalf.qty : 0;
    const inCartQty = qtyFull + qtyHalf;

    card.className = "menu-card" + (inCartQty > 0 ? " in-cart" : "");

    card.innerHTML = `
      <div class="menu-card-top">
        <span class="food-badge" aria-hidden="true">${item.emoji}</span>
        <div class="menu-card-text">
          <h3 class="menu-card-name">${escapeHtml(item.name)}</h3>
          <p class="menu-card-hindi">${escapeHtml(item.hindiName)}</p>
        </div>
        ${inCartQty > 0 ? `<span class="card-qty-badge" aria-label="${inCartQty} in cart">${inCartQty}</span>` : ""}
      </div>
      <div class="portion-rows">
        ${portionRowHtml(item, "full", item.price, qtyFull, item.halfPrice != null)}
        ${item.halfPrice != null ? portionRowHtml(item, "half", item.halfPrice, qtyHalf, true) : ""}
      </div>
    `;
    grid.appendChild(card);
  });

  grid.querySelectorAll("[data-add]").forEach((btn) => {
    btn.addEventListener("click", () => {
      adjustCart(btn.getAttribute("data-add"), btn.getAttribute("data-portion"), +1);
    });
  });
  grid.querySelectorAll("[data-inc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      adjustCart(btn.getAttribute("data-inc"), btn.getAttribute("data-portion"), +1);
    });
  });
  grid.querySelectorAll("[data-dec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      adjustCart(btn.getAttribute("data-dec"), btn.getAttribute("data-portion"), -1);
    });
  });
}

function adjustCart(id, portion, delta) {
  const idx = state.cart.findIndex((l) => l.id === id && l.portion === portion);
  if (delta > 0) {
    if (idx >= 0) state.cart[idx].qty = Math.min(99, state.cart[idx].qty + 1);
    else state.cart.push({ id, qty: 1, portion });
  } else if (idx >= 0) {
    state.cart[idx].qty -= 1;
    if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
  }
  renderCart();
  renderMenu();
}

function renderCart() {
  const list = $("cartList");
  if (list) {
    list.innerHTML = "";
    if (state.cart.length === 0) {
      const p = document.createElement("p");
      p.className = "empty-state";
      p.textContent = "Cart is empty. Use voice or tap a menu portion.";
      list.appendChild(p);
    } else {
      state.cart.forEach((line, i) => {
        const item = findMenuItem(line.id);
        const price = priceForPortion(item, line.portion);
        const portionLabel = line.portion === "half"
          ? (item && item.category === "Beverages" ? "Half" : "Half Plate")
          : "Full";
        const row = document.createElement("div");
        row.className = "cart-line";
        row.innerHTML = `
          <div>
            <div class="cart-line-name">${escapeHtml(item ? item.name : line.id)} <span class="muted">(${portionLabel})</span></div>
            <div class="cart-line-meta">${escapeHtml(item ? item.hindiName : "")}</div>
          </div>
          <div class="cart-line-controls">
            <button type="button" class="qty-btn" data-cart-dec="${i}" aria-label="Decrease ${escapeAttr(item ? item.name : line.id)}">−</button>
            <span class="qty-badge">${line.qty}</span>
            <button type="button" class="qty-btn" data-cart-inc="${i}" aria-label="Increase ${escapeAttr(item ? item.name : line.id)}">+</button>
          </div>
          <div class="cart-line-total">${rupees(price * line.qty)}</div>
        `;
        list.appendChild(row);
      });
      list.querySelectorAll("[data-cart-inc]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = Number(b.getAttribute("data-cart-inc"));
          state.cart[i].qty = Math.min(99, state.cart[i].qty + 1);
          renderCart(); renderMenu();
        });
      });
      list.querySelectorAll("[data-cart-dec]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = Number(b.getAttribute("data-cart-dec"));
          state.cart[i].qty -= 1;
          if (state.cart[i].qty <= 0) state.cart.splice(i, 1);
          renderCart(); renderMenu();
        });
      });
    }
  }

  const total = cartTotal();
  const count = cartCount();

  const bar = $("cartBar");
  if (bar) bar.classList.toggle("has-items", state.cart.length > 0);

  const totalEl = $("cartTotal");
  if (totalEl) totalEl.textContent = rupees(total);

  const countEl = $("cartBarCount");
  if (countEl) countEl.textContent = count === 1 ? "1 item" : count + " items";

  const confirm = $("confirmOrderBtn");
  if (confirm) {
    confirm.disabled = state.cart.length === 0;
    confirm.textContent = `Review & Pay ${rupees(total)} →`;
  }

  const dine = $("orderTypeDineIn");
  const parcel = $("orderTypeParcel");
  if (dine) dine.setAttribute("aria-pressed", state.orderType === "DINE_IN" ? "true" : "false");
  if (parcel) parcel.setAttribute("aria-pressed", state.orderType === "PARCEL" ? "true" : "false");
}
