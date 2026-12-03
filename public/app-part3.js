"use strict";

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
