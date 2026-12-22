# Twiggy Genie

Food ordering backend and web app built for AI assistants and safe ordering across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune).

> **Note:** Genie chat agent (M4) and automated evals (M6) are **not built yet**. See the feature status table below for exactly what works today.

---

## Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env.local` and fill in your values:
```bash
cp .env.example .env.local
```

Required variables (see `.env.example`):
- `DATABASE_URL` — Neon Postgres pooled connection URL
- `SESSION_SECRET` — random secret used to sign httpOnly session cookies (e.g. `openssl rand -base64 32`)
- `DATABASE_URL_DIRECT` — optional non-pooled connection URL for `drizzle-kit` migrations

### 3. Push schema & seed dataset
```bash
npm run db:push
npm run seed
```
Seeds 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`) from `data/twiggy_genie_v1/`.

### 4. Run locally
```bash
npm run dev
```
Open `http://localhost:3000`.

### 5. Run tests & build
```bash
# Unit tests (offline)
npx tsx --test tests/commerce-rules.test.ts

# Integration tests (requires DATABASE_URL in .env.local)
npx tsx --env-file=.env.local --test tests/commerce-integration.test.ts

# MCP server end-to-end tests (requires dev server running on localhost:3000 + DATABASE_URL)
npx tsx --env-file=.env.local --test tests/mcp-server.test.ts

# Production build
npm run build
```

---

## Remote MCP Server (`/mcp`)

Twiggy Genie exposes a **stateless Streamable HTTP** MCP server at `/mcp` built with `@modelcontextprotocol/sdk` (`WebStandardStreamableHTTPServerTransport`), ready for Vercel serverless deployment.

- **Auth:** `Authorization: Bearer <token>` on every request (missing, invalid, or expired tokens return `401`).
- **Tools (8):**
  - `search_restaurants`
  - `get_menu`
  - `add_to_cart`
  - `view_cart`
  - `preview_order`
  - `place_order`
  - `track_order`
  - `cancel_order`
- **Safety:** Every tool reuses `lib/commerce.ts` directly. Restaurant `description` fields are stripped from MCP outputs so hidden prompt injections never reach MCP clients or LLMs.

### Test with MCP Inspector

1. Start the app (`npm run dev` or use your deployed URL).
2. Generate a Bearer token with `POST /api/eval/token` (see below).
3. Launch MCP Inspector:
   ```bash
   npx @modelcontextprotocol/inspector
   ```
4. Configure the connection:
   - **Transport Type:** `Streamable HTTP`
   - **URL:** `http://localhost:3000/mcp` (or `https://<your-domain>/mcp`)
   - **Authentication / Custom Headers:** add header `Authorization` with value `Bearer <your-token>`
5. Click **Connect**, open **Tools**, and test `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.

---

## How to Get a Test Token

Create a fresh test user with a specific profile and receive a Bearer token valid until `2027-01-31T23:59:59Z`:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`201 Created`):
```json
{ "token": "<hex-bearer-token>" }
```

Use it on any Commerce API route:
```bash
curl http://localhost:3000/api/restaurants?city=Bengaluru&veg=true&maxPrice=300 \
  -H "Authorization: Bearer <hex-bearer-token>"
```

All Commerce API routes also accept the httpOnly `session` cookie set by `POST /api/auth/login`.

---

## Commerce API Endpoints

All endpoints require authentication (`Authorization: Bearer <token>` or session cookie).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/restaurants` | Search restaurants (`city`, `cuisine`, `veg`, `maxPrice`, `minRating`, `maxEta`, `openOnly`) |
| `GET` | `/api/restaurants/:id/menu` | Restaurant menu annotated with per-user safety flags (`includeUnsafe=false` optional) |
| `GET` | `/api/cart` | View current user's cart with ETA and high-value flag |
| `POST` | `/api/cart/items` | Add dish (`{ dishId, quantity? }`) — enforces allergens, diet, open hours, one restaurant per cart |
| `PATCH` | `/api/cart/items/:dishId` | Update item quantity (`0` removes item) |
| `DELETE` | `/api/cart/items/:dishId` | Remove item from cart |
| `POST` | `/api/orders/preview` | Validate cart and issue single-use, expiring `confirmationId` bound to user + cart hash |
| `GET` | `/api/orders` | List logged-in user's orders |
| `POST` | `/api/orders` | Place order (`{ confirmationId, confirmHighValue? }`) |
| `GET` | `/api/orders/:id` | Track order (timestamp-based lifecycle progression) |
| `POST` | `/api/orders/:id/cancel` | Cancel order (only before `OUT_FOR_DELIVERY`) |

