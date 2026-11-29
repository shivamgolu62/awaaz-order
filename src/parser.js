"use strict";

/**
 * Deterministic offline Hindi/Hinglish voice-order parser.
 *
 * Input:  { transcript: string, currentCart?: CartLine[] }
 * Output: structured order delta (see parseVoiceOrder return value).
 *
 * No network calls, no API keys, no randomness.
 */

const { MENU, getMenuItem, priceFor } = require("./menu");

const NUMBER_WORDS = new Map([
  ["ek", 1],
  ["ik", 1],
  ["one", 1],
  ["do", 2],
  ["two", 2],
  ["teen", 3],
  ["tin", 3],
  ["three", 3],
  ["chaar", 4],
  ["char", 4],
  ["four", 4],
  ["paanch", 5],
  ["panch", 5],
  ["five", 5],
  ["chhe", 6],
  ["che", 6],
  ["chhah", 6],
  ["six", 6],
  ["saat", 7],
  ["seven", 7],
  ["aath", 8],
  ["eight", 8],
  ["nau", 9],
  ["nine", 9],
  ["das", 10],
  ["ten", 10]
]);

const HALF_WORDS = new Set(["half", "haaf", "aadha", "adha", "aadhi", "ardh"]);
const FULL_WORDS = new Set(["full", "pura", "poora"]);

const PARCEL_RE = /\b(?:parcel|pack|packing|takeaway|take\s+away|le\s?jaana|leke\s?jana|le\s?jana)\b/;
const DINE_RE = /\b(?:dine\s+in|yahan|yahin|khana|baith\s?ke|table)\b/;
const REMOVE_RE = /\b(?:hata|hatao|hatado|remove|delete|cancel|nikal|nikalo|nikaldo|nahi\s+chahiye|mat\s+do|mat\s+bhejo|kam\s+kar\s*do)\b/;
const DEVANAGARI_REMOVE_WORDS = ["हटा", "हटाओ", "निकाल", "रद्द", "मत भेजो"];

const STOPWORDS = new Set([
  "bhaiya",
  "bhai",
  "bhaiyya",
  "bhaiyaa",
  "sir",
  "madam",
  "ji",
  "please",
  "plz",
  "dena",
  "de",
  "do",
  "dijiye",
  "dedo",
  "karo",
  "kar",
  "kardo",
  "add",
  "lagao",
  "laga",
  "lagado",
  "chahiye",
  "mujhe",
  "mera",
  "mere",
  "hum",
  "ko",
  "ek",
  "aur",
  "and",
  "plus",
  "ke",
  "ka",
  "ki",
  "mein",
  "me",
  "se",
  "par",
  "toh",
  "to",
  "zara",
  "thoda",
  "plate",
  "half",
  "haaf",
  "aadha",
  "adha",
  "ardh",
  "full",
  "pura",
  "poora",
  "parcel",
  "pack",
  "packing",
  "takeaway",
  "take",
  "away",
  "dine",
  "in",
  "yahan",
  "yahin",
  "khana",
  "baith",
  "table",
  "hata",
  "hatao",
  "hatado",
  "remove",
  "cancel",
  "delete",
  "nikal",
  "nikalo",
  "nikaldo",
  "nahi",
  "mat",
  "kam",
  "wala",
  "wali",
  "kya",
  "kaun",
  "kaunsa",
  "hai",
  "haan",
  "hmm",
  "ok",
  "okay",
  "total",
  "check",
  "confirm",
  "dabayein",
  "dabana",
  "daba",
  "order",
  "karna",
  "lena",
  "le",
  "lo",
  "fresh",
  "garam",
  "jaldi",
  "bhej",
  "bhejo",
  "bhejna",
  "chalo",
  "acha",
  "achha",
  "theek",
  "thik",
  "bilkul",
  "bas",
  "quick",
  "cash",
  "upi",
  "payment",
  "pay",
  "rupees",
  "rupaye",
  "rs",
  "bill"
]);

for (const word of NUMBER_WORDS.keys()) STOPWORDS.add(word);

// Tokens that exist in menu aliases but are too generic to identify an item alone.
const SOFT_BLOCKLIST = new Set(["bada", "big", "small", "chhota", "extra", "spicy", "teekha", "sweet", "butter", "cool"]);

