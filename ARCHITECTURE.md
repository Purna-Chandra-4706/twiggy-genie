# Twiggy Genie — Architecture & Design

**Last Updated:** 2026-12-25 | **Status:** M1–M6 implemented. Includes `/setup`, `/profile` (MCP token CRUD via `/api/tokens`), `/chat` (streaming, live cart, saved addresses), `/orders`, direct server-side `"yes"` confirmation (`lib/pending-confirmation.ts`), request price limit enforcement (`lib/price-limit.ts`), narrow allergen detection (`lib/allergen-detection.ts`), and saved addresses (`user_addresses`, `/api/addresses`, `lib/geocode.ts`).

---

## High-Level Diagram

```text
┌────────────────────────────────────────────────────────────────┐
│                       Clients (Today)                          │
│   Browser UI (cookies)           API / Eval clients (Bearer)   │
└──────────────┬────────────────────────────────┬────────────────┘
               │                                │
               └────────────────┬───────────────┘
                                ▼
┌────────────────────────────────────────────────────────────────┐
│                     Next.js App Router                         │
│  Auth & Profile:  /api/auth/*, /api/profile, /api/eval/token   │
│                   /api/profile/complete, /api/tokens           │
│  Commerce API:    /api/restaurants, /api/restaurants/[id]/menu │
│                   /api/cart, /api/cart/items, /api/cart/items/ │
│                   /api/orders, /api/orders/preview,            │
│                   /api/orders/[id], /api/orders/[id]/cancel    │
│  MCP Endpoint:    /mcp (Streamable HTTP, stateless, Bearer)    │
│  Chat (web):      POST /api/chat  →  runGenieAgent             │
└───────────────────────────────┬────────────────────────────────┘
                                ▼
┌────────────────────────────────────────────────────────────────┐
│                Shared Auth & Rate-Limit Layer                  │
│  lib/get-auth-user.ts        (Bearer token OR session cookie)  │
│  lib/get-user-from-token.ts  (SHA-256 token lookup + expiry)   │
│  lib/auth.ts                 (PBKDF2 + HMAC-SHA256 cookies)    │
│  lib/rate-limit.ts           (DB-backed window limiting)       │
└───────────────────────────────┬────────────────────────────────┘
                                ▼
┌────────────────────────────────────────────────────────────────┐
│              Commerce Service & Guardrails Layer               │
│  lib/commerce.ts        (DB-backed service functions)          │
│  lib/commerce-rules.ts  (pure ETA, IST hours, diet, allergen,  │
│                          cart hash, lifecycle simulator rules) │
└───────────────────────────────┬────────────────────────────────┘
                                ▼
┌────────────────────────────────────────────────────────────────┐
│                   Drizzle ORM + Neon Postgres                  │
│  users, api_tokens, rate_limits                                │
│  restaurants (R001–R120), dishes (D0001–D3000)                 │
│  carts, cart_items, confirmations, orders, order_items         │
└────────────────────────────────────────────────────────────────┘
```

### Genie Agent Flow

```text
Browser /chat  →  POST /api/chat  →  runGenieAgent(user, messages)
                                           │  in-memory MCP
                                           ↓
                                    createTwiggyMcpServer(user)
                                           │  same guardrails as /mcp
                                           ↓
                                    lib/commerce.ts  →  Neon DB
```

---

## Data Model

Defined in `db/schema.ts` (unchanged for M2):

