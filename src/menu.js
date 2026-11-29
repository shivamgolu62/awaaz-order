"use strict";

/**
 * Awaaz-Order menu.
 * 16 authentic Indian street-food items.
 * Prices are in INR. `halfPrice` is null when the item is not sold in half.
 */
const MENU = Object.freeze(
  [
    {
      id: "veg-momos",
      name: "Veg Momos",
      hindiName: "वेज मोमोज",
      category: "Momos",
      emoji: "🥟",
      price: 60,
      halfPrice: 40,
      aliases: [
        "veg momos",
        "veg momo",
        "veggie momos",
        "momos",
        "momo",
        "momo veg",
        "वेज मोमोज",
        "मोमोज",
        "वेज मोमो"
      ]
    },
    {
      id: "paneer-momos",
      name: "Paneer Momos",
      hindiName: "पनीर मोमोज",
      category: "Momos",
      emoji: "🥟",
      price: 100,
      halfPrice: 60,
      aliases: [
        "paneer momos",
        "paneer momo",
        "paneer momoz",
        "paneer mamos",
        "paneer momo plate",
        "पनीर मोमोज",
        "पनीर मोमो"
      ]
    },
    {
      id: "kurkure-momos",
      name: "Kurkure Momos",
      hindiName: "कुरकुरे मोमोज",
      category: "Momos",
      emoji: "🥟",
      price: 110,
      halfPrice: 70,
      aliases: [
        "kurkure momos",
        "kurkure momo",
        "kurkure momoz",
        "crunchy momos",
        "कुरकुरे मोमोज",
        "कुरकुरे मोमो"
      ]
    },
    {
      id: "paneer-roll",
      name: "Paneer Roll",
      hindiName: "पनीर रोल",
      category: "Rolls",
      emoji: "🌯",
      price: 90,
      halfPrice: null,
      aliases: ["paneer roll", "paneer rolls", "paneer rol", "paneer wrap", "पनीर रोल"]
    },
    {
      id: "egg-roll",
      name: "Egg Roll",
      hindiName: "एग रोल",
      category: "Rolls",
      emoji: "🌯",
      price: 70,
      halfPrice: null,
      aliases: ["egg roll", "egg rolls", "egg rol", "anda roll", "anda rol", "एग रोल", "अंडा रोल"]
    },
    {
      id: "samosa",
      name: "Samosa",
      hindiName: "समोसा",
      category: "Snacks",
      emoji: "🥙",
      price: 25,
      halfPrice: null,
      aliases: ["samosa", "samosas", "samose", "sambosa", "समोसा", "समोसे"]
    },
    {
      id: "pani-puri",
      name: "Pani Puri",
      hindiName: "पानी पूरी",
      category: "Chaat",
      emoji: "🥣",
      price: 40,
      halfPrice: null,
      aliases: [
        "pani puri",
        "pani poori",
        "paani puri",
        "panipuri",
        "golgappa",
        "gol gappa",
        "puchka",
        "puchhka",
        "पानी पूरी",
        "गोलगप्पा",
        "पुचका"
      ]
    },
    {
      id: "aloo-tikki-chaat",
      name: "Aloo Tikki Chaat",
      hindiName: "आलू टिक्की चाट",
      category: "Chaat",
      emoji: "🥔",
      price: 70,
      halfPrice: null,
      aliases: [
        "aloo tikki chaat",
        "aloo tikki",
        "aalu tikki",
        "aloo tiki",
        "aloo tikki chat",
        "आलू टिक्की चाट",
        "आलू टिक्की",
        "टिक्की चाट"
      ]
    },
    {
      id: "veg-chowmein",
      name: "Veg Chowmein",
      hindiName: "वेज चाउमीन",
      category: "Chinese",
      emoji: "🍜",
      price: 80,
      halfPrice: 50,
      aliases: [
        "veg chowmein",
        "veg chow mein",
        "chowmein",
        "chow mein",
        "chowmin",
        "chaumin",
        "वेज चाउमीन",
        "चाउमीन",
        "चाउमिन"
      ]
    },
    {
      id: "pav-bhaji",
      name: "Pav Bhaji",
      hindiName: "पाव भाजी",
      category: "Main Course",
      emoji: "🍛",
      price: 90,
      halfPrice: 60,
      aliases: ["pav bhaji", "pao bhaji", "pau bhaji", "pav bhajji", "पाव भाजी"]
    },
    {
      id: "vada-pav",
      name: "Vada Pav",
      hindiName: "वड़ा पाव",
      category: "Snacks",
      emoji: "🍔",
      price: 30,
      halfPrice: null,
      aliases: ["vada pav", "wada pav", "vadapav", "vada pao", "bada pav", "वड़ा पाव", "वडा पाव"]
    },
    {
      id: "masala-chai",
      name: "Masala Chai",
      hindiName: "मसाला चाय",
      category: "Beverages",
      emoji: "☕",
      price: 20,
      halfPrice: 10,
      aliases: [
        "masala chai",
        "masala tea",
        "cutting chai",
        "chai",
        "chay",
        "tea",
        "मसाला चाय",
        "चाय"
      ]
    },
    {
      id: "cold-coffee",
      name: "Cold Coffee",
      hindiName: "कोल्ड कॉफ़ी",
      category: "Beverages",
      emoji: "🥤",
      price: 60,
      halfPrice: null,
      aliases: ["cold coffee", "cold cofee", "cold coffe", "cool coffee", "कोल्ड कॉफ़ी", "कोल्ड कॉफी"]
    },
    {
      id: "lassi",
      name: "Lassi",
      hindiName: "लस्सी",
      category: "Beverages",
      emoji: "🥛",
      price: 50,
      halfPrice: 30,
      aliases: ["lassi", "lasi", "sweet lassi", "लस्सी"]
    },
    {
      id: "chole-bhature",
      name: "Chole Bhature",
      hindiName: "छोले भटूरे",
      category: "Main Course",
      emoji: "🍛",
      price: 110,
      halfPrice: 70,
      aliases: [
        "chole bhature",
        "chhole bhature",
        "chole bhatura",
        "chana bhatura",
        "chole bhatoore",
        "छोले भटूरे",
        "छोले भटुरे"
      ]
    },
    {
      id: "bun-maska",
      name: "Bun Maska",
      hindiName: "बन मस्का",
      category: "Snacks",
      emoji: "🍞",
      price: 25,
      halfPrice: null,
      aliases: ["bun maska", "bun butter", "maska bun", "bun makhan", "बन मस्का", "बन मक्खन"]
    }
  ].map((item) => Object.freeze({ ...item, aliases: Object.freeze([...item.aliases]) }))
);

const MENU_BY_ID = new Map(MENU.map((item) => [item.id, item]));

function getMenuItem(id) {
  return MENU_BY_ID.get(id) || null;
}

function priceFor(item, portion) {
  if (!item) return 0;
  if (portion === "half" && typeof item.halfPrice === "number") return item.halfPrice;
  return item.price;
}

module.exports = { MENU, MENU_BY_ID, getMenuItem, priceFor };
