"use strict";

/* Menu matching: alias index, single-token index, and lightweight Levenshtein
   fuzzy matching strictly against menu item names and aliases. */

const { MENU } = require("./menu");
const { STOPWORDS, SOFT_BLOCKLIST, UNKNOWN_TERMS_SORTED } = require("./parser-lexicon");
const { normalize, isWordChar, rangeOverlaps } = require("./parser-text");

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

module.exports = {
  ALIAS_INDEX,
  TOKEN_INDEX,
  FUZZY_MIN_TOKEN_LENGTH,
  findAliasMatches,
  findUnknownTerms,
  fuzzyMatchItems
};
