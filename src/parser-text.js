"use strict";

/* Devanagari-aware text normalization, Hindi→Roman word mapping, tokenizing. */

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

module.exports = { normalize, preNormalize, isWordChar, tokenize, clamp, rangeOverlaps };
