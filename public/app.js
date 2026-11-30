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
                aria-label="Add ${escapeAttr(label)} ${escapeAttr(name)} for ${rupees(price)}">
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

function setOrderType(type) {
  state.orderType = type;
  renderCart();
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, String.fromCharCode(38) + "amp;")
    .replace(/</g, String.fromCharCode(38) + "lt;")
    .replace(/>/g, String.fromCharCode(38) + "gt;")
    .replace(/"/g, String.fromCharCode(38) + "quot;");
}
function escapeAttr(s) { return escapeHtml(s); }

/* ------------------------------ Assistant reply ------------------------------ */

function setAssistant(text, hindiText) {
  const el = $("assistantText");
  if (el) el.textContent = text || "";
  speakBilingual(text, hindiText);
}

/* ------------------------------ Spoken voice selection ------------------------------ */
/* Prefer a female Indian voice (Hindi / Indian English). When the machine has none
   installed we fall back to the best FEMALE voice that does exist, and we always
   speak with the voice's OWN language — forcing lang="hi-IN" on an en-US voice is
   what makes browser speech sound robotic. */

const FEMALE_INDIAN_VOICE_PATTERNS = [
  /swara/i,   // Microsoft Swara — Hindi (India), female
  /neerja/i,  // Microsoft Neerja — English (India), female
  /heera/i,   // Microsoft Heera — Hindi (India), female
  /kalpana/i, // Microsoft Kalpana — female Indian voice
  /priya/i,   // female Indian voice
  /lekha/i,   // Microsoft Lekha — Odia (India), female
  /raveena/i, // female Indian voice
  /google[^a-z]*(हिन्दी|hindi)/i // Google Hindi — female
];
const MALE_INDIAN_NAME = /hemant|madhur|ravi|prabhat/i;
const FEMALE_VOICE_NAME = /female|zira|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|joanna|salli|kimberly|linda|heather|aria|jenny|sonia|libby|susan/i;

function speechVoices() {
  if (!("speechSynthesis" in window)) return [];
  return window.speechSynthesis.getVoices() || [];
}

function hasHindiVoice() {
  return speechVoices().some((v) => String(v.lang || "").toLowerCase().indexOf("hi") === 0);
}

function pickVoice(preferLang) {
  if (!("speechSynthesis" in window)) return null;
  const voices = speechVoices();
  if (!voices.length) return null;
  if (preferLang) {
    const wanted = String(preferLang).toLowerCase().replace("_", "-");
    const matching = voices.filter((v) =>
      String(v.lang || "").toLowerCase().replace("_", "-").indexOf(wanted) === 0
    );
    if (matching.length) {
      for (const pattern of FEMALE_INDIAN_VOICE_PATTERNS) {
        const v = matching.find((x) => pattern.test(x.name));
        if (v) return v;
      }
      const femaleMatching = matching.find((v) => !MALE_INDIAN_NAME.test(v.name));
      if (femaleMatching) return femaleMatching;
      return matching[0];
    }
  }
  for (const pattern of FEMALE_INDIAN_VOICE_PATTERNS) {
    const v = voices.find((x) => pattern.test(x.name));
    if (v) return v;
  }
  const indian = voices.filter((v) => /-IN$/i.test(v.lang));
  const femaleIndian = indian.find((v) => !MALE_INDIAN_NAME.test(v.name));
  if (femaleIndian) return femaleIndian;
  const female = voices.find((v) => FEMALE_VOICE_NAME.test(v.name));
  if (female) return female;
  if (indian.length) return indian[0];
  return voices[0];
}

function voiceLabel() {
  const v = pickVoice();
  if (!v) return "system default";
  return v.name.replace(/\s*\(.*\)\s*$/, "").trim();
}

function updateVoiceNote() {
  const note = $("speechSupportNote");
  if (!note) return;
  const supported = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  const base = supported
    ? "Tap the mic, speak, then it parses automatically."
    : "Web Speech API not available in this browser — use text input or demo chips.";
  note.textContent = base + " Voice: " + voiceLabel() + ".";
  note.title = "Spoken replies prefer a female Indian voice (Swara / Neerja / Heera). "
    + "On Windows: Settings > Time & language > Speech > Manage voices > Add voices, "
    + "then add Hindi (India) or English (India) for a natural Indian female voice.";
}

