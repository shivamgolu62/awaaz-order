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

function cartKey(line) { return line.id + "::" + line.portion; }

function findMenuItem(id) { return state.menu.find((m) => m.id === id) || null; }

function cartTotal() {
  return state.cart.reduce((sum, line) => {
    const item = findMenuItem(line.id);
    const price = line.portion === "half" && item && typeof item.halfPrice === "number"
      ? item.halfPrice : (item ? item.price : 0);
    return sum + price * line.qty;
  }, 0);
}

function cartToPayload() {
  return state.cart.map((l) => ({ id: l.id, qty: l.qty, portion: l.portion }));
}

function syncCartLine(line) {
  // ensure price consistency not needed; prices come from menu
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

function renderMenu() {
  const grid = $("menuGrid");
  if (!grid) return;
  grid.innerHTML = "";
  const items = state.menu.filter((m) => state.selectedCategory === "All" || m.category === state.selectedCategory);
  items.forEach((item) => {
    const card = document.createElement("div");
    card.className = "menu-card";
    const lineFull = state.cart.find((l) => l.id === item.id && l.portion === "full");
    const lineHalf = state.cart.find((l) => l.id === item.id && l.portion === "half");
    const qtyFull = lineFull ? lineFull.qty : 0;
    const qtyHalf = lineHalf ? lineHalf.qty : 0;

    card.innerHTML = `
      <div class="menu-card-emoji" aria-hidden="true">${item.emoji}</div>
      <div class="menu-card-name">${escapeHtml(item.name)}</div>
      <div class="menu-card-hindi">${escapeHtml(item.hindiName)}</div>
      <div class="menu-card-price">Full ₹${item.price}${item.halfPrice != null ? " · Half ₹" + item.halfPrice : ""}</div>
      <div class="menu-card-actions">
        <button type="button" class="qty-btn" data-action="dec-full" data-id="${item.id}" aria-label="Remove full ${escapeAttr(item.name)}">−</button>
        <span class="qty-badge" aria-label="Full quantity">${qtyFull}</span>
        <button type="button" class="qty-btn" data-action="inc-full" data-id="${item.id}" aria-label="Add full ${escapeAttr(item.name)}">+</button>
        ${item.halfPrice != null ? `
        <button type="button" class="qty-btn" data-action="dec-half" data-id="${item.id}" aria-label="Remove half ${escapeAttr(item.name)}">−</button>
        <span class="qty-badge" aria-label="Half quantity">${qtyHalf}</span>
        <button type="button" class="qty-btn" data-action="inc-half" data-id="${item.id}" aria-label="Add half ${escapeAttr(item.name)}">+</button>
        ` : ""}
      </div>
    `;
    grid.appendChild(card);
  });

  grid.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-id");
      const action = btn.getAttribute("data-action");
      if (action === "inc-full") adjustCart(id, "full", +1);
      else if (action === "dec-full") adjustCart(id, "full", -1);
      else if (action === "inc-half") adjustCart(id, "half", +1);
      else if (action === "dec-half") adjustCart(id, "half", -1);
    });
  });
}

function adjustCart(id, portion, delta) {
  const idx = state.cart.findIndex((l) => l.id === id && l.portion === portion);
  if (delta > 0) {
    if (idx >= 0) state.cart[idx].qty = Math.min(99, state.cart[idx].qty + 1);
    else state.cart.push({ id, qty: 1, portion });
  } else {
    if (idx >= 0) {
      state.cart[idx].qty -= 1;
      if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
    }
  }
  renderCart();
  renderMenu();
}

