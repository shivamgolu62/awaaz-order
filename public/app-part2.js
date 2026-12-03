"use strict";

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
