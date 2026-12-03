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
 * Spoken replies are returned in both Romanized Hinglish (spokenReply) and
 * Devanagari Hindi (spokenReplyHi).
 *
 * No network calls, no API keys, no randomness.
 */

const { MENU, getMenuItem, priceFor } = require("./menu");
const { NUMBER_WORDS, HALF_WORDS, FULL_WORDS, PARCEL_RE, DINE_RE, REMOVE_RE, DEVANAGARI_REMOVE_WORDS, STOPWORDS } = require("./parser-lexicon");
const { normalize, preNormalize, tokenize, clamp, rangeOverlaps } = require("./parser-text");
const { TOKEN_INDEX, FUZZY_MIN_TOKEN_LENGTH, findAliasMatches, findUnknownTerms, fuzzyMatchItems } = require("./parser-match");
const { formatList, choicePrompt, hindiFormatList, hindiChoicePrompt, titleCase, buildConfirmation } = require("./parser-reply");
const { mergeLine, normalizeCart, sumCart } = require("./parser-cart");
const { handleRemoval } = require("./parser-removal");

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