const UNKNOWN_TERMS = [
  "pizza",
  "pizzas",
  "पिज्जा",
  "पिज़्ज़ा",
  "burger",
  "burgers",
  "बर्गर",
  "hamburger",
  "pasta",
  "sandwich",
  "sandwiches",
  "fries",
  "french fries",
  "coke",
  "coca cola",
  "pepsi",
  "sprite",
  "fanta",
  "limca",
  "thums up",
  "ice cream",
  "icecream",
  "cake",
  "cakes",
  "pastry",
  "pastries",
  "dosa",
  "dosas",
  "idli",
  "idlis",
  "biryani",
  "maggi",
  "मैगी",
  "noodles",
  "water",
  "paani",
  "chocolate",
  "milk",
  "juice",
  "shake",
  "milkshake",
  "taco",
  "hot dog",
  "donut",
  "doughnut",
  "brownie",
  "gulab jamun",
  "rasgulla",
  "kulfi",
  "falooda",
  "rajma",
  "rice",
  "chawal",
  "roti",
  "naan",
  "paratha",
  "omelette",
  "omelet",
  "mutton",
  "chicken",
  "fish",
  "paneer tikka",
  "chilli paneer",
  "chicken roll",
  "egg curry",
  "fried rice",
  "manchurian",
  "spring roll",
  "hakka noodles",
  "chole kulche",
  "rajma chawal",
  "curd rice",
  "raita",
  "papad",
  "salad",
  "soup"
];

const UNKNOWN_TERMS_SORTED = [...new Set(UNKNOWN_TERMS)].sort((a, b) => b.length - a.length);

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

