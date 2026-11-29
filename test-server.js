"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const WebSocket = require("ws");

delete process.env.OPTIONAL_LLM_API_KEY;

const { server, wss } = require("./server");

let passed = 0;
const failures = [];

function ok(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`[PASS] ${name}`);
  } catch (error) {
    failures.push({ name, message: error.message });
    console.error(`[FAIL] ${name}: ${error.message}`);
  }
}

function nextMessage(socket, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for a WebSocket message"));
    }, timeoutMs);

    const onMessage = (data) => {
      cleanup();
      try {
        resolve(JSON.parse(data.toString()));
      } catch (error) {
        reject(error);
      }
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("WebSocket closed before a message arrived"));
    };
    function cleanup() {
      clearTimeout(timer);
      socket.off("message", onMessage);
      socket.off("error", onError);
      socket.off("close", onClose);
    }

    socket.once("message", onMessage);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

async function main() {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(method, path, body) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON responses (for example the static placeholder) are checked as text.
    }
    return { status: response.status, json, text, headers: response.headers };
  }

  console.log("Awaaz-Order server verification");
  console.log("===============================");

  // Static placeholder
  const root = await request("GET", "/");
  ok("GET / serves the placeholder page", () => {
    assert.equal(root.status, 200);
    assert.match(root.headers.get("content-type") || "", /text\/html/);
    assert.match(root.text, /Awaaz-Order/);
  });

  // Status / zero-key rule
  const status = await request("GET", "/api/status");
  ok("GET /api/status reports offline mode without a key", () => {
    assert.equal(status.status, 200);
    assert.equal(status.json.aiMode, "offline-hinglish-engine");
    assert.equal(
      status.json.keyStatus,
      "Cloud AI key not set — running built-in offline Hindi/Hinglish voice engine"
    );
    assert.equal(status.json.parser, "offline-hinglish-engine");
  });

  process.env.OPTIONAL_LLM_API_KEY = "test-only-key";
  const cloudStatus = await request("GET", "/api/status");
  delete process.env.OPTIONAL_LLM_API_KEY;
  ok("GET /api/status detects an optional cloud key safely", () => {
    assert.equal(cloudStatus.status, 200);
    assert.equal(cloudStatus.json.aiMode, "cloud-ai-enabled");
    assert.match(cloudStatus.json.keyStatus, /detected/);
  });

  // Menu
  const menu = await request("GET", "/api/menu");
  ok("GET /api/menu returns exactly 16 complete items", () => {
    assert.equal(menu.status, 200);
    assert.equal(menu.json.count, 16);
    assert.equal(menu.json.items.length, 16);
    assert.equal(new Set(menu.json.items.map((item) => item.id)).size, 16);
    for (const item of menu.json.items) {
      assert.equal(typeof item.id, "string");
      assert.equal(typeof item.name, "string");
      assert.equal(typeof item.hindiName, "string");
      assert.equal(typeof item.category, "string");
      assert.equal(typeof item.emoji, "string");
      assert.ok(Number.isInteger(item.price) && item.price > 0);
      assert.ok(item.halfPrice === null || (Number.isInteger(item.halfPrice) && item.halfPrice > 0));
      assert.ok(Array.isArray(item.aliases) && item.aliases.length >= 3);
    }
    const paniPuri = menu.json.items.find((item) => item.id === "pani-puri");
    assert.ok(paniPuri.aliases.includes("golgappa"));
    assert.ok(paniPuri.aliases.includes("puchka"));
    const chai = menu.json.items.find((item) => item.id === "masala-chai");
    assert.ok(chai.aliases.includes("chay"));
    assert.ok(chai.aliases.includes("tea"));
  });

  // WebSocket connect snapshot
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  const initialSnapshotPromise = nextMessage(socket);
  await once(socket, "open");
  const initialSnapshot = await initialSnapshotPromise;
  ok("WebSocket sends STATE_SYNC on connect", () => {
    assert.equal(initialSnapshot.type, "STATE_SYNC");
    assert.deepEqual(initialSnapshot.orders, []);
    assert.deepEqual(initialSnapshot.stats, {
      totalOrders: 0,
      upiCollected: 0,
      cashCollected: 0,
      pendingCashDue: 0
    });
    assert.equal(initialSnapshot.voiceDataOptIn, false);
    assert.deepEqual(initialSnapshot.consentedVoiceLogs, []);
  });

  // Parser endpoint
  const parsed = await request("POST", "/api/parse-voice", {
    transcript: "Bhaiya do half plate paneer momo aur ek masala chai parcel kar do",
    currentCart: []
  });
  ok("POST /api/parse-voice returns the expected cart and total", () => {
    assert.equal(parsed.status, 200);
    assert.equal(parsed.json.totalAmount, 140);
    assert.equal(parsed.json.orderType, "PARCEL");
    assert.equal(parsed.json.addedItems.length, 2);
    assert.match(parsed.json.spokenReply, /140/);
  });

  // Create UPI order
  const upiOrder = await request("POST", "/api/orders", {
    items: parsed.json.updatedCart.map((line) => ({
      id: line.id,
      qty: line.qty,
      portion: line.portion
    })),
    orderType: "PARCEL",
    paymentMethod: "UPI"
  });
  ok("POST /api/orders creates a paid UPI order with token #01", () => {
    assert.equal(upiOrder.status, 201);
    assert.equal(upiOrder.json.order.token, "#01");
    assert.equal(upiOrder.json.order.paymentMethod, "UPI");
    assert.equal(upiOrder.json.order.paymentStatus, "PAID");
    assert.equal(upiOrder.json.order.status, "ACTIVE");
    assert.equal(upiOrder.json.order.totalAmount, 140);
    assert.deepEqual(upiOrder.json.stats, {
      totalOrders: 1,
      upiCollected: 140,
      cashCollected: 0,
      pendingCashDue: 0
    });
  });

  // Create CASH order
  const cashOrder = await request("POST", "/api/orders", {
    items: [{ id: "samosa", qty: 1, portion: "full" }],
    orderType: "DINE_IN",
    paymentMethod: "CASH"
  });
  ok("POST /api/orders creates a CASH_DUE order with token #02", () => {
    assert.equal(cashOrder.status, 201);
    assert.equal(cashOrder.json.order.token, "#02");
    assert.equal(cashOrder.json.order.paymentStatus, "CASH_DUE");
    assert.deepEqual(cashOrder.json.stats, {
      totalOrders: 2,
      upiCollected: 140,
      cashCollected: 0,
      pendingCashDue: 25
    });
  });

  // Mark paid
  const paid = await request("POST", `/api/orders/${cashOrder.json.order.id}/mark-paid`);
  ok("POST /api/orders/:id/mark-paid turns CASH_DUE into PAID", () => {
    assert.equal(paid.status, 200);
    assert.equal(paid.json.order.paymentStatus, "PAID");
    assert.deepEqual(paid.json.stats, {
      totalOrders: 2,
      upiCollected: 140,
      cashCollected: 25,
      pendingCashDue: 0
    });
  });

  // Complete
  const completed = await request("POST", `/api/orders/${cashOrder.json.order.id}/complete`);
  ok("POST /api/orders/:id/complete marks the order COMPLETED", () => {
    assert.equal(completed.status, 200);
    assert.equal(completed.json.order.status, "COMPLETED");
    assert.ok(completed.json.order.completedAt);
  });

  // Quick cash + WS broadcast
  const broadcastPromise = nextMessage(socket);
  const quickCash = await request("POST", "/api/orders/quick-cash", { amount: 20 });
  const broadcast = await broadcastPromise;
  ok("POST /api/orders/quick-cash records ₹20 cash and broadcasts state", () => {
    assert.equal(quickCash.status, 201);
    assert.equal(quickCash.json.order.token, "#03");
    assert.equal(quickCash.json.order.paymentStatus, "PAID");
    assert.equal(quickCash.json.order.totalAmount, 20);
    assert.deepEqual(quickCash.json.stats, {
      totalOrders: 3,
      upiCollected: 140,
      cashCollected: 45,
      pendingCashDue: 0
    });
    assert.equal(broadcast.type, "STATE_SYNC");
    assert.equal(broadcast.orders.length, 3);
    assert.equal(broadcast.stats.cashCollected, 45);
  });

  // Voice opt-in
  const optIn = await request("POST", "/api/settings/voice-opt-in", { enabled: true });
  ok("POST /api/settings/voice-opt-in enables consent", () => {
    assert.equal(optIn.status, 200);
    assert.equal(optIn.json.voiceDataOptIn, true);
    assert.deepEqual(optIn.json.consentedVoiceLogs, []);
  });

  const loggedOrder = await request("POST", "/api/orders", {
    items: [{ id: "masala-chai", qty: 1, portion: "full" }],
    orderType: "DINE_IN",
    paymentMethod: "UPI",
    transcript: "Ek masala chai dena"
  });
  ok("Consented voice log is stored only after opt-in", () => {
    assert.equal(loggedOrder.status, 201);
    assert.equal(loggedOrder.json.order.token, "#04");
    assert.deepEqual(loggedOrder.json.stats, {
      totalOrders: 4,
      upiCollected: 160,
      cashCollected: 45,
      pendingCashDue: 0
    });
  });

  const state = await request("GET", "/api/state");
  ok("GET /api/state exposes orders, stats, consent and anonymized log", () => {
    assert.equal(state.status, 200);
    assert.equal(state.json.orders.length, 4);
    assert.equal(state.json.voiceDataOptIn, true);
    assert.equal(state.json.consentedVoiceLogs.length, 1);
    assert.equal(state.json.consentedVoiceLogs[0].transcript, "Ek masala chai dena");
    assert.deepEqual(state.json.consentedVoiceLogs[0].detectedItems, ["Masala Chai"]);
    assert.ok(state.json.consentedVoiceLogs[0].timestamp);
    assert.equal(state.json.consentedVoiceLogs[0].customerName, undefined);
  });

  const optOut = await request("POST", "/api/settings/voice-opt-in", { voiceDataOptIn: false });
  ok("Opting out clears previously consented voice logs", () => {
    assert.equal(optOut.status, 200);
    assert.equal(optOut.json.voiceDataOptIn, false);
    assert.deepEqual(optOut.json.consentedVoiceLogs, []);
  });

  // Validation and not-found paths
  const emptyOrder = await request("POST", "/api/orders", { items: [], paymentMethod: "UPI" });
  ok("Empty order is rejected with 400", () => {
    assert.equal(emptyOrder.status, 400);
    assert.equal(emptyOrder.json.ok, false);
  });

  const badPayment = await request("POST", "/api/orders", {
    items: [{ id: "samosa", qty: 1 }],
    paymentMethod: "CARD"
  });
  ok("Unsupported payment method is rejected with 400", () => {
    assert.equal(badPayment.status, 400);
  });

  const badHalf = await request("POST", "/api/orders", {
    items: [{ id: "paneer-roll", qty: 1, portion: "half" }],
    paymentMethod: "UPI"
  });
  ok("Half portion for an item without half pricing is rejected", () => {
    assert.equal(badHalf.status, 400);
    assert.match(badHalf.json.error, /Half portion/);
  });

  const missingOrder = await request("POST", "/api/orders/does-not-exist/mark-paid");
  ok("Marking an unknown order paid returns 404", () => {
    assert.equal(missingOrder.status, 404);
  });

  const missingComplete = await request("POST", "/api/orders/does-not-exist/complete");
  ok("Completing an unknown order returns 404", () => {
    assert.equal(missingComplete.status, 404);
  });

  const badQuickCash = await request("POST", "/api/orders/quick-cash", { amount: 15 });
  ok("Quick cash rejects amounts other than ₹10 or ₹20", () => {
    assert.equal(badQuickCash.status, 400);
  });

  const badParse = await request("POST", "/api/parse-voice", { currentCart: [] });
  ok("Parse endpoint rejects a missing transcript", () => {
    assert.equal(badParse.status, 400);
  });

  const badOptIn = await request("POST", "/api/settings/voice-opt-in", {});
  ok("Voice opt-in rejects a missing boolean", () => {
    assert.equal(badOptIn.status, 400);
  });

  const unknownApi = await request("GET", "/api/nope");
  ok("Unknown API route returns JSON 404", () => {
    assert.equal(unknownApi.status, 404);
    assert.equal(unknownApi.json.ok, false);
  });

  // Cleanup
  socket.close();
  await once(socket, "close").catch(() => {});
  await new Promise((resolve) => wss.close(resolve));
  await new Promise((resolve) => server.close(resolve));

  console.log("\n===============================");
  if (failures.length) {
    console.error(`${failures.length} server test(s) failed; ${passed} passed.`);
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.message}`);
    process.exit(1);
  }
  console.log(`ALL SERVER TESTS PASSED (${passed} cases, 0 failures)`);
}

main().catch(async (error) => {
  console.error("\n[FATAL] Server test run failed:", error);
  try {
    wss.close();
    server.close();
  } catch {
    // ignore cleanup errors
  }
  process.exit(1);
});
