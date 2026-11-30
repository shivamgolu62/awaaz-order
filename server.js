"use strict";

const http = require("http");
const path = require("path");
const express = require("express");
const WebSocket = require("ws");
const { WebSocketServer } = WebSocket;

const { MENU } = require("./src/menu");
const { parseVoiceOrder } = require("./src/parser");
const { Store, StoreError } = require("./src/store");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const store = new Store();

app.use(express.json({ limit: "100kb" }));

const publicDir = path.join(__dirname, "public");
const appShell = path.join(publicDir, "index.html");

// The client inspects window.location.pathname to pick split, customer, or vendor view.
app.get("/customer", (req, res) => res.sendFile(appShell));
app.get("/vendor", (req, res) => res.sendFile(appShell));

app.use(express.static(publicDir));

function broadcastState() {
  const payload = JSON.stringify({ type: "STATE_SYNC", ...store.getState() });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
}

wss.on("connection", (socket) => {
  socket.send(JSON.stringify({ type: "STATE_SYNC", ...store.getState() }));
  socket.on("error", () => {
    // A dropped client must not take down the vendor screen.
  });
});

wss.on("error", (error) => {
  console.error("[awaaz-order] WebSocket server error:", error.message);
});

function sendError(res, status, message) {
  res.status(status).json({ ok: false, error: message });
}

function aiStatus() {
  const rawKey = typeof process.env.OPTIONAL_LLM_API_KEY === "string"
    ? process.env.OPTIONAL_LLM_API_KEY.trim()
    : "";
  const hasKey = rawKey.length > 0;

  return {
    aiMode: hasKey ? "cloud-ai-enabled" : "offline-hinglish-engine",
    keyStatus: hasKey
      ? "Optional cloud AI key detected — cloud assist available"
      : "Cloud AI key not set — running built-in offline Hindi/Hinglish voice engine"
  };
}

app.get("/api/status", (req, res) => {
  res.json({
    ok: true,
    service: "Awaaz-Order",
    version: "1.0.0",
    ...aiStatus(),
    parser: "offline-hinglish-engine",
    now: new Date().toISOString()
  });
});

app.get("/api/menu", (req, res) => {
  res.json({ ok: true, count: MENU.length, items: MENU });
});

app.post("/api/parse-voice", (req, res) => {
  const body = req.body || {};
  if (typeof body.transcript !== "string" || !body.transcript.trim()) {
    return sendError(res, 400, "transcript is required");
  }
  if (body.currentCart !== undefined && !Array.isArray(body.currentCart)) {
    return sendError(res, 400, "currentCart must be an array");
  }
  let alternatives = [];
  if (body.alternatives !== undefined && body.alternatives !== null) {
    if (!Array.isArray(body.alternatives)) {
      return sendError(res, 400, "alternatives must be an array of strings");
    }
    alternatives = body.alternatives
      .filter((alt) => typeof alt === "string" && alt.trim())
      .slice(0, 5);
  }

  const result = parseVoiceOrder({
    transcript: body.transcript,
    alternatives,
    currentCart: body.currentCart || []
  });
  res.json({ ok: true, ...result });
});

app.get("/api/state", (req, res) => {
  res.json({ ok: true, ...store.getState() });
});

app.post("/api/orders", (req, res) => {
  const body = req.body || {};
  const order = store.createOrder({
    items: body.items,
    orderType: body.orderType || "DINE_IN",
    paymentMethod: body.paymentMethod,
    transcript: body.transcript
  });

  broadcastState();
  res.status(201).json({ ok: true, order, stats: store.getStats() });
});

app.post("/api/orders/:id/mark-paid", (req, res) => {
  const order = store.markPaid(req.params.id);
  if (!order) return sendError(res, 404, "Order not found");

  broadcastState();
  res.json({ ok: true, order, stats: store.getStats() });
});

app.post("/api/orders/:id/complete", (req, res) => {
  const order = store.completeOrder(req.params.id);
  if (!order) return sendError(res, 404, "Order not found");

  broadcastState();
  res.json({ ok: true, order, stats: store.getStats() });
});

app.post("/api/orders/quick-cash", (req, res) => {
  const body = req.body || {};
  const order = store.quickCash(body.amount);

  broadcastState();
  res.status(201).json({ ok: true, order, stats: store.getStats() });
});

app.post("/api/settings/voice-opt-in", (req, res) => {
  const body = req.body || {};
  const enabled = typeof body.enabled === "boolean" ? body.enabled : body.voiceDataOptIn;

  store.setVoiceOptIn(enabled);
  broadcastState();
  res.json({
    ok: true,
    voiceDataOptIn: store.voiceDataOptIn,
    consentedVoiceLogs: structuredClone(store.consentedVoiceLogs)
  });
});

app.use("/api", (req, res) => {
  sendError(res, 404, "Not found");
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && err.type === "entity.parse.failed") {
    return sendError(res, 400, "Invalid JSON body");
  }
  if (err instanceof StoreError) {
    return sendError(res, err.statusCode || 400, err.message);
  }
  console.error("[awaaz-order]", err);
  return sendError(res, 500, "Internal server error");
});

const PORT = Number(process.env.PORT) || 3000;

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Awaaz-Order backend listening on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = { app, server, wss, store };