function renderCart() {
  const list = $("cartList");
  if (!list) return;
  list.innerHTML = "";
  if (state.cart.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-state";
    p.textContent = "Cart is empty. Use voice or tap menu items.";
    list.appendChild(p);
  } else {
    state.cart.forEach((line, i) => {
      const item = findMenuItem(line.id);
      const price = line.portion === "half" && item && typeof item.halfPrice === "number" ? item.halfPrice : (item ? item.price : 0);
      const row = document.createElement("div");
      row.className = "cart-line";
      const portionLabel = line.portion === "half" ? (item && item.category === "Beverages" ? "Half" : "Half Plate") : "Full";
      row.innerHTML = `
        <div>
          <div class="cart-line-name">${escapeHtml(item ? item.name : line.id)} <span class="muted">(${portionLabel})</span></div>
          <div class="cart-line-meta">${escapeHtml(item ? item.hindiName : "")}</div>
        </div>
        <div class="cart-line-controls">
          <button type="button" class="qty-btn" data-cart-dec="${i}" aria-label="Decrease">−</button>
          <span class="qty-badge">${line.qty}</span>
          <button type="button" class="qty-btn" data-cart-inc="${i}" aria-label="Increase">+</button>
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

  const total = cartTotal();
  $("cartTotal").textContent = rupees(total);
  const confirm = $("confirmOrderBtn");
  confirm.disabled = state.cart.length === 0;
  confirm.textContent = `Confirm Order (${rupees(total)})`;
  $("orderTypeDineIn").setAttribute("aria-pressed", state.orderType === "DINE_IN" ? "true" : "false");
  $("orderTypeParcel").setAttribute("aria-pressed", state.orderType === "PARCEL" ? "true" : "false");
}

function setOrderType(type) {
  state.orderType = type;
  renderCart();
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function escapeAttr(s) { return escapeHtml(s); }

/* ------------------------------ Assistant reply ------------------------------ */

function setAssistant(text) {
  $("assistantText").textContent = text || "";
  speak(text);
}

function speak(text) {
  if (state.mutedSpeech) return;
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const hi = voices.find((v) => /hi/i.test(v.lang));
    if (hi) u.voice = hi;
    u.lang = hi ? hi.lang : "hi-IN";
    u.rate = 1.0;
    window.speechSynthesis.speak(u);
  } catch (e) { /* ignore */ }
}

/* ------------------------------ Parse flow ------------------------------ */

async function runParse(transcript) {
  const t = (transcript || "").trim();
  if (!t) {
    toast("Please type or speak an order first.", "error");
    return;
  }
  $("assistantText").textContent = "Parsing…";
  try {
    const res = await api("POST", "/api/parse-voice", {
      transcript: t,
      currentCart: cartToPayload()
    });
    state.cart = (res.updatedCart || []).map((l) => ({ id: l.id, qty: l.qty, portion: l.portion }));
    state.orderType = res.orderType || state.orderType;
    state.lastTranscript = t;
    renderCart();
    renderMenu();

    if (res.needsDisambiguation) {
      state.disambigOptions = res.disambiguationOptions || [];
      openDisambiguation();
    } else {
      closeDisambiguation();
    }

    if (res.unknownItems && res.unknownItems.length) {
      showUnknownAlert(res.unknownItems);
    } else {
      hideUnknownAlert();
    }

    setAssistant(res.spokenReply);
    if (res.needsDisambiguation) {
      // still speak the prompt
    }
  } catch (err) {
    toast(err.message || "Parse failed", "error");
    setAssistant("Maaf kijiye, network error. Phir try karein.");
  }
}

function showUnknownAlert(items) {
  const el = $("unknownAlert");
  $("unknownAlertText").textContent = items.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(", ");
  el.hidden = false;
}
function hideUnknownAlert() { $("unknownAlert").hidden = true; }

/* ------------------------------ Disambiguation modal ------------------------------ */

function openDisambiguation() {
  const backdrop = $("disambigBackdrop");
  const cards = $("disambigCards");
  cards.innerHTML = "";
  if (!state.disambigOptions.length) {
    closeDisambiguation();
    return;
  }
  state.disambigOptions.forEach((item) => {
    const card = document.createElement("div");
    card.className = "disambig-card";
    card.setAttribute("role", "button");
    card.tabIndex = 0;
    card.innerHTML = `
      <span class="emoji" aria-hidden="true">${item.emoji}</span>
      <div class="info">
        <div class="name">${escapeHtml(item.name)}</div>
        <div class="hindi">${escapeHtml(item.hindiName)}</div>
        <div class="price">₹${item.price}${item.halfPrice != null ? " · Half ₹" + item.halfPrice : ""}</div>
      </div>
      ${item.halfPrice != null ? `<button type="button" class="half-action" data-half="${item.id}">Half ₹${item.halfPrice}</button>` : ""}
    `;
    const add = (portion) => {
      adjustCart(item.id, portion, +1);
      closeDisambiguation();
      setAssistant(`${item.name} cart mein add kar diya.`);
    };
    card.addEventListener("click", (e) => {
      if (e.target && e.target.classList.contains("half-action")) return;
      add("full");
    });
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); add("full"); }
    });
    const halfBtn = card.querySelector("[data-half]");
    if (halfBtn) {
      halfBtn.addEventListener("click", (e) => { e.stopPropagation(); add("half"); });
    }
    cards.appendChild(card);
  });
  backdrop.hidden = false;
  trapFocus(backdrop);
}
function closeDisambiguation() { $("disambigBackdrop").hidden = true; }

/* ------------------------------ Payment flow ------------------------------ */

function openPayment() {
  if (state.cart.length === 0) return;
  const total = cartTotal();
  $("paymentTotal").textContent = rupees(total);
  $("upiString").textContent = `upi://pay?pa=awaazorder@upi&pn=AwaazOrderStall&am=${total}&cu=INR`;
  renderQr($("qrSvg"), `upi://pay?pa=awaazorder@upi&pn=AwaazOrderStall&am=${total}&cu=INR`);
  $("upiView").hidden = true;
  $("cashView").hidden = true;
  $("paymentMethods").hidden = false;
  $("paymentBackdrop").hidden = false;
  trapFocus($("paymentBackdrop"));
}
function closePayment() { $("paymentBackdrop").hidden = true; }

$("payUpiBtn").addEventListener("click", () => {
  $("paymentMethods").hidden = true;
  $("upiView").hidden = false;
});
$("payCashBtn").addEventListener("click", async () => {
  await submitOrder("CASH");
});
$("simulateUpiBtn").addEventListener("click", async () => {
  await submitOrder("UPI");
});
$("paymentCancel").addEventListener("click", closePayment);
$("copyUpiBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("upiString").textContent);
    toast("UPI string copied", "success");
  } catch (e) {
    toast("Copy not supported in this browser", "error");
  }
});

async function submitOrder(method) {
  if (state.submitting) return;
  state.submitting = true;
  $("simulateUpiBtn").disabled = true;
  $("payCashBtn").disabled = true;
  try {
    const res = await api("POST", "/api/orders", {
      items: cartToPayload(),
      orderType: state.orderType,
      paymentMethod: method,
      transcript: state.lastTranscript || undefined
    });
    closePayment();
    showToken(res.order);
    state.cart = [];
    state.lastTranscript = "";
    renderCart();
    renderMenu();
    toast(`Order placed · Token ${res.order.token}`, "success");
  } catch (err) {
    toast(err.message || "Order failed", "error");
  } finally {
    state.submitting = false;
    $("simulateUpiBtn").disabled = false;
    $("payCashBtn").disabled = false;
  }
}

function showToken(order) {
  $("tokenNumber").textContent = order.token;
  const badge = $("tokenBadge");
  badge.className = "token-badge " + (order.paymentStatus === "PAID" ? "paid" : "due");
  badge.textContent = order.paymentStatus === "PAID"
    ? "UPI PAID"
    : `CASH DUE — PAY ${rupees(order.totalAmount)} AT COUNTER`;
  $("tokenMessage").textContent = order.paymentStatus === "PAID"
    ? "Show this token at the counter. Payment verified."
    : "Pay cash at the counter, then collect your order.";
  $("tokenBackdrop").hidden = false;
  trapFocus($("tokenBackdrop"));
  speak(`Token number ${order.token.replace("#", "")}. ${order.paymentStatus === "PAID" ? "UPI paid." : "Cash due at counter."}`);
}

$("newOrderBtn").addEventListener("click", () => {
  $("tokenBackdrop").hidden = true;
  state.cart = [];
  state.lastTranscript = "";
  state.orderType = "DINE_IN";
  renderCart();
  renderMenu();
});

/* ------------------------------ QR (deterministic visual) ------------------------------ */

function renderQr(svg, payload) {
  const size = 25;
  const cell = 10;
  const margin = 0;
  // Build a 2D matrix
  const m = [];
  for (let r = 0; r < size; r++) { m[r] = []; for (let c = 0; c < size; c++) m[r][c] = false; }

  function setFinder(r0, c0) {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const outer = r === 0 || r === 6 || c === 0 || c === 6;
        const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        m[r0 + r][c0 + c] = outer || inner;
      }
    }
  }
  setFinder(0, 0);
  setFinder(0, size - 7);
  setFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    m[6][i] = i % 2 === 0;
    m[i][6] = i % 2 === 0;
  }

  // Data modules from payload hash
  let hash = 0;
  for (let i = 0; i < payload.length; i++) {
    hash = ((hash << 5) - hash + payload.charCodeAt(i)) | 0;
  }
  let seed = Math.abs(hash) || 12345;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (m[r][c] !== false && (r < 9 && (c < 9 || c >= size - 8)) || (r >= size - 8 && c < 9)) {
        // keep finder/separator zones
      }
    }
  }
  // Fill remaining with pseudo-random data, avoiding finder zones
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder = (r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9);
      const onTiming = r === 6 || c === 6;
      if (inFinder || onTiming) continue;
      m[r][c] = rnd() > 0.5;
    }
  }

  // Render SVG
  const total = size * cell;
  let rects = "";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (m[r][c]) {
        rects += `<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" />`;
      }
    }
  }
  svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
  svg.innerHTML = `<rect width="${total}" height="${total}" fill="#fff" />` + rects.replace(/<rect /g, '<rect fill="#000" ');
}