function speak(text, preferLang) {
  if (state.mutedSpeech) return;
  if (!("speechSynthesis" in window)) return;
  const t = String(text || "").trim();
  if (!t) return;
  try {
    window.speechSynthesis.cancel(); // stop any previous reply before speaking
    const u = new SpeechSynthesisUtterance(t);
    const voice = pickVoice(preferLang);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang; // never force a language the voice does not support
    } else {
      u.lang = preferLang || "en-IN";
    }
    u.rate = 0.95;
    u.pitch = 1.0;
    u.volume = 1.0;
    window.speechSynthesis.speak(u);
  } catch (e) { /* ignore */ }
}

/* Speak the Devanagari reply through a hi-IN voice when one exists, otherwise
   fall back to the Romanized reply through an Indian English voice. */
function speakBilingual(textEn, textHi) {
  if (state.mutedSpeech) return;
  if (textHi && hasHindiVoice()) {
    speak(textHi, "hi-IN");
    return;
  }
  speak(textEn, "en-IN");
}

/* ------------------------------ Parse flow ------------------------------ */

async function runParse(transcript, alternatives) {
  const t = (transcript || "").trim();
  if (!t) {
    toast("Please type or speak an order first.", "error");
    return;
  }
  const at = $("assistantText");
  if (at) at.textContent = "Parsing…";
  try {
    const payload = { transcript: t, currentCart: cartToPayload() };
    const alts = (Array.isArray(alternatives) ? alternatives : [])
      .map((a) => String(a || "").trim())
      .filter((a) => a && a !== t)
      .slice(0, 4);
    if (alts.length) payload.alternatives = alts;
    const res = await api("POST", "/api/parse-voice", payload);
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

    setAssistant(res.spokenReply, res.spokenReplyHi);
  } catch (err) {
    toast(err.message || "Parse failed", "error");
    setAssistant("Maaf kijiye, network error. Phir try karein.", "माफ़ कीजिए, नेटवर्क में गड़बड़ी है। फिर से कोशिश करें।");
  }
}

let unknownTimer = null;

function showUnknownAlert(items) {
  const el = $("unknownAlert");
  const txt = $("unknownAlertText");
  if (!el) return;
  if (txt) txt.textContent = items.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(", ");
  el.hidden = false;
  // restart the slide-in without touching layout
  el.classList.remove("pop");
  void el.offsetWidth;
  el.classList.add("pop");
  if (unknownTimer) clearTimeout(unknownTimer);
  unknownTimer = setTimeout(hideUnknownAlert, 6000);
}

function hideUnknownAlert() {
  if (unknownTimer) { clearTimeout(unknownTimer); unknownTimer = null; }
  const el = $("unknownAlert");
  if (el) el.hidden = true;
}

/* ------------------------------ Disambiguation modal ------------------------------ */

