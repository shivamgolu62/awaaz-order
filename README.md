# Awaaz-Order — Hackathon Submission

**Wired dual-screen voice ordering + Green UPI / Red Cash verification for Indian street vendors.**

---

## 🚀 One-Command Start (Docker)

```bash
docker compose up --build
```

Then open **http://localhost:3000** — the Split-Screen UI loads instantly.
- `/customer` — Customer Kiosk only
- `/vendor`  — Vendor Order Board only

**No `.env` file, no API keys, no manual steps.** Runs fully offline.

---

## 🔐 Zero-Key Mode (Runs 100% Offline)

- **Built-in deterministic offline Hindi/Hinglish parser** — no cloud calls ever.
- **Web Speech API** (`hi-IN` / `en-IN`) runs in the browser.
- `GET /api/status` checks `OPTIONAL_LLM_API_KEY` safely:
  - **Absent (default):** `aiMode: "offline-hinglish-engine"` + "Cloud AI key not set — running built-in offline Hindi/Hinglish voice engine"
  - **Present:** `aiMode: "cloud-ai-enabled"` (parser unchanged)

---

## ⚡ Quick Judge Test Checklist (30 seconds)

| # | Action | Expected |
|---|--------|----------|
| 1 | Open http://localhost:3000 | Split screen: **Customer Kiosk** (left) + **Vendor Board** (right) |
| 2 | Click **Demo 1** "Do half paneer momo + chai, parcel" | Cart shows 2× Half Paneer Momos + 1 Chai = **₹140**, badge `PARCEL` |
| 3 | Click **Demo 2** "Ek samosa + do pani puri, dine in" | Cart shows 1 Samosa + 2 Pani Puri = **₹105**, badge `DINE_IN` |
| 4 | Click **Demo 3** "Ek paneer momo hata do" | Removes 1 Half Paneer Momos → cart total **₹80** |
| 5 | Click **Demo 4** "Ek paneer dena" | **Disambiguation Modal** opens → tap "Paneer Momos" or "Paneer Roll" to add |
| 6 | Click **Demo 5** "Ek pizza + burger" | **Amber alert** "Menu mein nahi mila: Pizza, Burger" — cart untouched |
| 7 | Click **"Confirm Order (₹...)"** → **Online UPI** | UPI string + SVG QR shown → click **"Simulate UPI Payment Verified"** → **Token screen** with giant `#01`, **GREEN "UPI PAID"** badge |
| 8 | New order → **"Confirm Order"** → **Cash** | Token screen with **RED "CASH DUE — PAY ₹X AT COUNTER"** |
| 9 | Vendor Board (right panel) → click **"Cash Received (Mark Paid)"** on red card | Card turns **GREEN**, badge updates to **UPI PAID** |
| 10 | Vendor Board → **"Handed Over / Done"** | Order moves to **Completed** collapsible list |
| 11 | Vendor Board → toggle **"Optional AI Voice Training Consent"** ON | Consent enabled; expand "Preview consented voice logs" to see anonymized entries |

---

## 📁 Folder Structure

```
Awaaz-Order/
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── server.js
├── README.md
├── src/
│   ├── menu.js      # 16 items, price helpers
│   ├── parser.js    # offline Hinglish parser
│   └── store.js     # in-memory orders, tokens, stats, consent
├── public/
│   ├── index.html   # single shell for split/customer/vendor
│   ├── styles.css   # high-contrast, responsive, no external fonts
│   └── app.js       # vanilla JS: voice, cart, WS, modals, vendor board
└── test-*.js        # parser + server verification (npm test)
```

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      Awaaz-Order (port 3000)                    │
│  ┌───────────────────────┐  ┌────────────────────────────────┐ │
│  │   Customer Kiosk      │  │       Vendor Board             │ │
│  │   (left / /customer)  │  │       (right / /vendor)        │ │
│  │  • Voice + text input │  │  • WebSocket STATE_SYNC        │ │
│  │  • 5 one-click demos  │  │  • Live stats strip            │ │
│  │  • Menu grid +/-      │  │  • Quick cash (+₹10/+₹20)      │ │
│  │  • Cart + confirm     │  │  • Active queue (green/red)    │ │
│  │  • UPI QR + Cash pay  │  │  • Complete / mark-paid        │ │
│  │  • Token screen       │  │  • Consent toggle + logs       │ │
│  └───────────────────────┘  └────────────────────────────────┘ │
│                          ▲                    ▲                 │
│                          │ WebSocket          │                 │
│                          ▼                    │                 │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                      Backend (Express + WS)               │  │
│  │  • /api/parse-voice (offline Hinglish parser)             │  │
│  │  • /api/orders, /api/orders/:id/mark-paid, /complete      │  │
│  │  • /api/orders/quick-cash                                 │  │
│  │  • /api/settings/voice-opt-in                             │  │
│  │  • In-memory Store: tokens #01–#99, stats, consent logs   │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

---