/* ------------------------------ Vendor rendering ------------------------------ */

function renderStats(stats) {
  if (!stats) return;
  $("statTotalOrders").textContent = stats.totalOrders;
  $("statUpi").textContent = stats.upiCollected;
  $("statCash").textContent = stats.cashCollected;
  $("statPending").textContent = stats.pendingCashDue;
}

function renderOrders(stateData) {
  const orders = stateData.orders || [];
  const active = orders.filter((o) => o.status === "ACTIVE");
  const completed = orders.filter((o) => o.status === "COMPLETED");

  const container = $("activeOrders");
  const empty = $("activeEmpty");
  container.innerHTML = "";
  if (active.length === 0) empty.hidden = false;
  else empty.hidden = true;

  active.forEach((order) => {
    const card = document.createElement("div");
    const isPaid = order.paymentStatus === "PAID";
    card.className = "order-card " + (isPaid ? "paid" : "cashdue");
    const itemsHtml = (order.items || []).map((it) => {
      const portion = it.portion === "half" ? " (Half)" : "";
      return `<li>${it.qty} × ${escapeHtml(it.name)}${portion}</li>`;
    }).join("");
    card.innerHTML = `
      <div class="order-card-head">
        <span class="order-token">${escapeHtml(order.token)}</span>
        <span class="order-type-tag">${escapeHtml(order.orderType)}</span>
        ${!isPaid ? `<span class="collect-badge">COLLECT ${rupees(order.totalAmount)} CASH</span>` : ""}
      </div>
      <ul class="order-items-list">${itemsHtml}</ul>
      <div class="order-amount">${rupees(order.totalAmount)}</div>
      <div class="order-card-actions">
        ${!isPaid ? `<button type="button" class="btn btn-success btn-sm" data-markpaid="${order.id}">Cash Received (Mark Paid)</button>` : ""}
        <button type="button" class="btn btn-ghost btn-sm" data-complete="${order.id}">Handed Over / Done</button>
      </div>
    `;
    container.appendChild(card);
  });

  container.querySelectorAll("[data-markpaid]").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.getAttribute("data-markpaid");
      b.disabled = true;
      try {
        await api("POST", `/api/orders/${id}/mark-paid`);
        toast("Marked paid", "success");
      } catch (e) { toast(e.message, "error"); }
      finally { b.disabled = false; }
    });
  });
  container.querySelectorAll("[data-complete]").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.getAttribute("data-complete");
      b.disabled = true;
      try {
        await api("POST", `/api/orders/${id}/complete`);
        toast("Order completed", "success");
      } catch (e) { toast(e.message, "error"); }
      finally { b.disabled = false; }
    });
  });

  const completedContainer = $("completedOrders");
  completedContainer.innerHTML = "";
  completed.forEach((order) => {
    const line = document.createElement("div");
    line.className = "completed-line";
    line.innerHTML = `<span>${escapeHtml(order.token)} · ${escapeHtml(order.orderType)}</span><span>${rupees(order.totalAmount)}</span>`;
    completedContainer.appendChild(line);
  });
  $("completedCount").textContent = completed.length;
}

