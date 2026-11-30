"use strict";

const assert = require("node:assert/strict");
const { parseVoiceOrder } = require("./src/parser");

let passed = 0;
const failures = [];

function describe(result) {
  return {
    addedItems: result.addedItems.map((line) => `${line.qty} x ${line.portion} ${line.name}`),
    removedItems: result.removedItems.map((line) => `${line.qty} x ${line.portion} ${line.name}`),
    orderType: result.orderType,
    totalAmount: result.totalAmount,
    needsDisambiguation: result.needsDisambiguation,
    disambiguationOptions: result.disambiguationOptions.map((item) => item.name),
    unknownItems: result.unknownItems,
    confidence: result.confidence,
    spokenReply: result.spokenReply,
    spokenReplyHi: result.spokenReplyHi
  };
}

function runCase(name, transcript, currentCart, assertions) {
  try {
    const result = parseVoiceOrder({ transcript, currentCart });
    assertions(result);
    passed += 1;
    console.log(`\n[PASS] ${name}`);
    console.log(`  transcript: "${transcript}"`);
    console.log(`  result: ${JSON.stringify(describe(result))}`);
    return result;
  } catch (error) {
    failures.push({ name, message: error.message });
    console.error(`\n[FAIL] ${name}`);
    console.error(`  transcript: "${transcript}"`);
    console.error(`  error: ${error.message}`);
    return null;
  }
}

function runCaseWithAlternatives(name, transcript, alternatives, currentCart, assertions) {
  try {
    const result = parseVoiceOrder({ transcript, alternatives, currentCart });
    assertions(result);
    passed += 1;
    console.log(`\n[PASS] ${name}`);
    console.log(`  transcript: "${transcript}"`);
    console.log(`  alternatives: ${JSON.stringify(alternatives)}`);
    console.log(`  result: ${JSON.stringify(describe(result))}`);
    return result;
  } catch (error) {
    failures.push({ name, message: error.message });
    console.error(`\n[FAIL] ${name}`);
    console.error(`  transcript: "${transcript}"`);
    console.error(`  alternatives: ${JSON.stringify(alternatives)}`);
    console.error(`  error: ${error.message}`);
    return null;
  }
}

console.log("Awaaz-Order parser verification");
console.log("===============================");

// 1. Required case: two items, half portions, Hindi numbers, parcel.
const case1 = runCase(
  "Parcel order with half portions",
  "Bhaiya do half plate paneer momo aur ek masala chai parcel kar do",
  [],
  (result) => {
    assert.equal(result.addedItems.length, 2);
    const momos = result.updatedCart.find((line) => line.id === "paneer-momos");
    const chai = result.updatedCart.find((line) => line.id === "masala-chai");
    assert.ok(momos, "Paneer Momos should be in the cart");
    assert.equal(momos.qty, 2);
    assert.equal(momos.portion, "half");
    assert.equal(momos.unitPrice, 60);
    assert.equal(momos.lineTotal, 120);
    assert.ok(chai, "Masala Chai should be in the cart");
    assert.equal(chai.qty, 1);
    assert.equal(result.orderType, "PARCEL");
    assert.equal(result.totalAmount, 140);
    assert.equal(result.needsDisambiguation, false);
    assert.deepEqual(result.unknownItems, []);
    assert.match(result.spokenReply, /140/);
    assert.match(result.spokenReply, /Paneer Momos/);
    assert.match(result.spokenReply, /Masala Chai/);
    assert.ok(result.confidence >= 0.9);
  }
);

// 2. Required case: dine-in, two items, Hindi numbers.
runCase(
  "Dine-in order with two items",
  "Ek samosa aur do pani puri dine in",
  [],
  (result) => {
    const samosa = result.updatedCart.find((line) => line.id === "samosa");
    const paniPuri = result.updatedCart.find((line) => line.id === "pani-puri");
    assert.equal(result.addedItems.length, 2);
    assert.equal(samosa.qty, 1);
    assert.equal(paniPuri.qty, 2);
    assert.equal(result.orderType, "DINE_IN");
    assert.equal(result.totalAmount, 105);
    assert.equal(result.needsDisambiguation, false);
    assert.match(result.spokenReply, /105/);
  }
);

