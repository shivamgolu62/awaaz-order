"use strict";

/* Spoken-reply builders: Romanized Hinglish + Devanagari Hindi twins. */

const { MENU } = require("./menu");

function qtyWord(qty) {
  const words = ["", "ek", "do", "teen", "chaar", "paanch", "chhe"];
  return words[qty] || String(qty);
}

function portionLabel(line) {
  if (line.portion !== "half") return "";
  return line.category === "Beverages" ? "half " : "half plate ";
}

function cartSummary(cart) {
  return cart
    .map((line) => `${qtyWord(line.qty)} ${portionLabel(line)}${line.name}`)
    .join(" aur ");
}

function formatList(items) {
  if (items.length <= 1) return items[0] || "";
  if (items.length === 2) return `${items[0]} aur ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} aur ${items[items.length - 1]}`;
}

function choicePrompt(items) {
  if (items.length === 2) return `${items[0].name} ya ${items[1].name}?`;
  return `${items
    .slice(0, -1)
    .map((item) => item.name)
    .join(", ")} ya ${items[items.length - 1].name}?`;
}

/* ---------- Devanagari (Hindi) twins of every spoken reply ---------- */

function qtyWordHi(qty) {
  const words = ["", "एक", "दो", "तीन", "चार", "पाँच", "छह"];
  return words[qty] || String(qty);
}

function portionLabelHi(line) {
  if (line.portion !== "half") return "";
  return line.category === "Beverages" ? "आधा " : "आधी प्लेट ";
}

function cartSummaryHi(cart) {
  return cart
    .map((line) => `${qtyWordHi(line.qty)} ${portionLabelHi(line)}${line.hindiName || line.name}`)
    .join(" और ");
}

function hindiFormatList(items) {
  if (items.length <= 1) return items[0] || "";
  if (items.length === 2) return `${items[0]} और ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} और ${items[items.length - 1]}`;
}

function hindiChoicePrompt(items) {
  const names = items.map((item) => item.hindiName || item.name);
  if (names.length === 2) return `${names[0]} या ${names[1]}?`;
  return `${names.slice(0, -1).join(", ")} या ${names[names.length - 1]}?`;
}

function hindiNameFor(name) {
  const item = MENU.find((entry) => entry.name === name);
  return (item && item.hindiName) || name;
}

function titleCase(value) {
  return String(value)
    .split(" ")
    .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(" ");
}

function capitalize(value) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function buildConfirmation(cart, totalAmount, orderType) {
  const prefix = orderType === "PARCEL" ? "parcel ke liye " : "";
  const prefixHi = orderType === "PARCEL" ? "पार्सल के लिए " : "";
  return {
    en: capitalize(
      `${prefix}${cartSummary(cart)}, total ${totalAmount} rupaye. Check karke confirm dabayein.`
    ),
    hi: `${prefixHi}${cartSummaryHi(cart)}, कुल ${totalAmount} रुपये। जाँच करके कन्फ़र्म दबाइए।`
  };
}

module.exports = {
  qtyWord, portionLabel, cartSummary, formatList, choicePrompt,
  qtyWordHi, portionLabelHi, cartSummaryHi, hindiFormatList, hindiChoicePrompt, hindiNameFor,
  titleCase, capitalize, buildConfirmation
};