function renderConsent(stateData) {
  const toggle = $("consentToggle");
  toggle.checked = !!stateData.voiceDataOptIn;
  toggle.setAttribute("aria-checked", stateData.voiceDataOptIn ? "true" : "false");
  const details = $("consentLogsDetails");
  const logs = stateData.consentedVoiceLogs || [];
  $("consentLogsCount").textContent = logs.length;
  if (stateData.voiceDataOptIn) {
    details.hidden = false;
  } else {
    details.hidden = true;
    details.open = false;
  }
  const list = $("consentLogsList");
  list.innerHTML = "";
  logs.forEach((log) => {
    const li = document.createElement("li");
    const items = (log.detectedItems || []).join(", ");
    const when = new Date(log.timestamp).toLocaleString();
    li.innerHTML = `<div>${escapeHtml(log.transcript)}</div><div class="log-meta">${escapeHtml(when)}${items ? " · " + escapeHtml(items) : ""}</div>`;
    list.appendChild(li);
  });
}

/* ------------------------------ WebSocket ------------------------------ */

function updateWsBadge() {
  const badge = $("wsBadge");
  const text = $("wsBadgeText");
  badge.setAttribute("data-state", state.wsState);
  if (state.wsState === "connected") text.textContent = "Wired Sync: Connected";
  else if (state.wsState === "connecting") text.textContent = "Reconnecting…";
  else text.textContent = "Reconnecting…";
}