| Table | Purpose | Key Columns |
|---|---|---|
| `users` | Account auth + food safety profile | `id`, `email` (unique, nullable), `password_hash`, `address`, `city`, `lat`, `lng`, `diet` enum (`veg`, `jain`, `eggetarian`, `nonveg`), `allergens` (`text[]`), `budget` |
| `api_tokens` | Bearer tokens for eval/API clients | `id`, `user_id` FK, `token_hash` (SHA-256, unique), `expires_at` |
| `rate_limits` | Serverless DB-backed rate limiter | `id`, `key` (`signup:*`, `login:*`, `eval:*`), `count`, `reset_at` |
| `restaurants` | Seeded restaurant catalogue (120 rows) | `id` (`R001`–`R120`), `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` |
| `dishes` | Seeded dishes (3,000 rows, 25/restaurant) | `id` (`D0001`–`D3000`), `restaurant_id` FK, `veg_type` (`veg`, `egg`, `nonveg`), `jain_friendly`, `spice_level`, `allergens`, `price`, `prep_minutes`, `rating` |
| `carts` | One active cart per user | `id`, `user_id` FK (unique), `created_at`, `updated_at` |
| `cart_items` | Dishes in a user's cart | `id`, `cart_id` FK, `dish_id` FK, `quantity` (unique `(cart_id, dish_id)`) |
| `confirmations` | Preview tokens for placing orders | `id`, `user_id` FK, `cart_hash` (SHA-256), `total`, `high_value`, `expires_at`, `used_at` |
| `orders` | Placed orders + snapshotted delivery info | `id`, `user_id` FK, `restaurant_id` FK, `total`, `status` enum, `placed_at`, `delivery_address`, `delivery_lat`, `delivery_lng`, `eta_minutes`, `updated_at` |
| `order_items` | Historical snapshot of ordered dishes | `id`, `order_id` FK, `dish_id`, `dish_name`, `unit_price`, `quantity` |

---

## Order Flow & Lifecycle

```text
1. Search / Menu   -> GET /api/restaurants, GET /api/restaurants/:id/menu
2. Add / Edit Cart -> POST /api/cart/items, PATCH/DELETE /api/cart/items/:dishId
                      (enforces allergen, diet, open hours IST, 1 restaurant/cart)
3. Preview Order   -> POST /api/orders/preview
                      (re-validates cart & profile, hashes cart, issues confirmationId
                       with 10-min expiry and highValue flag if total > ₹2,000)
4. Place Order     -> POST /api/orders { confirmationId, confirmHighValue? }
                      (verifies user ownership, not expired, not used, cartHash match,
                       restaurant open, allergen/diet safe, confirmHighValue if > ₹2,000,
                       atomically sets used_at WHERE used_at IS NULL, snapshots order,
                       clears cart)
5. Track Order     -> GET /api/orders/:id
                      (derives status from elapsed time since placed_at and persists it)
6. Cancel Order    -> POST /api/orders/:id/cancel
                      (only allowed while PLACED, ACCEPTED, or PREPARING)
```

### Timestamp-based Status Simulator (`lib/commerce-rules.ts`)

| Status | Elapsed Seconds Since `placed_at` | Cancellable? |
|---|---|---|
| `PLACED` | `0s` | Yes |
| `ACCEPTED` | `15s` | Yes |
| `PREPARING` | `45s` | Yes |
| `OUT_FOR_DELIVERY` | `120s` | No |
| `DELIVERED` | `240s` | No |
| `CANCELLED` | Terminal (never overwritten by simulator) | No |

---

## Guardrails Enforced in Server Code

All rules live in `lib/commerce-rules.ts` and `lib/commerce.ts` (never relied on in prompts alone):

1. **Allergens**: Case-insensitive intersection between `user.allergens` and `dish.allergens`. Blocked on `addToCart`, `updateCartItem`, `previewOrder`, and `placeOrder`.
2. **Diet**:
   - `veg` → `veg` only
   - `jain` → `veg` **and** `jain_friendly === true`
   - `eggetarian` → `veg` or `egg`
   - `nonveg` → all allowed
   - Unknown diet fails closed.
3. **Closed Restaurants**: Blocked unless **both** `is_open === true` **and** current time in IST (`UTC+05:30`) is inside `open_hours`. Handles same-day (`10:00-23:00`) and overnight (`18:00-02:00`) ranges.
4. **One Restaurant per Cart**: Adding a dish from a different restaurant returns `409 DIFFERENT_RESTAURANT`.
5. **Confirmation ID**:
   - Bound to `user.id` (another user receives `404 CONFIRMATION_NOT_FOUND`).
   - Bound to SHA-256 `cart_hash` over `restaurantId` + sorted `{ dishId, quantity, unitPrice }` (`409 CART_CHANGED` if modified).
   - Expires after 10 minutes (`409 CONFIRMATION_EXPIRED`).
   - Single-use via atomic conditional `UPDATE ... WHERE used_at IS NULL` (`409 CONFIRMATION_ALREADY_USED`).
