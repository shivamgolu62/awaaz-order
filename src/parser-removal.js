"use strict";

/* Removal flow: reduce cart lines and build bilingual removal replies. */

const { getMenuItem } = require("./menu");
const { sumCart } = require("./parser-cart");
const {
  qtyWord, portionLabel, formatList, choicePrompt, titleCase,
  qtyWordHi, portionLabelHi, hindiFormatList, hindiChoicePrompt, hindiNameFor
} = require("./parser-reply");

function applyRemoval(cart, itemId, qty, portionFilter) {
  const removed = [];
  let remaining = qty === null ? Infinity : qty;

  for (let i = 0; i < cart.length && remaining > 0; i += 1) {
    const line = cart[i];
    if (line.id !== itemId) continue;
    if (portionFilter && line.portion !== portionFilter) continue;

    const take = qty === null ? line.qty : Math.min(line.qty, remaining);
    if (take <= 0) continue;

    removed.push({ ...line, qty: take, lineTotal: line.unitPrice * take });
    line.qty -= take;
    line.lineTotal = line.unitPrice * line.qty;
    remaining -= take;
  }

  for (let i = cart.length - 1; i >= 0; i -= 1) {
    if (cart[i].qty <= 0) cart.splice(i, 1);
  }

  return { removed, shortfall: qty === null ? 0 : Math.max(0, remaining) };
}

function handleRemoval(context) {
  const { updatedCart, orderType, matchDetails, vagueItems, unknownItems } = context;
  const removedItems = [];
  const missing = [];

  for (const match of matchDetails) {
    const item = getMenuItem(match.itemId);
    if (!item) continue;
    const qty = match.explicitQty ? match.qty : null;
    const { removed } = applyRemoval(updatedCart, item.id, qty, match.portion || null);
    if (removed.length) removedItems.push(...removed);
    else missing.push(item.name);
  }

  const totalAmount = sumCart(updatedCart);
  const needsDisambiguation = vagueItems.length > 1;
  const unknownList = formatList(unknownItems.map(titleCase));
  const unknownListHi = hindiFormatList(unknownItems);
  let spokenReply;
  let spokenReplyHi;

  if (removedItems.length) {
    const summary = removedItems
      .map((line) => `${qtyWord(line.qty)} ${portionLabel(line)}${line.name}`)
      .join(" aur ");
    const summaryHi = removedItems
      .map((line) => `${qtyWordHi(line.qty)} ${portionLabelHi(line)}${line.hindiName || line.name}`)
      .join(" और ");
    const removedQty = removedItems.reduce((sum, line) => sum + line.qty, 0);
    spokenReply = `Theek hai, ${summary} ${removedQty > 1 ? "hata diye" : "hata diya"}.`;
    spokenReplyHi = `ठीक है, ${summaryHi} ${removedQty > 1 ? "हटा दिए" : "हटा दिया"}।`;
    if (updatedCart.length) {
      spokenReply += ` Ab total ${totalAmount} rupaye.`;
      spokenReplyHi += ` अब कुल ${totalAmount} रुपये।`;
    } else {
      spokenReply += " Cart ab khali hai.";
      spokenReplyHi += " कार्ट अब खाली है।";
    }
    if (needsDisambiguation) {
      spokenReply += ` ${choicePrompt(vagueItems)} Kaunsa item hatana hai?`;
      spokenReplyHi += ` ${hindiChoicePrompt(vagueItems)} कौन सा आइटम हटाना है?`;
    } else if (unknownItems.length) {
      spokenReply += ` ${unknownList} hamare menu mein nahi hai.`;
      spokenReplyHi += ` ${unknownListHi} हमारे मेन्यू में नहीं है।`;
    }
  } else if (needsDisambiguation) {
    spokenReply = `${choicePrompt(vagueItems)} Kaunsa item hatana hai?`;
    spokenReplyHi = `${hindiChoicePrompt(vagueItems)} कौन सा आइटम हटाना है?`;
  } else if (unknownItems.length) {
    spokenReply = `${unknownList} hamare menu mein nahi hai.`;
    spokenReplyHi = `${unknownListHi} हमारे मेन्यू में नहीं है।`;
  } else if (missing.length) {
    spokenReply = `Cart mein ${formatList(missing)} nahi mila.`;
    spokenReplyHi = `कार्ट में ${hindiFormatList(missing.map(hindiNameFor))} नहीं मिला।`;
    if (updatedCart.length) {
      spokenReply += ` Abhi total ${totalAmount} rupaye.`;
      spokenReplyHi += ` अभी कुल ${totalAmount} रुपये।`;
    }
  } else {
    spokenReply = "Kya hatana hai? Item ka naam bataiye.";
    spokenReplyHi = "क्या हटाना है? आइटम का नाम बताइए।";
  }

  let confidence = 0.2;
  if (removedItems.length && needsDisambiguation) confidence = 0.7;
  else if (removedItems.length) confidence = 0.9;
  else if (missing.length) confidence = 0.4;
  else if (needsDisambiguation || unknownItems.length) confidence = 0.35;

  return {
    updatedCart,
    addedItems: [],
    removedItems,
    orderType,
    totalAmount,
    needsDisambiguation,
    disambiguationOptions: needsDisambiguation ? vagueItems : [],
    unknownItems,
    spokenReply,
    spokenReplyHi,
    confidence
  };
}

module.exports = { applyRemoval, handleRemoval };
