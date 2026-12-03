"use strict";

/* Cart-line construction, merging and totals. */

const { getMenuItem, priceFor } = require("./menu");
const { clamp } = require("./parser-text");

function mergeLine(lines, line) {
  const existing = lines.find((entry) => entry.id === line.id && entry.portion === line.portion);
  if (existing) {
    existing.qty = clamp(existing.qty + line.qty, 1, 99);
    existing.lineTotal = existing.unitPrice * existing.qty;
    return existing;
  }
  const copy = { ...line };
  lines.push(copy);
  return copy;
}

function normalizeCart(cart) {
  const normalized = [];
  if (!Array.isArray(cart)) return normalized;

  for (const raw of cart) {
    if (!raw || typeof raw !== "object") continue;
    const item = getMenuItem(raw.id);
    const qty = clamp(parseInt(raw.qty, 10) || 1, 1, 99);
    let portion = raw.portion === "half" ? "half" : "full";
    if (item && portion === "half" && typeof item.halfPrice !== "number") portion = "full";
    const unitPrice = item ? priceFor(item, portion) : Math.max(0, Number(raw.unitPrice) || 0);

    mergeLine(normalized, {
      id: item ? item.id : String(raw.id || `custom-${normalized.length + 1}`),
      name: item ? item.name : String(raw.name || "Item"),
      hindiName: item ? item.hindiName : String(raw.hindiName || ""),
      category: item ? item.category : String(raw.category || ""),
      emoji: item ? item.emoji : String(raw.emoji || "🍽️"),
      qty,
      portion,
      unitPrice,
      lineTotal: unitPrice * qty
    });
  }

  return normalized;
}

function sumCart(cart) {
  return cart.reduce((total, line) => total + line.unitPrice * line.qty, 0);
}

module.exports = { mergeLine, normalizeCart, sumCart };