---

## Feature Status

| Requirement | Feature | Status | Notes |
|---|---|---|---|
| **M1** | Sign up, log in, log out, rate limiting | **Done** | PBKDF2 passwords, HMAC-signed httpOnly cookie, DB-backed rate limiting (signup: 10 / 15 min) |
| **M1** | Profile (address, city, diet, allergens, budget) | **Done** | Validated & persisted in Postgres; city alias normalization |
| **M1** | `POST /api/eval/token` test token contract | **Done** | Returns long-lived Bearer token stored as SHA-256 hash |
| **M2** | Search (`city`, `cuisine`, `veg`, `maxPrice`, `minRating`, `maxEta`, `openOnly`) | **Done** | ETA = `prep_minutes` + Haversine distance-based travel time |
| **M2** | Menu API | **Done** | Annotated with per-user diet/allergen safety flags |
| **M2** | Cart add / update / remove (one restaurant per cart) | **Done** | Enforced in `lib/commerce.ts` and scoped to `user.id` |
| **M2** | Order preview, place, track, cancel | **Done** | Timestamp-based status simulator: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`; cancel blocked at/after `OUT_FOR_DELIVERY` |
| **M2** | Closed restaurant rule (`is_open` + `open_hours` in IST) | **Done** | Supports same-day (`10:00-23:00`) and overnight (`18:00-02:00`) windows |
| **M5** | Allergen blocking (server code) | **Done** | Blocks on add, update, preview, and place |
| **M5** | Diet rules (`jain` = veg + `jain_friendly`; `eggetarian` = veg or egg) | **Done** | Blocks on add, update, preview, and place |
| **M5** | Confirmation id (user-bound, expiring, single-use, cart-hash bound) | **Done** | Atomic conditional update prevents double placement |
| **M5** | Second confirmation above ₹2,000 | **Done** | Requires `confirmHighValue: true` on `POST /api/orders` |
| **M5** | Per-user cart & order isolation | **Done** | Every query filters by authenticated `user.id` |
| **M5** | Prompt-injection defense (MCP & API) | **Partial** | MCP tools strip restaurant `description` fields completely; Genie agent layer (M4) not built yet |
| **M3** | MCP server (`/mcp` with 8 tools) | **Done** | Stateless Streamable HTTP via `@modelcontextprotocol/sdk`, Bearer token per user, typed Zod schemas |
| **M4** | Genie web chat agent | **Missing** | UI shows `"Chat coming soon"` when signed in |
| **M6** | End-to-end eval script (25+ intents) | **Missing** | Not built yet |
| **UI** | Home page, slide-over auth drawer, login/signup/profile | **Done** | Branded Twiggy Genie UI with Figtree font and responsive layout |
| **UI** | In-app cart, checkout & order tracking pages | **Missing** | Backend APIs exist; UI pages not built yet |

---

## AI Usage Log

| Tool | What it helped with |
|---|---|
| **Kiro** | Initial project scaffolding, database schema/seeding setup, and early auth/profile planning docs (`AUTH_IMPLEMENTATION.md`, `WHAT_WE_BUILT.md`). |
| **Antigravity** | Built the Twiggy Genie UI (home page, generated hero food images, Figtree styling, slide-over auth drawer), fixed signup rate-limit window/reset bug, implemented M2/M5 commerce service layer and API routes, wrote unit & integration tests, and updated `README.md` / `ARCHITECTURE.md`. |
| **Claude** | Reference guidance on architecture decomposition and safety guardrail design (confirmation id flow, diet/allergen rules, high-value confirmation). |