// 3. Required case: removal reduces the existing cart.
runCase(
  "Remove one Paneer Momo from the cart",
  "Ek paneer momo hata do",
  case1 ? structuredClone(case1.updatedCart) : [],
  (result) => {
    const momos = result.updatedCart.find((line) => line.id === "paneer-momos");
    const chai = result.updatedCart.find((line) => line.id === "masala-chai");
    assert.equal(result.removedItems.length, 1);
    assert.equal(result.removedItems[0].id, "paneer-momos");
    assert.equal(result.removedItems[0].qty, 1);
    assert.equal(result.addedItems.length, 0);
    assert.ok(momos, "One Paneer Momos portion should remain");
    assert.equal(momos.qty, 1);
    assert.ok(chai, "Chai should be untouched");
    assert.equal(result.totalAmount, 80);
    assert.match(result.spokenReply, /hata/);
    assert.match(result.spokenReply, /80/);
  }
);

// 4. Required case: vague "paneer" must disambiguate, not guess.
runCase(
  "Vague paneer triggers disambiguation",
  "Bhaiya ek paneer dena",
  [],
  (result) => {
    assert.equal(result.needsDisambiguation, true);
    assert.equal(result.addedItems.length, 0);
    assert.equal(result.updatedCart.length, 0);
    assert.deepEqual(
      result.disambiguationOptions.map((item) => item.id),
      ["paneer-momos", "paneer-roll"]
    );
    assert.match(result.spokenReply, /Paneer Momos ya Paneer Roll\?/);
    assert.ok(result.confidence <= 0.4);
  }
);

// 5. Required case: unknown items are reported politely, without inventing menu items.
runCase(
  "Unknown pizza and burger",
  "Ek pizza aur burger dena",
  [],
  (result) => {
    assert.deepEqual(result.unknownItems, ["pizza", "burger"]);
    assert.equal(result.addedItems.length, 0);
    assert.equal(result.updatedCart.length, 0);
    assert.equal(result.needsDisambiguation, false);
    assert.match(result.spokenReply, /menu mein nahi hai/);
    assert.match(result.spokenReply, /Sorry/);
  }
);

// Additional deterministic coverage.
runCase("Vague roll disambiguates between two rolls", "Ek roll dena", [], (result) => {
  assert.equal(result.needsDisambiguation, true);
  assert.deepEqual(
    result.disambiguationOptions.map((item) => item.id),
    ["paneer-roll", "egg-roll"]
  );
});

runCase("English digits are understood", "2 samosa aur 1 masala chai", [], (result) => {
  const samosa = result.updatedCart.find((line) => line.id === "samosa");
  const chai = result.updatedCart.find((line) => line.id === "masala-chai");
  assert.equal(samosa.qty, 2);
  assert.equal(chai.qty, 1);
  assert.equal(result.totalAmount, 70);
});

runCase("Devanagari digits are understood", "२ समोसा", [], (result) => {
  const samosa = result.updatedCart.find((line) => line.id === "samosa");
  assert.equal(samosa.qty, 2);
  assert.equal(result.totalAmount, 50);
});

runCase("Removal without a quantity clears the line", "Samosa hata do", [
  { id: "samosa", qty: 2, portion: "full" }
], (result) => {
  assert.equal(result.updatedCart.length, 0);
  assert.equal(result.removedItems.length, 1);
  assert.equal(result.removedItems[0].qty, 2);
  assert.match(result.spokenReply, /khali/);
});

runCase("Valid item is kept when an unknown item is also requested", "Ek paneer momos aur ek pizza", [], (result) => {
  const momos = result.updatedCart.find((line) => line.id === "paneer-momos");
  assert.ok(momos);
  assert.equal(momos.qty, 1);
  assert.deepEqual(result.unknownItems, ["pizza"]);
  assert.match(result.spokenReply, /Pizza/);
  assert.match(result.spokenReply, /100/);
});

runCase("Unknown item not on the menu", "Ek dosa dena", [], (result) => {
  assert.deepEqual(result.unknownItems, ["dosa"]);
  assert.equal(result.addedItems.length, 0);
});

runCase("Empty transcript is handled safely", "", [], (result) => {
  assert.equal(result.addedItems.length, 0);
  assert.equal(result.needsDisambiguation, false);
  assert.match(result.spokenReply, /sunai nahi diya/);
});

runCase("Vague removal asks instead of guessing", "Paneer hata do", [
  { id: "samosa", qty: 1, portion: "full" }
], (result) => {
  assert.equal(result.needsDisambiguation, true);
  assert.equal(result.removedItems.length, 0);
  assert.deepEqual(
    result.disambiguationOptions.map((item) => item.id),
    ["paneer-momos", "paneer-roll"]
  );
  assert.match(result.spokenReply, /Kaunsa item hatana hai/);
  assert.equal(result.totalAmount, 25);
});

