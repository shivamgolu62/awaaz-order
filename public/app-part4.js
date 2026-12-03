"use strict";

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