function connectWs() {
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
  state.wsState = "connecting";
  updateWsBadge();
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${location.host}`;
  let socket;
  try { socket = new WebSocket(url); }
  catch (e) { scheduleReconnect(); return; }
  state.ws = socket;

  socket.addEventListener("open", () => {
    state.wsState = "connected";
    state.reconnectAttempt = 0;
    updateWsBadge();
  });
  socket.addEventListener("message", (ev) => {
    let data;
    try { data = JSON.parse(ev.data); } catch (e) { return; }
    if (data && data.type === "STATE_SYNC") handleStateSync(data);
  });
  socket.addEventListener("close", () => {
    state.wsState = "disconnected";
    updateWsBadge();
    scheduleReconnect();
  });
  socket.addEventListener("error", () => {
    try { socket.close(); } catch (e) {}
  });
}

function scheduleReconnect() {
  if (state.reconnectTimer) return;
  const delay = Math.min(8000, 500 * Math.pow(2, state.reconnectAttempt));
  state.reconnectAttempt = Math.min(state.reconnectAttempt + 1, 6);
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null;
    connectWs();
  }, delay);
}

function handleStateSync(data) {
  // Chime for newly arrived active orders
  const incomingActive = (data.orders || []).filter((o) => o.status === "ACTIVE");
  const newIds = incomingActive.filter((o) => !state.seenOrderIds.has(o.id)).map((o) => o.id);
  if (!state.firstSnapshot && newIds.length > 0) {
    playChime();
  }
  incomingActive.forEach((o) => state.seenOrderIds.add(o.id));
  (data.orders || []).forEach((o) => state.seenOrderIds.add(o.id));

  renderStats(data.stats);
  renderOrders(data);
  renderConsent(data);
  state.firstSnapshot = false;
}

/* ------------------------------ Audio ------------------------------ */

function unlockAudio() {
  if (state.audioUnlocked) return;
  state.audioUnlocked = true;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) state.audioCtx = new Ctx();
  } catch (e) {}
}
document.addEventListener("pointerdown", unlockAudio, { once: true });

function playChime() {
  if (state.chimeMuted || !state.audioUnlocked || !state.audioCtx) return;
  try {
    const ctx = state.audioCtx;
    const now = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.0001, now + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + i * 0.12);
      osc.stop(now + i * 0.12 + 0.2);
    });
  } catch (e) {}
}

/* ------------------------------ Speech recognition ------------------------------ */

function setupRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const note = $("speechSupportNote");
  if (!SR) {
    if (note) note.textContent = "Web Speech API not available in this browser — use text input or demo buttons.";
    const mic = $("micBtn");
    if (mic) { mic.disabled = true; mic.title = "Not supported"; }
    return;
  }
  const rec = new SR();
  rec.continuous = false;
  rec.interimResults = true;
  rec.lang = state.recognitionLang;
  rec.onstart = () => {
    state.listening = true;
    $("micBtn").classList.add("listening");
    $("micBtn").setAttribute("aria-pressed", "true");
    $("micBtn").querySelector(".mic-label").textContent = "Listening…";
  };
  rec.onresult = (e) => {
    let transcript = "";
    for (let i = 0; i < e.results.length; i++) {
      transcript += e.results[i][0].transcript;
    }
    $("transcriptInput").value = transcript;
  };
  rec.onerror = (e) => {
    toast("Mic error: " + (e.error || "unknown"), "error");
  };
  rec.onend = () => {
    state.listening = false;
    $("micBtn").classList.remove("listening");
    $("micBtn").setAttribute("aria-pressed", "false");
    $("micBtn").querySelector(".mic-label").textContent = "Push to Talk";
    const value = $("transcriptInput").value.trim();
    if (value) runParse(value);
  };
  state.recognition = rec;
  if (note) note.textContent = "Tap the mic, speak, then it parses automatically.";
}

$("micBtn").addEventListener("click", () => {
  if (!state.recognition) return;
  if (state.listening) {
    try { state.recognition.stop(); } catch (e) {}
    return;
  }
  state.recognition.lang = state.recognitionLang;
  try { state.recognition.start(); } catch (e) { toast("Could not start mic", "error"); }
});

$("langSelect").addEventListener("change", (e) => {
  state.recognitionLang = e.target.value;
  if (state.recognition) state.recognition.lang = state.recognitionLang;
});

/* ------------------------------ Focus trap ------------------------------ */

function trapFocus(container) {
  const focusables = container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  setTimeout(() => first.focus(), 10);
  container._trap = (e) => {
    if (e.key !== "Tab") return;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  container.addEventListener("keydown", container._trap);
  container._esc = (e) => {
    if (e.key === "Escape") {
      if (container.id === "disambigBackdrop") closeDisambiguation();
      else if (container.id === "paymentBackdrop") closePayment();
      else if (container.id === "tokenBackdrop") $("tokenBackdrop").hidden = true;
    }
  };
  container.addEventListener("keydown", container._esc);
}

function releaseTrap(container) {
  if (container._trap) container.removeEventListener("keydown", container._trap);
  if (container._esc) container.removeEventListener("keydown", container._esc);
}

const origCloseDisambig = closeDisambiguation;
// wrap to release trap
function closeDisambiguationWrapped() {
  releaseTrap($("disambigBackdrop"));
  $("disambigBackdrop").hidden = true;
}
// replace references
window.closeDisambiguation = closeDisambiguationWrapped;

// redefine functions used above by reassigning via const not possible; instead keep originals and add release in closePayment etc.
function closePaymentWrapped() {
  releaseTrap($("paymentBackdrop"));
  $("paymentBackdrop").hidden = true;
}
function closeDisambig() {
  releaseTrap($("disambigBackdrop"));
  $("disambigBackdrop").hidden = true;
}

// Rebind modal close buttons to wrapped versions
$("disambigCancel").addEventListener("click", closeDisambig);
$("paymentCancel").addEventListener("click", closePaymentWrapped);

// Override the open functions' close calls by monkeypatching globals used in runParse
// (runParse calls closeDisambiguation; point it to wrapped)
var closeDisambiguation = closeDisambig;

/* ------------------------------ Event wiring ------------------------------ */

$("parseBtn").addEventListener("click", () => runParse($("transcriptInput").value));
$("clearTranscriptBtn").addEventListener("click", () => { $("transcriptInput").value = ""; });
$("confirmOrderBtn").addEventListener("click", openPayment);
$("orderTypeDineIn").addEventListener("click", () => setOrderType("DINE_IN"));
$("orderTypeParcel").addEventListener("click", () => setOrderType("PARCEL"));

$("quickCash10").addEventListener("click", async () => {
  $("quickCash10").disabled = true;
  try { await api("POST", "/api/orders/quick-cash", { amount: 10 }); toast("+₹10 walk-up recorded", "success"); }
  catch (e) { toast(e.message, "error"); }
  finally { $("quickCash10").disabled = false; }
});
$("quickCash20").addEventListener("click", async () => {
  $("quickCash20").disabled = true;
  try { await api("POST", "/api/orders/quick-cash", { amount: 20 }); toast("+₹20 walk-up recorded", "success"); }
  catch (e) { toast(e.message, "error"); }
  finally { $("quickCash20").disabled = false; }
});

$("consentToggle").addEventListener("change", async (e) => {
  const enabled = e.target.checked;
  try {
    const res = await api("POST", "/api/settings/voice-opt-in", { enabled });
    renderConsent({ voiceDataOptIn: res.voiceDataOptIn, consentedVoiceLogs: res.consentedVoiceLogs });
    toast(enabled ? "Voice consent enabled" : "Voice consent disabled", "success");
  } catch (err) {
    e.target.checked = !enabled;
    toast(err.message, "error");
  }
});

$("speechMuteToggle").addEventListener("click", () => {
  state.mutedSpeech = !state.mutedSpeech;
  $("speechMuteToggle").setAttribute("aria-pressed", state.mutedSpeech ? "true" : "false");
  $("speechMuteToggle").textContent = state.mutedSpeech ? "🔇 Voice" : "🔊 Voice";
  try { localStorage.setItem("awaaz.mutedSpeech", state.mutedSpeech ? "1" : "0"); } catch (e) {}
  if (state.mutedSpeech && "speechSynthesis" in window) window.speechSynthesis.cancel();
});

$("chimeMuteToggle").addEventListener("click", () => {
  state.chimeMuted = !state.chimeMuted;
  $("chimeMuteToggle").setAttribute("aria-pressed", state.chimeMuted ? "true" : "false");
  $("chimeMuteToggle").textContent = state.chimeMuted ? "🔇 Chime" : "🔔 Chime";
  try { localStorage.setItem("awaaz.chimeMuted", state.chimeMuted ? "1" : "0"); } catch (e) {}
});

// Demo buttons
$$(".demo-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const idx = Number(btn.getAttribute("data-demo"));
    const t = DEMO_TRANSCRIPTS[idx];
    $("transcriptInput").value = t;
    // Tip for demo 3 if cart empty
    if (idx === 2 && state.cart.length === 0) {
      toast("Tip: run Demo 1 first so there is a Paneer Momos line to remove.", "amber");
    }
    runParse(t);
  });
});

/* ------------------------------ Init ------------------------------ */

async function init() {
  renderViewMode();

  try {
    state.mutedSpeech = localStorage.getItem("awaaz.mutedSpeech") === "1";
    state.chimeMuted = localStorage.getItem("awaaz.chimeMuted") === "1";
  } catch (e) {}
  $("speechMuteToggle").setAttribute("aria-pressed", state.mutedSpeech ? "true" : "false");
  $("speechMuteToggle").textContent = state.mutedSpeech ? "🔇 Voice" : "🔊 Voice";
  $("chimeMuteToggle").setAttribute("aria-pressed", state.chimeMuted ? "true" : "false");
  $("chimeMuteToggle").textContent = state.chimeMuted ? "🔇 Chime" : "🔔 Chime";

  setupRecognition();

  try {
    const status = await api("GET", "/api/status");
    $("keyBanner").innerHTML = `<strong>${escapeHtml(status.aiMode)}</strong> — ${escapeHtml(status.keyStatus)}`;
  } catch (e) {
    $("keyBanner").textContent = "Status unavailable";
  }

  try {
    const menuRes = await api("GET", "/api/menu");
    state.menu = menuRes.items || [];
    state.categories = [...new Set(state.menu.map((m) => m.category))];
    renderCategories();
    renderMenu();
  } catch (e) {
    toast("Could not load menu", "error");
  }

  try {
    const s = await api("GET", "/api/state");
    renderStats(s.stats);
    renderOrders(s);
    renderConsent(s);
    state.firstSnapshot = true; // treat as first
  } catch (e) {}

  renderCart();
  connectWs();

  // expose for debugging
  window.AwaazOrder = { state, runParse };
}

document.addEventListener("DOMContentLoaded", init);

// Make openPayment/openDisambig accessible
window.openPayment = openPayment;
window.closePayment = closePaymentWrapped;

// Fix closeDisambiguation reference inside openDisambiguation path already uses closeDisambig global
// Ensure runParse's closeDisambiguation points to wrapped
// (already reassigned via var above)
