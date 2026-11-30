"use strict";

/**
 * Deterministic offline Hindi/Hinglish voice-order parser.
 *
 * Input:  { transcript: string, currentCart?: CartLine[], alternatives?: string[] }
 * Output: structured order delta (see parseVoiceOrder return value).
 *
 * Devanagari speech is pre-normalized (digits, Hindi number/portion/parcel/
 * dine-in/removal words, nukta variants) and unmatched tokens are fuzzy-matched
 * (Levenshtein) strictly against menu item names and aliases.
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
    .normalize("NFD")
    .replace(/\u093C/g, "") // strip nukta: मोमोज़ → मोमोज, कॉफ़ी → कॉफी (matches menu aliases)
    .toLowerCase()
    .replace(/[०१२३४५६७८९]/g, (digit) => String(DEVANAGARI_DIGITS.indexOf(digit)))
    .replace(/&/g, " aur ")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* Devanagari → Roman map for words the parser already understands.
   Menu item names are deliberately NOT mapped here: their Devanagari forms
   (hindiName values in src/menu.js) are matched directly against the
   Devanagari aliases during alias matching. */
const HINDI_WORD_MAP = new Map([
  // Hindi number words 1-6
  ["एक", "ek"], ["दो", "do"], ["तीन", "teen"], ["चार", "chaar"],
  ["पाँच", "paanch"], ["पांच", "paanch"], ["छह", "chhe"], ["छे", "chhe"],
  // portion words: half / full
  ["आधा", "aadha"], ["आधी", "aadhi"], ["पूरा", "poora"], ["हाफ", "half"], ["फुल", "full"],
  // parcel words
  ["पार्सल", "parcel"], ["पैकिंग", "packing"], ["पैकेट", "pack"], ["पैक", "pack"],
  ["टेकअवे", "takeaway"], ["टेक", "take"], ["अवे", "away"],
  ["ले", "le"], ["लेके", "leke"], ["जाओ", "jana"], ["जाना", "jana"],
  // dine-in words
  ["यहीं", "yahin"], ["यहाँ", "yahan"], ["खाना", "khana"], ["टेबल", "table"],
  ["बैठकर", "baith ke"], ["बैठके", "baith ke"], ["डाइन", "dine"], ["इन", "in"],
  // removal words (mapped to phrases REMOVE_RE already knows)
  ["हटा", "hata"], ["हटाओ", "hatao"], ["हटाना", "hata"], ["हटाने", "hata"],
  ["निकाल", "nikal"], ["निकालो", "nikalo"], ["निकालें", "nikalo"],
  ["रद्द", "cancel"], ["नहीं", "nahi"], ["चाहिए", "chahiye"], ["मत", "mat"],
  ["भेजो", "bhejo"], ["भेज", "bhej"], ["भेजना", "bhejna"], ["कम", "kam"],
  // common polite fillers so quantity windows stay clean
  ["भैया", "bhaiya"], ["भाई", "bhai"], ["सर", "sir"], ["मैडम", "madam"], ["जी", "ji"],
  ["कृपया", "please"], ["मुझे", "mujhe"], ["हमें", "hum"], ["हम", "hum"],
  ["देना", "dena"], ["दीजिए", "dijiye"], ["दे", "de"], ["दें", "de"], ["करो", "karo"],
  ["कर", "kar"], ["और", "aur"], ["प्लेट", "plate"], ["में", "mein"],
  ["का", "ka"], ["की", "ki"], ["के", "ke"], ["को", "ko"], ["से", "se"], ["पर", "par"],
  ["है", "hai"], ["हैं", "hai"], ["हाँ", "haan"], ["हम्म", "hmm"], ["ओके", "okay"],
  ["क्या", "kya"], ["कौन", "kaun"], ["कौनसा", "kaunsa"], ["जल्दी", "jaldi"],
  ["गरम", "garam"], ["गर्म", "garam"], ["ताजा", "fresh"],
  ["ठीक", "theek"], ["अच्छा", "achha"], ["बिल्कुल", "bilkul"], ["बस", "bas"],
  ["टोटल", "total"], ["बिल", "bill"], ["रुपये", "rupaye"], ["रुपए", "rupaye"],
  ["कैश", "cash"], ["यूपीआई", "upi"]
]);

/* Maps Devanagari speech to the Roman tokens the parser understands, one word
   at a time, so Devanagari numbers/portions/parcel/dine-in/removal words flow
   through the exact same pipeline as their Romanized equivalents. */