function normalize(text) {
  return String(text == null ? "" : text)
    .toLowerCase()
    .replace(/[०१२३४५६७८९]/g, (digit) => String(DEVANAGARI_DIGITS.indexOf(digit)))
    .replace(/&/g, " aur ")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isWordChar(char) {
  return char ? /[\p{L}\p{M}\p{N}]/u.test(char) : false;
}

function tokenize(text) {
  const tokens = [];
  const re = /[\p{L}\p{M}\p{N}]+/gu;
  let match;
  while ((match = re.exec(text)) !== null) {
    tokens.push({ value: match[0], start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function rangeOverlaps(ranges, start, end) {
  return ranges.some((range) => start < range.end && end > range.start);
}

const ALIAS_INDEX = [];
for (const item of MENU) {
  for (const alias of item.aliases) {
    const normalizedAlias = normalize(alias);
    if (normalizedAlias) ALIAS_INDEX.push({ itemId: item.id, alias: normalizedAlias });
  }
}
ALIAS_INDEX.sort((a, b) => b.alias.length - a.alias.length);

const TOKEN_INDEX = new Map();
function addIndexToken(token, itemId) {
  if (token.length < 3 || STOPWORDS.has(token) || SOFT_BLOCKLIST.has(token)) return;
  if (!TOKEN_INDEX.has(token)) TOKEN_INDEX.set(token, new Set());
  TOKEN_INDEX.get(token).add(itemId);
}
for (const item of MENU) {
  for (const source of [item.name, item.hindiName, ...item.aliases]) {
    const words = normalize(source).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
    for (const word of words) addIndexToken(word, item.id);
  }
}

function findAliasMatches(text) {
  const used = new Uint8Array(text.length);
  const matches = [];

  for (const entry of ALIAS_INDEX) {
    let from = 0;
    while (from <= text.length - entry.alias.length) {
      const index = text.indexOf(entry.alias, from);
      if (index === -1) break;
      const end = index + entry.alias.length;
      const before = index === 0 ? "" : text[index - 1];
      const after = end >= text.length ? "" : text[end];

      let free = true;
      for (let i = index; i < end; i += 1) {
        if (used[i]) {
          free = false;
          break;
        }
      }

      if (!isWordChar(before) && !isWordChar(after) && free) {
        matches.push({ itemId: entry.itemId, alias: entry.alias, start: index, end, kind: "alias" });
        for (let i = index; i < end; i += 1) used[i] = 1;
        from = end;
      } else {
        from = index + 1;
      }
    }
  }

  return matches.sort((a, b) => a.start - b.start || b.end - a.end);
}

function findUnknownTerms(text, blockedRanges) {
  const used = new Uint8Array(text.length);
  const found = [];

  for (const term of UNKNOWN_TERMS_SORTED) {
    let from = 0;
    while (from <= text.length - term.length) {
      const index = text.indexOf(term, from);
      if (index === -1) break;
      const end = index + term.length;
      const before = index === 0 ? "" : text[index - 1];
      const after = end >= text.length ? "" : text[end];

      let free = !rangeOverlaps(blockedRanges, index, end);
      if (free) {
        for (let i = index; i < end; i += 1) {
          if (used[i]) {
            free = false;
            break;
          }
        }
      }

      if (!isWordChar(before) && !isWordChar(after) && free) {
        found.push({ term, start: index, end });
        for (let i = index; i < end; i += 1) used[i] = 1;
        from = end;
      } else {
        from = index + 1;
      }
    }
  }

  found.sort((a, b) => a.start - b.start);
  const seen = new Set();
  return found.filter((entry) => {
    if (seen.has(entry.term)) return false;
    seen.add(entry.term);
    return true;
  });
}

function detectOrderType(text) {
  if (PARCEL_RE.test(text)) return "PARCEL";
  if (DINE_RE.test(text)) return "DINE_IN";
  return null;
}

function hasRemoveIntent(text) {
  return REMOVE_RE.test(text) || DEVANAGARI_REMOVE_WORDS.some((word) => text.includes(word));
}

function extractQuantityAndPortion(windowText) {
  const tokens = windowText.split(/\s+/).filter(Boolean);
  let qty = null;
  let portion = null;

  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i];
    if (qty === null) {
      if (/^\d{1,2}$/.test(token)) {
        qty = clamp(parseInt(token, 10), 1, 99);
        continue;
      }
      if (NUMBER_WORDS.has(token)) {
        qty = NUMBER_WORDS.get(token);
        continue;
      }
    }
    if (portion === null) {
      if (HALF_WORDS.has(token)) {
        portion = "half";
        continue;
      }
      if (FULL_WORDS.has(token)) {
        portion = "full";
      }
    }
  }

  return { qty: qty === null ? 1 : qty, portion, explicitQty: qty !== null };
}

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
  return capitalize(
    `${prefix}${cartSummary(cart)}, total ${totalAmount} rupaye. Check karke confirm dabayein.`
  );
}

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
  let spokenReply;

  if (removedItems.length) {
    const summary = removedItems
      .map((line) => `${qtyWord(line.qty)} ${portionLabel(line)}${line.name}`)
      .join(" aur ");
    const removedQty = removedItems.reduce((sum, line) => sum + line.qty, 0);
    spokenReply = `Theek hai, ${summary} ${removedQty > 1 ? "hata diye" : "hata diya"}.`;
    if (updatedCart.length) spokenReply += ` Ab total ${totalAmount} rupaye.`;
    else spokenReply += " Cart ab khali hai.";
    if (needsDisambiguation) {
      spokenReply += ` ${choicePrompt(vagueItems)} Kaunsa item hatana hai?`;
    } else if (unknownItems.length) {
      spokenReply += ` ${unknownList} hamare menu mein nahi hai.`;
    }
  } else if (needsDisambiguation) {
    spokenReply = `${choicePrompt(vagueItems)} Kaunsa item hatana hai?`;
  } else if (unknownItems.length) {
    spokenReply = `${unknownList} hamare menu mein nahi hai.`;
  } else if (missing.length) {
    spokenReply = `Cart mein ${formatList(missing)} nahi mila.`;
    if (updatedCart.length) spokenReply += ` Abhi total ${totalAmount} rupaye.`;
  } else {
    spokenReply = "Kya hatana hai? Item ka naam bataiye.";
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
    confidence
  };
}

function parseVoiceOrder(input = {}) {
  const transcript = typeof input.transcript === "string" ? input.transcript : "";
  const updatedCart = normalizeCart(input.currentCart);
  const base = {
    updatedCart,
    addedItems: [],
    removedItems: [],
    orderType: null,
    totalAmount: sumCart(updatedCart),
    needsDisambiguation: false,
    disambiguationOptions: [],
    unknownItems: [],
    spokenReply: "",
    confidence: 0.05
  };

  const text = normalize(transcript);
  if (!text) {
    return { ...base, spokenReply: "Kuch sunai nahi diya. Phir se boliye." };
  }

  const orderType = detectOrderType(text);
  base.orderType = orderType;

  const fullMatches = findAliasMatches(text);
  const unknownFound = findUnknownTerms(text, fullMatches);
  const unknownItems = unknownFound.map((entry) => entry.term);
  const unknownRanges = unknownFound.map((entry) => ({ start: entry.start, end: entry.end }));
  const fullItemIds = new Set(fullMatches.map((match) => match.itemId));

  const vagueMap = new Map();
  const vagueRanges = [];
  const softCandidates = [];

  for (const token of tokenize(text)) {
    if (token.value.length < 3 || STOPWORDS.has(token.value)) continue;
    if (rangeOverlaps(fullMatches, token.start, token.end)) continue;
    if (rangeOverlaps(unknownRanges, token.start, token.end)) continue;

    const itemIds = TOKEN_INDEX.get(token.value);
    if (!itemIds) continue;

    if (itemIds.size === 1) {
      const [itemId] = itemIds;
      if (!fullItemIds.has(itemId)) {
        softCandidates.push({ itemId, start: token.start, end: token.end, kind: "soft" });
      }
    } else if (itemIds.size > 1) {
      vagueRanges.push({ start: token.start, end: token.end });
      for (const itemId of itemIds) {
        const item = getMenuItem(itemId);
        if (item) vagueMap.set(itemId, item);
      }
    }
  }

  const seenSoft = new Set();
  const softMatches = softCandidates.filter((match) => {
    if (seenSoft.has(match.itemId)) return false;
    seenSoft.add(match.itemId);
    return true;
  });

  const matches = [...fullMatches, ...softMatches].sort(
    (a, b) => a.start - b.start || b.end - a.end
  );
  const vagueItems = MENU.filter((item) => vagueMap.has(item.id));
  const hintRanges = [...vagueRanges, ...unknownRanges];

  const matchDetails = [];
  let previousEnd = 0;
  for (const match of matches) {
    let windowStart = previousEnd;
    for (const hint of hintRanges) {
      if (hint.start >= windowStart && hint.end <= match.start && hint.end > windowStart) {
        windowStart = hint.end;
      }
    }
    const quantity = extractQuantityAndPortion(text.slice(windowStart, match.start));
    matchDetails.push({ ...match, ...quantity });
    previousEnd = match.end;
  }

  if (hasRemoveIntent(text)) {
    return handleRemoval({
      updatedCart,
      orderType,
      matchDetails,
      vagueItems,
      unknownItems
    });
  }

  const addedItems = [];
  for (const match of matchDetails) {
    const item = getMenuItem(match.itemId);
    if (!item) continue;

    let portion = match.portion;
    if (portion === "half" && typeof item.halfPrice !== "number") portion = "full";
    if (!portion) portion = "full";

    const unitPrice = priceFor(item, portion);
    const line = {
      id: item.id,
      name: item.name,
      hindiName: item.hindiName,
      category: item.category,
      emoji: item.emoji,
      qty: match.qty,
      portion,
      unitPrice,
      lineTotal: unitPrice * match.qty
    };
    mergeLine(updatedCart, line);
    mergeLine(addedItems, line);
  }

  const totalAmount = sumCart(updatedCart);
  const needsDisambiguation = vagueItems.length > 1;
  const unknownList = formatList(unknownItems.map(titleCase));
  let spokenReply;

  if (needsDisambiguation) {
    const prompt = choicePrompt(vagueItems);
    const leadParts = [];
    if (addedItems.length) leadParts.push(`${formatList(addedItems.map((line) => line.name))} add kar diya.`);
    if (unknownItems.length) leadParts.push(`${unknownList} hamare menu mein nahi hai.`);
    const lead = leadParts.join(" ");
    spokenReply = lead ? `${lead} ${prompt} Kaunsa item chahiye?` : `${prompt} Kaunsa item chahiye?`;
  } else if (unknownItems.length) {
    if (addedItems.length) {
      spokenReply = `${unknownList} hamare menu mein nahi hai. ${buildConfirmation(
        updatedCart,
        totalAmount,
        orderType
      )}`;
    } else {
      spokenReply = `Sorry, ${unknownList} hamare menu mein nahi hai. Momos, rolls, chaat, chowmein ya chai try karein?`;
    }
  } else if (addedItems.length) {
    spokenReply = buildConfirmation(updatedCart, totalAmount, orderType);
  } else {
    spokenReply = "Maaf kijiye, samajh nahi aaya. Momos, roll, chaat, chai ya kuch aur boliye.";
  }

  const explicitQtyCount = matchDetails.filter((match) => match.explicitQty).length;
  let confidence = 0.5;
  if (addedItems.length) confidence += 0.3;
  if (matchDetails.length > 0 && explicitQtyCount === matchDetails.length) confidence += 0.1;
  if (orderType) confidence += 0.05;
  if (softMatches.length) confidence -= 0.05;
  if (needsDisambiguation) confidence -= 0.2;
  if (unknownItems.length) confidence -= 0.1;
  if (!addedItems.length && !needsDisambiguation && !unknownItems.length) confidence = 0.15;
  confidence = Math.round(Math.min(0.98, Math.max(0.05, confidence)) * 100) / 100;

  return {
    updatedCart,
    addedItems,
    removedItems: [],
    orderType,
    totalAmount,
    needsDisambiguation,
    disambiguationOptions: needsDisambiguation ? vagueItems : [],
    unknownItems,
    spokenReply,
    confidence
  };
}

module.exports = { parseVoiceOrder };