6. **High-Value Second Confirmation**: Orders with `total > ₹2,000` require `confirmHighValue: true`. Without it, `placeOrder` returns `409 HIGH_VALUE_CONFIRMATION_REQUIRED` **without** consuming the confirmation id.
7. **Per-User Isolation**: Every cart, confirmation, and order query includes `user.id` in its `WHERE` clause.
8. **Restaurant Description Handling**: In `/mcp` (`lib/mcp-server.ts`), restaurant `description` fields are omitted entirely from tool outputs and output schemas so prompt injections hidden in restaurant text never reach LLMs or MCP clients.
9. **Direct Server-Side Chat Confirmation (`lib/pending-confirmation.ts`)**: After `preview_order` succeeds, Genie stops the tool loop immediately (one preview per turn). On the next user message, if it is an unambiguous `"yes"` with a valid, unexpired, unchanged-cart confirmation in Postgres, the server calls `placeOrder(...)` directly without asking Gemini or previewing again. Above `₹2,000`, the first `"yes"` returns a warning and a second `"yes"` in another message places the order. `"no"` / conditional edits never confirm.
10. **Request Price Limit (`lib/price-limit.ts`)**: Explicit price limits in chat (`"under ₹300"`, `"under Rs 300"`) are parsed server-side (ignoring delivery times like `"under 30 minutes"`) and enforced against the projected DB cart total before `add_to_cart`, `update_cart_quantity`, and `preview_order`.
11. **Saved Delivery Addresses (`user_addresses`, `lib/addresses.ts`, `lib/address-validation.ts`, `lib/geocode.ts`)**: Per-user `Home`/`Work`/`Other` addresses with browser geolocation or server-side Nominatim geocoding. Server validates Indian pincode prefixes (`Bengaluru 560/562`, `Mumbai 400`, `Delhi 110`, `Hyderabad 500/501/502`, `Chennai 600`, `Pune 411/412`), known cross-city locality mismatches (e.g. Gachibowli vs Bengaluru), and a 40 km radius from city centre; unverified addresses return `422` asking the user to fix or explicitly accept `"approximate"`. Changing default address invalidates unused confirmations; changing city clears the cart with a warning. City-only eval-token users continue using city centre.

---

## Trade-offs

- **Timestamp-driven status simulator vs. background worker**: Deriving status from `now - placed_at` requires zero cron jobs or queues on serverless Postgres, stays deterministic across restarts, and makes testing exact transitions trivial. Trade-off: status updates are persisted on read (`GET /api/orders/:id`) rather than pushed via SSE/WebSockets.
- **DB-backed rate limiting**: Works across stateless serverless instances (Vercel + Neon). Trade-off: adds a DB query per auth attempt; mitigated by cleaning up expired rows per key on check.
- **ETA fallback**: Haversine distance with `max(5, ceil(distanceKm * 3))` min travel time gives fast, realistic estimates without external map API keys. If a user has no coordinates, it falls back to `15` min travel time (`distanceKm: null`).
- **Dual auth helper (`lib/get-auth-user.ts`)**: Lets both browser sessions (cookies) and API/eval/future MCP clients (Bearer tokens) share the exact same Commerce API routes and service functions.

---

## Known Limitations

- **Non-transactional order write on Neon HTTP**: `neon-http` executes sequential queries rather than interactive transactions. Confirmation consumption is protected atomically via `WHERE used_at IS NULL`, which prevents double placement, but a rare failure between `orders` insert and `cart_items` delete would require manual cleanup.
- **No email verification, MFA, or password-strength meter beyond 8+ characters.**
- **Local dev IP sharing**: Without reverse-proxy headers (`x-forwarded-for`), local requests share the loopback IP key (`::1` / `127.0.0.1`). Signup rate limiting is set to `10` attempts per `15` minutes with expired-row cleanup on check.
- **Chat allergen detection is session-scoped only**: Allergens mentioned in chat are enforced for that session but not saved to DB automatically. A banner prompts the user to save them to their profile.
- **Evals require `GEMINI_API_KEY`**: The eval script (`scripts/run-evals.ts`) calls the live Gemini API and therefore incurs real usage. Run with `--limit` to control cost.
