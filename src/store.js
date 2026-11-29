"use strict";

const { getMenuItem, priceFor } = require("./menu");

class StoreError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "StoreError";
    this.statusCode = statusCode;
  }
}

function roundRupees(value) {
  return Math.round(Number(value) || 0);
}

class Store {
  constructor() {
    this.orders = [];
    this.nextTokenNumber = 1;
    this.orderSequence = 0;
    this.voiceDataOptIn = false;
    this.consentedVoiceLogs = [];
  }

  issueToken() {
    const tokenNumber = ((this.nextTokenNumber - 1) % 99) + 1;
    this.nextTokenNumber += 1;
    return `#${String(tokenNumber).padStart(2, "0")}`;
  }

  nextOrderId() {
    this.orderSequence += 1;
    return `ord_${Date.now().toString(36)}_${this.orderSequence.toString(36)}`;
  }

  normalizeOrderItems(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new StoreError("Order must contain at least one item");
    }

    const lines = [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") {
        throw new StoreError("Each order item must be an object");
      }

      const item = getMenuItem(raw.id);
      if (!item) {
        throw new StoreError(`Unknown menu item: ${raw.id}`);
      }

      const qty = Number(raw.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
        throw new StoreError(`Quantity for ${item.name} must be an integer between 1 and 99`);
      }

      const portion = raw.portion === undefined ? "full" : raw.portion;
      if (portion !== "full" && portion !== "half") {
        throw new StoreError(`Portion for ${item.name} must be "full" or "half"`);
      }
      if (portion === "half" && typeof item.halfPrice !== "number") {
        throw new StoreError(`Half portion is not available for ${item.name}`);
      }

      const unitPrice = priceFor(item, portion);
      const existing = lines.find((line) => line.id === item.id && line.portion === portion);
      if (existing) {
        existing.qty += qty;
        if (existing.qty > 99) throw new StoreError("Quantity cannot exceed 99 per item");
        existing.lineTotal = existing.unitPrice * existing.qty;
      } else {
        lines.push({
          id: item.id,
          name: item.name,
          hindiName: item.hindiName,
          category: item.category,
          emoji: item.emoji,
          qty,
          portion,
          unitPrice,
          lineTotal: unitPrice * qty
        });
      }
    }

    return lines;
  }

  createOrder({ items, orderType = "DINE_IN", paymentMethod, transcript = null } = {}) {
    if (paymentMethod !== "UPI" && paymentMethod !== "CASH") {
      throw new StoreError('paymentMethod must be "UPI" or "CASH"');
    }
    if (orderType !== "DINE_IN" && orderType !== "PARCEL") {
      throw new StoreError('orderType must be "DINE_IN" or "PARCEL"');
    }

    const normalizedItems = this.normalizeOrderItems(items);
    const totalAmount = normalizedItems.reduce((sum, line) => sum + line.lineTotal, 0);

    const order = {
      id: this.nextOrderId(),
      token: this.issueToken(),
      items: normalizedItems,
      orderType,
      totalAmount: roundRupees(totalAmount),
      paymentMethod,
      paymentStatus: paymentMethod === "UPI" ? "PAID" : "CASH_DUE",
      status: "ACTIVE",
      createdAt: new Date().toISOString()
    };

    this.orders.unshift(order);
    this.recordConsentedVoiceLog(transcript, normalizedItems);
    return order;
  }

  quickCash(amount) {
    const value = Number(amount);
    if (!Number.isInteger(value) || (value !== 10 && value !== 20)) {
      throw new StoreError("Quick cash amount must be ₹10 or ₹20");
    }

    const order = {
      id: this.nextOrderId(),
      token: this.issueToken(),
      items: [
        {
          id: "quick-cash",
          name: `Quick Cash ₹${value}`,
          hindiName: "क्विक कैश",
          category: "Quick Cash",
          emoji: "💵",
          qty: 1,
          portion: "full",
          unitPrice: value,
          lineTotal: value
        }
      ],
      orderType: "WALK_UP",
      totalAmount: value,
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      status: "ACTIVE",
      createdAt: new Date().toISOString()
    };

    this.orders.unshift(order);
    return order;
  }

  getOrder(id) {
    return this.orders.find((order) => order.id === id) || null;
  }

  markPaid(id) {
    const order = this.getOrder(id);
    if (!order) return null;
    if (order.paymentStatus !== "PAID") {
      order.paymentStatus = "PAID";
      order.paidAt = new Date().toISOString();
    }
    return order;
  }

  completeOrder(id) {
    const order = this.getOrder(id);
    if (!order) return null;
    if (order.status !== "COMPLETED") {
      order.status = "COMPLETED";
      order.completedAt = new Date().toISOString();
    }
    return order;
  }

  getStats() {
    const stats = {
      totalOrders: 0,
      upiCollected: 0,
      cashCollected: 0,
      pendingCashDue: 0
    };

    for (const order of this.orders) {
      stats.totalOrders += 1;
      if (order.paymentStatus === "PAID") {
        if (order.paymentMethod === "UPI") stats.upiCollected += order.totalAmount;
        else stats.cashCollected += order.totalAmount;
      } else if (order.paymentStatus === "CASH_DUE") {
        stats.pendingCashDue += order.totalAmount;
      }
    }

    stats.upiCollected = roundRupees(stats.upiCollected);
    stats.cashCollected = roundRupees(stats.cashCollected);
    stats.pendingCashDue = roundRupees(stats.pendingCashDue);
    return stats;
  }

  setVoiceOptIn(enabled) {
    if (typeof enabled !== "boolean") {
      throw new StoreError("enabled must be a boolean");
    }
    this.voiceDataOptIn = enabled;
    // Withdrawing consent also clears previously stored voice logs.
    if (!enabled) this.consentedVoiceLogs = [];
    return this.voiceDataOptIn;
  }

  recordConsentedVoiceLog(transcript, items) {
    if (!this.voiceDataOptIn) return null;
    if (typeof transcript !== "string" || !transcript.trim()) return null;

    const log = {
      timestamp: new Date().toISOString(),
      transcript: transcript.trim().slice(0, 500),
      detectedItems: [...new Set((items || []).map((item) => item.name))]
    };

    this.consentedVoiceLogs.unshift(log);
    if (this.consentedVoiceLogs.length > 100) {
      this.consentedVoiceLogs.length = 100;
    }
    return log;
  }

  getState() {
    return {
      orders: structuredClone(this.orders),
      stats: this.getStats(),
      voiceDataOptIn: this.voiceDataOptIn,
      consentedVoiceLogs: structuredClone(this.consentedVoiceLogs)
    };
  }
}

module.exports = { Store, StoreError };