runCase("Clear removal plus vague removal removes the clear item and asks", "Samosa aur paneer hata do", [
  { id: "samosa", qty: 1, portion: "full" }
], (result) => {
  assert.equal(result.removedItems.length, 1);
  assert.equal(result.updatedCart.length, 0);
  assert.equal(result.needsDisambiguation, true);
  assert.match(result.spokenReply, /hata diya/);
  assert.match(result.spokenReply, /Kaunsa item hatana hai/);
});

// Devanagari input: Hindi number words, portion words, parcel word, nukta
// variants (मोमोज़) and Devanagari menu names, plus a Devanagari spoken reply.
const devanagariCase = runCase(
  "Full Devanagari order with Hindi numbers and portions",
  "भैया दो आधी प्लेट पनीर मोमोज़ और एक मसाला चाय पार्सल कर दो",
  [],
  (result) => {
    const momos = result.updatedCart.find((line) => line.id === "paneer-momos");
    const chai = result.updatedCart.find((line) => line.id === "masala-chai");
    assert.ok(momos, "Paneer Momos should be recognized from Devanagari input");
    assert.equal(momos.qty, 2);
    assert.equal(momos.portion, "half");
    assert.equal(momos.unitPrice, 60);
    assert.ok(chai, "Masala Chai should be recognized from Devanagari input");
    assert.equal(chai.qty, 1);
    assert.equal(result.orderType, "PARCEL");
    assert.equal(result.totalAmount, 140);
    assert.equal(result.needsDisambiguation, false);
    assert.deepEqual(result.unknownItems, []);
    assert.ok(result.spokenReplyHi, "Devanagari spoken reply should be present");
    assert.match(result.spokenReplyHi, /पनीर मोमोज/);
    assert.match(result.spokenReplyHi, /140/);
    assert.match(result.spokenReplyHi, /रुपये/);
  }
);

// Mixed Hindi-English input: Devanagari numbers and dine-in word with Latin
// item names.
runCase(
  "Mixed Devanagari and English order",
  "एक samosa और दो pani puri यहीं खाना",
  [],
  (result) => {
    const samosa = result.updatedCart.find((line) => line.id === "samosa");
    const paniPuri = result.updatedCart.find((line) => line.id === "pani-puri");
    assert.ok(samosa, "Samosa should be recognized");
    assert.equal(samosa.qty, 1);
    assert.ok(paniPuri, "Pani Puri should be recognized");
    assert.equal(paniPuri.qty, 2);
    assert.equal(result.orderType, "DINE_IN");
    assert.equal(result.totalAmount, 105);
    assert.equal(result.needsDisambiguation, false);
    assert.ok(result.spokenReplyHi, "Devanagari spoken reply should be present");
    assert.match(result.spokenReplyHi, /105/);
  }
);

// Devanagari item removal from an existing cart, with a Devanagari reply.
runCase(
  "Devanagari removal removes the item and replies in Devanagari",
  "पनीर मोमोज़ हटा दो",
  devanagariCase ? structuredClone(devanagariCase.updatedCart) : [],
  (result) => {
    assert.equal(result.removedItems.length, 1);
    assert.equal(result.removedItems[0].id, "paneer-momos");
    assert.equal(result.removedItems[0].qty, 2);
    assert.equal(result.addedItems.length, 0);
    assert.equal(result.updatedCart.length, 1);
    assert.equal(result.updatedCart[0].id, "masala-chai");
    assert.equal(result.totalAmount, 20);
    assert.match(result.spokenReply, /hata/);
    assert.match(result.spokenReplyHi, /हटा/);
    assert.match(result.spokenReplyHi, /20/);
  }
);

// Speech-recognition alternatives: the strongest menu-match candidate wins,
// even when it is not the first alternative and the primary is ambiguous.
runCaseWithAlternatives(
  "Alternatives fallback selects the strongest menu match",
  "Bhaiya ek paneer mamoz dena",
  ["Bhaiya ek paneer momojs dena", "Bhaiya ek paneer momos dena"],
  [],
  (result) => {
    assert.equal(result.needsDisambiguation, false);
    assert.equal(result.addedItems.length, 1);
    assert.equal(result.addedItems[0].id, "paneer-momos");
    assert.equal(result.addedItems[0].qty, 1);
    assert.equal(result.addedItems[0].unitPrice, 100);
    assert.equal(result.totalAmount, 100);
  }
);

console.log("\n===============================");
if (failures.length) {
  console.error(`${failures.length} parser test(s) failed; ${passed} passed.`);
  for (const failure of failures) console.error(` - ${failure.name}: ${failure.message}`);
  process.exit(1);
}
console.log(`ALL PARSER TESTS PASSED (${passed} cases, 0 failures)`);