## API Reference

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/status` | Service, AI mode, key status |
| GET | `/api/menu` | 16 menu items |
| POST | `/api/parse-voice` | Parse `{ transcript, currentCart }` |
| GET | `/api/state` | Orders, stats, consent, voice logs |
| POST | `/api/orders` | Create order (`items`, `orderType`, `paymentMethod`, optional `transcript`) |
| POST | `/api/orders/:id/mark-paid` | Turn `CASH_DUE` into `PAID` |
| POST | `/api/orders/:id/complete` | Mark order `COMPLETED` |
| POST | `/api/orders/quick-cash` | Record walk-up cash (`amount: 10` or `20`) |
| POST | `/api/settings/voice-opt-in` | Toggle consent (`{ enabled: boolean }`) |

**WebSocket** `ws://localhost:3000` → `STATE_SYNC` on connect and after every mutation.

---

## Parser — 5 Required Demo Cases (all passing)

| # | Transcript | Expected Result |
|---|------------|-----------------|
| 1 | `Bhaiya do half plate paneer momo aur ek masala chai parcel kar do` | 2× half Paneer Momos + 1 Chai = **₹140**, `PARCEL` |
| 2 | `Ek samosa aur do pani puri dine in` | 1 Samosa + 2 Pani Puri = **₹105**, `DINE_IN` |
| 3 | `Ek paneer momo hata do` | Removes 1 half Paneer Momos → remaining **₹80** |
| 4 | `Bhaiya ek paneer dena` | **Disambiguation** → Paneer Momos vs Paneer Roll (no guess) |
| 5 | `Ek pizza aur burger dena` | **Unknown items** alert, cart untouched, polite Hinglish reply |

Run `npm test` → `ALL PARSER TESTS PASSED (14 cases, 0 failures)` + `ALL SERVER TESTS PASSED (24 cases, 0 failures)`.

---

## Menu (16 items)

| ID | Name | Category | Full | Half |
|----|------|----------|------|------|
| veg-momos | Veg Momos | Momos | ₹60 | ₹40 |
| paneer-momos | Paneer Momos | Momos | ₹100 | ₹60 |
| kurkure-momos | Kurkure Momos | Momos | ₹110 | ₹70 |
| paneer-roll | Paneer Roll | Rolls | ₹90 | — |
| egg-roll | Egg Roll | Rolls | ₹70 | — |
| samosa | Samosa | Snacks | ₹25 | — |
| pani-puri | Pani Puri | Chaat | ₹40 | — |
| aloo-tikki-chaat | Aloo Tikki Chaat | Chaat | ₹70 | — |
| veg-chowmein | Veg Chowmein | Chinese | ₹80 | ₹50 |
| pav-bhaji | Pav Bhaji | Main Course | ₹90 | ₹60 |
| vada-pav | Vada Pav | Snacks | ₹30 | — |
| masala-chai | Masala Chai | Beverages | ₹20 | ₹10 |
| cold-coffee | Cold Coffee | Beverages | ₹60 | — |
| lassi | Lassi | Beverages | ₹50 | ₹30 |
| chole-bhature | Chole Bhature | Main Course | ₹110 | ₹70 |
| bun-maska | Bun Maska | Snacks | ₹25 | — |

---

## Order Shape

```json
{
  "id": "ord_...",
  "token": "#01",
  "items": [{ "id": "samosa", "name": "Samosa", "qty": 1, "portion": "full", "unitPrice": 25, "lineTotal": 25 }],
  "orderType": "DINE_IN",
  "totalAmount": 25,
  "paymentMethod": "CASH",
  "paymentStatus": "CASH_DUE",
  "status": "ACTIVE",
  "createdAt": "2026-11-29T00:00:00.000Z"
}
```
- UPI → created `PAID`
- CASH → created `CASH_DUE`, mark-paid → `PAID`
- Quick-cash → immediately `PAID`
- Tokens sequential `#01`–`#99` (wrap)
- In-memory; resets on restart

---

## Voice Consent (Vendor Opt-In Only)

- `voiceDataOptIn` defaults `false`
- When enabled, order creation stores **anonymized** log:
  ```json
  { "timestamp": "...", "transcript": "Ek masala chai dena", "detectedItems": ["Masala Chai"] }
  ```
- No customer name/phone collected
- Opt-out clears existing logs

---

## Docker Files

| File | Purpose |
|------|---------|
| `Dockerfile` | `node:20-alpine`, `npm ci --omit=dev`, copies `server.js`, `src/`, `public/`, `EXPOSE 3000`, `CMD ["node","server.js"]` |
| `docker-compose.yml` | Service `awaaz-order`, `ports: ["3000:3000"]`, `environment: [PORT=3000, OPTIONAL_LLM_API_KEY=${OPTIONAL_LLM_API_KEY:-}]`, `restart: unless-stopped` — **no `env_file`** |
| `.dockerignore` | Excludes `node_modules`, `.git`, `.env*`, `*.log`, temp files |
| `.env.example` | Documents `OPTIONAL_LLM_API_KEY=` (empty = offline mode) |

---

## Hackathon Compliance Checklist

- [x] Single command start: `docker compose up --build`
- [x] No `.env` file required (`.env` in `.gitignore`, not in repo)
- [x] No `env_file` in docker-compose.yml (uses `${VAR:-}` defaults)
- [x] Port 3000 exposed and mapped
- [x] `http://localhost:3000` loads full Split-Screen UI immediately
- [x] All backend tests pass (`npm test` → 0 failures)
- [x] Frontend works offline (no CDN, no build step)
- [x] Zero-Key mode documented and verified

---

## License

MIT — hackathon prototype.