function openDisambiguation() {
  const backdrop = $("disambigBackdrop");
  const cards = $("disambigCards");
  if (!backdrop || !cards) return;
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
        <div class="price">Full ₹${item.price}${item.halfPrice != null ? " · Half ₹" + item.halfPrice : ""}</div>
      </div>
      ${item.halfPrice != null ? `<button type="button" class="half-action" data-half="${escapeAttr(item.id)}">Half ₹${item.halfPrice}</button>` : ""}
    `;
    const add = (portion) => {
      adjustCart(item.id, portion, +1);
      closeDisambiguation();
      setAssistant(
        `${item.name} cart mein add kar diya.`,
        `${item.hindiName || item.name} कार्ट में जोड़ दिया।`
      );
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

function closeDisambiguation() {
  const backdrop = $("disambigBackdrop");
  if (!backdrop) return;
  releaseTrap(backdrop);
  backdrop.hidden = true;
}

/* ------------------------------ Payment flow ------------------------------ */

function renderPaymentReview() {
  const box = $("paymentCartReview");
  if (!box) return;
  box.innerHTML = "";
  if (state.cart.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-state";
    p.textContent = "Cart is empty.";
    box.appendChild(p);
    return;
  }
  state.cart.forEach((line, i) => {
    const item = findMenuItem(line.id);
    const price = priceForPortion(item, line.portion);
    const portionLabel = line.portion === "half" ? "Half" : "Full";
    const row = document.createElement("div");
    row.className = "review-line";
    row.innerHTML = `
      <span class="review-name"><span class="review-qty">${line.qty}×</span> ${escapeHtml(item ? item.name : line.id)} <em>${portionLabel}</em></span>
      <span class="review-line-actions">
        <button type="button" class="qty-btn" data-review-dec="${i}" aria-label="Decrease ${escapeAttr(item ? item.name : line.id)}">−</button>
        <span class="review-line-total">${rupees(price * line.qty)}</span>
        <button type="button" class="qty-btn" data-review-inc="${i}" aria-label="Increase ${escapeAttr(item ? item.name : line.id)}">+</button>
      </span>
    `;
    box.appendChild(row);
  });
  box.querySelectorAll("[data-review-inc]").forEach((b) => {
    b.addEventListener("click", () => editReviewLine(Number(b.getAttribute("data-review-inc")), +1));
  });
  box.querySelectorAll("[data-review-dec]").forEach((b) => {
    b.addEventListener("click", () => editReviewLine(Number(b.getAttribute("data-review-dec")), -1));
  });
}

/* Quick +/- inside the bill, while the payment modal stays open */
function editReviewLine(i, delta) {
  const line = state.cart[i];
  if (!line) return;
  if (delta > 0) {
    adjustCart(line.id, line.portion, +1);
  } else {
    line.qty -= 1;
    if (line.qty <= 0) state.cart.splice(i, 1);
    renderCart();
    renderMenu();
  }
  if (state.cart.length === 0) {
    closePayment();
    toast("Cart is empty — add something first", "error");
    return;
  }
  renderPaymentReview();
  syncPaymentAmount();
}

/* Exact locked total: chip, UPI URI and QR always follow the live cart */
function syncPaymentAmount() {
  const total = cartTotal();
  const chip = $("paymentTotal");
  if (chip) chip.textContent = rupees(total);
  const upi = `upi://pay?pa=awaazorder@upi&pn=AwaazOrderStall&am=${total}&cu=INR`;
  const s = $("upiString");
  if (s) s.textContent = upi;
  renderQr($("qrSvg"), upi);
}

function openPayment() {
  if (state.cart.length === 0) return;
  renderPaymentReview();
  syncPaymentAmount();
  $("upiView").hidden = true;
  $("cashView").hidden = true;
  $("paymentMethods").hidden = false;
  $("paymentBackdrop").hidden = false;
  trapFocus($("paymentBackdrop"));
}

function closePayment() {
  const backdrop = $("paymentBackdrop");
  if (!backdrop) return;
  releaseTrap(backdrop);
  backdrop.hidden = true;
}

function closeToken() {
  const backdrop = $("tokenBackdrop");
  if (!backdrop) return;
  releaseTrap(backdrop);
  backdrop.hidden = true;
}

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
  const num = $("tokenNumber");
  if (num) num.textContent = order.token;

  const isPaid = order.paymentStatus === "PAID";
  const badge = $("tokenBadge");
  if (badge) {
    badge.className = "token-badge " + (isPaid ? "paid" : "due");
    badge.textContent = isPaid ? "UPI PAID" : `CASH DUE — PAY ${rupees(order.totalAmount)} AT COUNTER`;
  }

  const check = $("tokenCheck");
  if (check) check.hidden = !isPaid;

  const msg = $("tokenMessage");
  if (msg) {
    msg.textContent = isPaid
      ? "Show this token at the counter. Payment verified."
      : "Pay cash at the counter, then collect your order.";
  }

  const items = $("tokenItems");
  if (items) {
    items.innerHTML = "";
    (order.items || []).forEach((it) => {
      const li = document.createElement("li");
      li.innerHTML = `
        <span class="tok-qty">${it.qty}×</span>
        <span>${escapeHtml(it.name)}${it.portion === "half" ? " (Half)" : ""}</span>
        <span class="tok-line-total">${rupees(it.lineTotal != null ? it.lineTotal : it.unitPrice * it.qty)}</span>
      `;
      items.appendChild(li);
    });
  }

  $("tokenBackdrop").hidden = false;
  trapFocus($("tokenBackdrop"));
  const tokenNum = String(order.token).replace("#", "");
  speakBilingual(
    `Token number ${tokenNum}. ${isPaid ? "UPI paid." : "Cash due at counter."}`,
    `टोकन नंबर ${tokenNum}। ${isPaid ? "यूपीआई से भुगतान हो गया।" : "काउंटर पर नकद भुगतान करें।"}`
  );
}