function preNormalize(text) {
  let s = String(text == null ? "" : text);
  if (!s) return s;
  s = s.normalize("NFD").replace(/\u093C/g, "");
  s = s.replace(/[\p{L}\p{M}]+/gu, (word) => {
    const mapped = HINDI_WORD_MAP.get(word);
    return mapped || word;
  });
  return s;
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
  // Every hindiName is already listed in aliases, but index it explicitly so a
  // future menu edit cannot silently drop Devanagari matching.
  const aliasSources = item.aliases.includes(item.hindiName)
    ? item.aliases
    : [...item.aliases, item.hindiName];
  for (const alias of aliasSources) {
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

/* ---------- Fuzzy (Levenshtein) matching, strictly against menu words ----------
   Speech-to-text often misspells item names ("chowmine", "momoz" → "momojs").
   Unmatched tokens are compared to menu item name/alias words only: short
   tokens (4-5 chars) tolerate distance 1, longer tokens tolerate distance 2.
   Stopwords, soft-blocklisted words and short words are never candidates, so
   unrelated foods never match. */

const FUZZY_MIN_TOKEN_LENGTH = 4;

function levenshteinWithin(a, b, max) {
  if (a === b) return 0;
  const aLen = a.length;
  const bLen = b.length;
  if (Math.abs(aLen - bLen) > max) return max + 1;
  let prev = new Array(bLen + 1);
  let curr = new Array(bLen + 1);
  for (let j = 0; j <= bLen; j += 1) prev[j] = j;
  for (let i = 1; i <= aLen; i += 1) {
    curr[0] = i;
    let rowMin = i;
    const aChar = a[i - 1];
    for (let j = 1; j <= bLen; j += 1) {
      const cost = aChar === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > max) return max + 1;
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[bLen];
}

const FUZZY_WORD_INDEX = [];
for (const item of MENU) {
  for (const source of [item.name, item.hindiName, ...item.aliases]) {
    const words = normalize(source).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
    for (const word of words) {
      if (word.length < FUZZY_MIN_TOKEN_LENGTH) continue;
      if (STOPWORDS.has(word) || SOFT_BLOCKLIST.has(word)) continue;
      let entry = FUZZY_WORD_INDEX.find((candidate) => candidate.word === word);
      if (!entry) {
        entry = { word, itemIds: new Set() };
        FUZZY_WORD_INDEX.push(entry);
      }
      entry.itemIds.add(item.id);
    }
  }
}

const FUZZY_CACHE = new Map();
const FUZZY_CACHE_LIMIT = 1000;

/* Returns the set of item ids whose words sit at the minimal Levenshtein
   distance from the token (within the allowed budget), or null. */
function fuzzyMatchItems(token) {
  const cached = FUZZY_CACHE.get(token);
  if (cached !== undefined) return cached;
  const max = token.length >= 6 ? 2 : 1;
  let bestDistance = max + 1;
  let itemIds = null;
  for (const entry of FUZZY_WORD_INDEX) {
    const distance = levenshteinWithin(token, entry.word, max);
    if (distance > max) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      itemIds = new Set(entry.itemIds);
    } else if (distance === bestDistance) {
      if (!itemIds) itemIds = new Set(entry.itemIds);
      else for (const id of entry.itemIds) itemIds.add(id);
    }
  }
  if (FUZZY_CACHE.size >= FUZZY_CACHE_LIMIT) FUZZY_CACHE.clear();
  FUZZY_CACHE.set(token, itemIds);
  return itemIds;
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

function parseTranscriptOnce(transcript, currentCartInput) {
  const updatedCart = normalizeCart(currentCartInput);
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
    spokenReplyHi: "",
    confidence: 0.05
  };

  const text = normalize(preNormalize(transcript));
  if (!text) {
    return {
      ...base,
      spokenReply: "Kuch sunai nahi diya. Phir se boliye.",
      spokenReplyHi: "कुछ सुनाई नहीं दिया। फिर से बोलिए।"
    };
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

    let itemIds = TOKEN_INDEX.get(token.value);
    let kind = "soft";
    if (!itemIds) {
      // No exact token hit — try a fuzzy menu-word match (speech-to-text typos).
      if (token.value.length < FUZZY_MIN_TOKEN_LENGTH) continue;
      itemIds = fuzzyMatchItems(token.value);
      if (!itemIds) continue;
      kind = "fuzzy";
    }

    if (itemIds.size === 1) {
      const [itemId] = itemIds;
      if (!fullItemIds.has(itemId)) {
        softCandidates.push({ itemId, start: token.start, end: token.end, kind });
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
  const unknownListHi = hindiFormatList(unknownItems);
  let spokenReply;
  let spokenReplyHi;

  if (needsDisambiguation) {
    const prompt = choicePrompt(vagueItems);
    const promptHi = hindiChoicePrompt(vagueItems);
    const leadParts = [];
    const leadPartsHi = [];
    if (addedItems.length) {
      leadParts.push(`${formatList(addedItems.map((line) => line.name))} add kar diya.`);
      leadPartsHi.push(
        `${hindiFormatList(addedItems.map((line) => line.hindiName || line.name))} जोड़ दिया।`
      );
    }
    if (unknownItems.length) {
      leadParts.push(`${unknownList} hamare menu mein nahi hai.`);
      leadPartsHi.push(`${unknownListHi} हमारे मेन्यू में नहीं है।`);
    }
    const lead = leadParts.join(" ");
    const leadHi = leadPartsHi.join(" ");
    spokenReply = lead ? `${lead} ${prompt} Kaunsa item chahiye?` : `${prompt} Kaunsa item chahiye?`;
    spokenReplyHi = leadHi ? `${leadHi} ${promptHi} कौन सा आइटम चाहिए?` : `${promptHi} कौन सा आइटम चाहिए?`;
  } else if (unknownItems.length) {
    if (addedItems.length) {
      const confirmation = buildConfirmation(updatedCart, totalAmount, orderType);
      spokenReply = `${unknownList} hamare menu mein nahi hai. ${confirmation.en}`;
      spokenReplyHi = `${unknownListHi} हमारे मेन्यू में नहीं है। ${confirmation.hi}`;
    } else {
      spokenReply = `Sorry, ${unknownList} hamare menu mein nahi hai. Momos, rolls, chaat, chowmein ya chai try karein?`;
      spokenReplyHi = `क्षमा करें, ${unknownListHi} हमारे मेन्यू में नहीं है। मोमोज़, रोल, चाट, चाउमीन या चाय आज़माइए?`;
    }
  } else if (addedItems.length) {
    const confirmation = buildConfirmation(updatedCart, totalAmount, orderType);
    spokenReply = confirmation.en;
    spokenReplyHi = confirmation.hi;
  } else {
    spokenReply = "Maaf kijiye, samajh nahi aaya. Momos, roll, chaat, chai ya kuch aur boliye.";
    spokenReplyHi = "माफ़ कीजिए, समझ नहीं आया। मोमोज़, रोल, चाट, चाय या कुछ और बोलिए।";
  }

  const explicitQtyCount = matchDetails.filter((match) => match.explicitQty).length;
  const fuzzyCount = softMatches.filter((match) => match.kind === "fuzzy").length;
  let confidence = 0.5;
  if (addedItems.length) confidence += 0.3;
  if (matchDetails.length > 0 && explicitQtyCount === matchDetails.length) confidence += 0.1;
  if (orderType) confidence += 0.05;
  if (softMatches.length) confidence -= 0.05;
  if (fuzzyCount) confidence -= 0.05;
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
    spokenReplyHi,
    confidence
  };
}

/* Menu-match confidence used to pick between speech-recognition candidates:
   the parser's own confidence plus a bonus when the cart actually changed and
   a penalty for every unknown item. */
function scoreParseResult(result) {
  if (!result) return -1;
  let score = result.confidence;
  if ((result.addedItems && result.addedItems.length) ||
      (result.removedItems && result.removedItems.length)) {
    score += 0.15;
  }
  if (result.unknownItems && result.unknownItems.length) {
    score -= 0.1 * result.unknownItems.length;
  }
  return score;
}

function parseVoiceOrder(input = {}) {
  const transcript = typeof input.transcript === "string" ? input.transcript : "";
  const alternatives = Array.isArray(input.alternatives)
    ? input.alternatives
        .filter((alt) => typeof alt === "string" && alt.trim())
        .slice(0, 5)
    : [];
  const currentCart = Array.isArray(input.currentCart) ? input.currentCart : [];

  // The transcript is always candidate #0, so ties keep the caller's text;
  // with no alternatives this is exactly the single-transcript parse.
  const candidates = [transcript, ...alternatives];
  let best = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    const result = parseTranscriptOnce(candidate, currentCart);
    const score = scoreParseResult(result);
    if (best === null || score > bestScore) {
      best = result;
      bestScore = score;
    }
  }
  return best;
}

module.exports = { parseVoiceOrder };