/* ------------------------------ QR (deterministic visual) ------------------------------ */

function renderQr(svg, payload) {
  if (!svg) return;
  const size = 25;
  const cell = 10;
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

  for (let i = 8; i < size - 8; i++) {
    m[6][i] = i % 2 === 0;
    m[i][6] = i % 2 === 0;
  }

  let hash = 0;
  for (let i = 0; i < payload.length; i++) {
    hash = ((hash << 5) - hash + payload.charCodeAt(i)) | 0;
  }
  let seed = Math.abs(hash) || 12345;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder = (r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9);
      const onTiming = r === 6 || c === 6;
      if (inFinder || onTiming) continue;
      m[r][c] = rnd() > 0.5;
    }
  }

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
  const set = (id, value) => {
    const el = $(id);
    if (el) el.textContent = value;
  };
  set("statTotalOrders", stats.totalOrders);
  set("statUpi", stats.upiCollected);
  set("statCash", stats.cashCollected);
  set("statPending", stats.pendingCashDue);
}

function orderTypeTag(orderType) {
  if (orderType === "PARCEL") return "PARCEL";
  if (orderType === "WALK_UP") return "WALK-UP";
  return "DINE-IN";
}

function elapsedLabel(ms) {
  if (!isFinite(ms) || ms < 0) return "";
  if (ms < 45000) return "just now";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m ago` : `${hours}h ago`;
}

function renderOrders(stateData) {
  const orders = stateData.orders || [];
  const active = orders.filter((o) => o.status === "ACTIVE");
  const completed = orders.filter((o) => o.status === "COMPLETED");

  const container = $("activeOrders");
  const empty = $("activeEmpty");
  if (container) container.innerHTML = "";
  if (empty) empty.hidden = active.length !== 0;

  const countEl = $("activeCount");
  if (countEl) countEl.textContent = active.length;

  const now = Date.now();

  active.forEach((order) => {
    const isPaid = order.paymentStatus === "PAID";
    const card = document.createElement("article");
    card.className = "order-card " + (isPaid ? "paid" : "cashdue");

    const itemsHtml = (order.items || []).map((it) => {
      const half = it.portion === "half" ? " <em>Half</em>" : "";
      return `<span class="item-chip"><b>${it.qty}×</b> ${escapeHtml(it.name)}${half}</span>`;
    }).join("");

    const since = Date.parse(order.createdAt);

    card.innerHTML = `
      <div class="order-head-bar">
        <span class="order-token">${escapeHtml(order.token)}</span>
        <span class="order-type-tag">${escapeHtml(orderTypeTag(order.orderType))}</span>
        ${isPaid
          ? `<span class="upi-pill">${order.paymentMethod === "CASH" ? "CASH PAID" : "UPI PAID"}</span>`
          : `<span class="collect-pill">COLLECT ${rupees(order.totalAmount)} CASH</span>`}
      </div>
      <div class="order-body">
        <div class="order-items">${itemsHtml}</div>
        <div class="order-foot">
          <span class="order-amount">${rupees(order.totalAmount)}</span>
          <span class="order-elapsed" data-since="${isNaN(since) ? 0 : since}">${elapsedLabel(isNaN(since) ? 0 : now - since)}</span>
        </div>
        <div class="order-card-actions">
          ${isPaid
            ? `<button type="button" class="kds-btn kds-btn-done" data-complete="${escapeAttr(order.id)}">Handed Over / Done ✓</button>`
            : `<button type="button" class="kds-btn kds-btn-paid" data-markpaid="${escapeAttr(order.id)}">Cash Received (Mark Paid)</button>
               <button type="button" class="kds-btn kds-btn-ghost" data-complete="${escapeAttr(order.id)}">Done</button>`}
        </div>
      </div>
    `;
    container.appendChild(card);
  });

  if (container) {
    container.querySelectorAll("[data-markpaid]").forEach((b) => {
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-markpaid");
        b.disabled = true;
        try {
          await api("POST", `/api/orders/${id}/mark-paid`);
          toast("Marked paid — hand over the order", "success");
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
  }

  const completedContainer = $("completedOrders");
  if (completedContainer) {
    completedContainer.innerHTML = "";
    completed.forEach((order) => {
      const line = document.createElement("div");
      line.className = "completed-line";
      line.innerHTML = `<span><strong>${escapeHtml(order.token)}</strong> · ${escapeHtml(orderTypeTag(order.orderType))}</span><span>${rupees(order.totalAmount)}</span>`;
      completedContainer.appendChild(line);
    });
  }
  const completedCount = $("completedCount");
  if (completedCount) completedCount.textContent = completed.length;
}

/* Keep ticket age live without re-rendering the whole queue */
setInterval(() => {
  const now = Date.now();
  $$(".order-elapsed").forEach((el) => {
    const since = Number(el.getAttribute("data-since"));
    if (!since) return;
    el.textContent = elapsedLabel(now - since);
  });
}, 20000);

function renderConsent(stateData) {
  const toggle = $("consentToggle");
  if (!toggle) return;
  toggle.checked = !!stateData.voiceDataOptIn;
  toggle.setAttribute("aria-checked", stateData.voiceDataOptIn ? "true" : "false");
  const details = $("consentLogsDetails");
  const logs = stateData.consentedVoiceLogs || [];
  const logsCount = $("consentLogsCount");
  if (logsCount) logsCount.textContent = logs.length;
  if (details) {
    if (stateData.voiceDataOptIn) {
      details.hidden = false;
    } else {
      details.hidden = true;
      details.open = false;
    }
  }
  const list = $("consentLogsList");
  if (!list) return;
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
  if (badge) badge.setAttribute("data-state", state.wsState);
  if (!text) return;
  if (state.wsState === "connected") text.textContent = "Wired Sync: Connected";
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

function setRecognitionLang(lang) {
  state.recognitionLang = lang;
  if (state.recognition) state.recognition.lang = lang;
  const hi = $("langHi");
  const en = $("langEn");
  if (hi) hi.setAttribute("aria-pressed", lang === "hi-IN" ? "true" : "false");
  if (en) en.setAttribute("aria-pressed", lang === "en-IN" ? "true" : "false");
}

function setupRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    updateVoiceNote();
    const mic = $("micBtn");
    if (mic) { mic.disabled = true; mic.title = "Not supported"; }
    return;
  }
  const rec = new SR();
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 5;
  rec.lang = state.recognitionLang; // defaults to hi-IN; en-IN stays selectable
  rec.onstart = () => {
    state.listening = true;
    state.lastAlternatives = [];
    const mic = $("micBtn");
    if (!mic) return;
    mic.classList.add("listening");
    mic.setAttribute("aria-pressed", "true");
    const label = mic.querySelector(".mic-label");
    if (label) label.textContent = "Listening…";
  };
  rec.onresult = (e) => {
    let finalTranscript = "";
    let interimTranscript = "";
    const alternatives = [];
    for (let i = 0; i < e.results.length; i++) {
      const result = e.results[i];
      if (result.isFinal) {
        finalTranscript += result[0].transcript;
        // keep the runner-up hypotheses for server-side best-match scoring
        for (let j = 1; j < result.length && alternatives.length < 4; j++) {
          alternatives.push(result[j].transcript);
        }
      } else {
        interimTranscript += result[0].transcript;
      }
    }
    const input = $("transcriptInput");
    if (input) input.value = (finalTranscript + interimTranscript).trim(); // live interim text
    if (finalTranscript) state.lastAlternatives = alternatives;
  };
  rec.onerror = (e) => {
    toast("Mic error: " + (e.error || "unknown"), "error");
  };
  rec.onend = () => {
    state.listening = false;
    const mic = $("micBtn");
    if (mic) {
      mic.classList.remove("listening");
      mic.setAttribute("aria-pressed", "false");
      const label = mic.querySelector(".mic-label");
      if (label) label.textContent = "Push to Talk";
    }
    const input = $("transcriptInput");
    const value = input ? input.value.trim() : "";
    if (value) runParse(value, state.lastAlternatives);
  };
  state.recognition = rec;
  updateVoiceNote();
}

// Voices load asynchronously in every browser; pull them via getVoices() now and
// again when onvoiceschanged fires, so Hindi-priority speech can start immediately.
let voicesLoaded = false;
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  const voices = speechVoices();
  if (voices.length && !voicesLoaded) {
    voicesLoaded = true;
    updateVoiceNote();
  }
}
if ("speechSynthesis" in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

/* ------------------------------ Focus trap ------------------------------ */

function trapFocus(container) {
  if (!container) return;
  releaseTrap(container);
  const focusables = container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  setTimeout(() => { if (!container.hidden) first.focus(); }, 10);
  container._trap = (e) => {
    if (e.key !== "Tab") return;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  container.addEventListener("keydown", container._trap);
  container._esc = (e) => {
    if (e.key !== "Escape") return;
    if (container.id === "disambigBackdrop") closeDisambiguation();
    else if (container.id === "paymentBackdrop") closePayment();
    else if (container.id === "tokenBackdrop") closeToken();
  };
  container.addEventListener("keydown", container._esc);
}

function releaseTrap(container) {
  if (!container) return;
  if (container._trap) container.removeEventListener("keydown", container._trap);
  if (container._esc) container.removeEventListener("keydown", container._esc);
  container._trap = null;
  container._esc = null;
}

/* ------------------------------ Toggle icons (inline SVG) ------------------------------ */

const SPEAKER_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3L12 6v12L7 14.5H4z"/><path d="M16 9.5a3.5 3.5 0 0 1 0 5"/><path d="M18.5 7a7 7 0 0 1 0 10"/></svg>';
const SPEAKER_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3L12 6v12L7 14.5H4z"/><path d="M16 10l5 5"/><path d="M21 10l-5 5"/></svg>';
const BELL_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 4 1.6 5.6 1.6 5.6H4.4S6 13 6 9z"/><path d="M10 18.5a2.2 2.2 0 0 0 4 0"/></svg>';
const BELL_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 4 1.6 5.6 1.6 5.6H4.4S6 13 6 9z"/><path d="M10 18.5a2.2 2.2 0 0 0 4 0"/><path d="M4 4l16 16"/></svg>';

function setToggleIcons() {
  const voice = document.querySelector('.icon-holder[data-icon="voice"]');
  const chime = document.querySelector('.icon-holder[data-icon="chime"]');
  if (voice) voice.innerHTML = state.mutedSpeech ? SPEAKER_OFF : SPEAKER_ON;
  if (chime) chime.innerHTML = state.chimeMuted ? BELL_OFF : BELL_ON;
}

/* ------------------------------ Event wiring ------------------------------ */

function on(id, event, handler) {
  const el = $(id);
  if (el) el.addEventListener(event, handler);
}

on("micBtn", "click", () => {
  if (!state.recognition) return;
  if (state.listening) {
    try { state.recognition.stop(); } catch (e) {}
    return;
  }
  state.recognition.lang = state.recognitionLang;
  try { state.recognition.start(); } catch (e) { toast("Could not start mic", "error"); }
});

on("langHi", "click", () => setRecognitionLang("hi-IN"));
on("langEn", "click", () => setRecognitionLang("en-IN"));

on("parseBtn", "click", () => runParse($("transcriptInput").value));
on("clearTranscriptBtn", "click", () => {
  const input = $("transcriptInput");
  if (input) { input.value = ""; input.focus(); }
});
on("transcriptInput", "keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runParse($("transcriptInput").value);
  }
});

on("unknownCloseBtn", "click", hideUnknownAlert);

on("confirmOrderBtn", "click", openPayment);
on("orderTypeDineIn", "click", () => setOrderType("DINE_IN"));
on("orderTypeParcel", "click", () => setOrderType("PARCEL"));

on("disambigCancel", "click", closeDisambiguation);
on("paymentCancel", "click", closePayment);
on("payUpiBtn", "click", () => {
  $("paymentMethods").hidden = true;
  $("upiView").hidden = false;
});
on("payCashBtn", "click", async () => { await submitOrder("CASH"); });
on("simulateUpiBtn", "click", async () => { await submitOrder("UPI"); });
on("copyUpiBtn", "click", async () => {
  try {
    await navigator.clipboard.writeText($("upiString").textContent);
    toast("UPI string copied", "success");
  } catch (e) {
    toast("Copy not supported in this browser", "error");
  }
});

on("newOrderBtn", "click", () => {
  closeToken();
  state.cart = [];
  state.lastTranscript = "";
  state.orderType = "DINE_IN";
  renderCart();
  renderMenu();
});

on("quickCash10", "click", async () => {
  const btn = $("quickCash10");
  btn.disabled = true;
  try { await api("POST", "/api/orders/quick-cash", { amount: 10 }); toast("+₹10 walk-up recorded", "success"); }
  catch (e) { toast(e.message, "error"); }
  finally { btn.disabled = false; }
});
on("quickCash20", "click", async () => {
  const btn = $("quickCash20");
  btn.disabled = true;
  try { await api("POST", "/api/orders/quick-cash", { amount: 20 }); toast("+₹20 walk-up recorded", "success"); }
  catch (e) { toast(e.message, "error"); }
  finally { btn.disabled = false; }
});

on("consentToggle", "change", async (e) => {
  const enabled = e.target.checked;
  try {
    const res = await api("POST", "/api/settings/voice-opt-in", { enabled });
    renderConsent({ voiceDataOptIn: res.voiceDataOptIn, consentedVoiceLogs: res.consentedVoiceLogs });
    toast(enabled ? "Voice consent enabled" : "Voice consent disabled — logs cleared", "success");
  } catch (err) {
    e.target.checked = !enabled;
    toast(err.message, "error");
  }
});

on("speechMuteToggle", "click", () => {
  state.mutedSpeech = !state.mutedSpeech;
  $("speechMuteToggle").setAttribute("aria-pressed", state.mutedSpeech ? "true" : "false");
  $("speechMuteToggle").title = state.mutedSpeech ? "Voice replies muted" : "Voice replies on";
  setToggleIcons();
  try { localStorage.setItem("awaaz.mutedSpeech", state.mutedSpeech ? "1" : "0"); } catch (e) {}
  if (state.mutedSpeech && "speechSynthesis" in window) window.speechSynthesis.cancel();
});

on("chimeMuteToggle", "click", () => {
  state.chimeMuted = !state.chimeMuted;
  $("chimeMuteToggle").setAttribute("aria-pressed", state.chimeMuted ? "true" : "false");
  $("chimeMuteToggle").title = state.chimeMuted ? "Order chime muted" : "Order chime on";
  setToggleIcons();
  try { localStorage.setItem("awaaz.chimeMuted", state.chimeMuted ? "1" : "0"); } catch (e) {}
});

// Demo chips
$$(".demo-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    const idx = Number(btn.getAttribute("data-demo"));
    const t = DEMO_TRANSCRIPTS[idx];
    const input = $("transcriptInput");
    if (input) input.value = t;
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
  $("chimeMuteToggle").setAttribute("aria-pressed", state.chimeMuted ? "true" : "false");
  setToggleIcons();

  setupRecognition();
  setRecognitionLang(state.recognitionLang);

  try {
    const status = await api("GET", "/api/status");
    const pill = $("keyBanner");
    const text = status.keyStatus || "Cloud AI key not set — running built-in offline Hindi/Hinglish voice engine";
    if (pill) {
      pill.querySelector(".key-pill-text").textContent = text;
      pill.title = `${status.aiMode || "offline-hinglish-engine"} — ${text}`;
    }
  } catch (e) {
    const pill = $("keyBanner");
    if (pill) pill.querySelector(".key-pill-text").textContent = "Status unavailable";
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

  updateVoiceNote();
  window.AwaazOrder = { state, runParse, openPayment, pickVoice };
}

document.addEventListener("DOMContentLoaded", init);
