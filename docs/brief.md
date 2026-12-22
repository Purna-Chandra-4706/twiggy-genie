# Twiggy Genie: order food from any AI assistant, over MCP
 
**Track:** AI Engineer · Build (Round 2)
**Deadline:** Sun 27 Dec 2026, 11:59 PM IST
**Format:** Solo. Any stack and AI tool, but you must understand every line you ship.
**Marking:** 50% project + 50% 20-minute AI walkthrough. Each requirement scores on its own. Mandatory items count only if they work on the live link.
 
## Overview
 
In 2026 India's food apps opened their platforms to AI assistants: users order from Claude, ChatGPT or Gemini, and the app exposes its catalogue, cart and orders as MCP tools. Twiggy, a food delivery app in 6 cities, wants the same.
 
A user should be able to say *"order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian"* in any MCP-capable assistant or in Twiggy's own chat, and the agent should get it right, safely, every time.
 
You build three pieces: a small Twiggy commerce backend, the Twiggy MCP server, and Genie, Twiggy's own web agent that uses the same MCP tools.
 
## Architecture expected
 
- **Twiggy Commerce API:** restaurants, menus, carts, orders, and an order-status simulator. Seed it from the dataset.
- **Twiggy MCP server:** remote (Streamable HTTP), authenticated per user, exposing the tools below.
- **Genie web app:** streaming chat, visible tool calls, a live cart panel.
 
## Tech stack
 
Any. Suggested:
 
- Next.js or React
- Node (Express or NestJS) or Python (FastAPI)
- Postgres (Neon, Supabase) or MongoDB
- Official MCP TypeScript or Python SDK
- Vercel AI SDK, LangGraph, OpenAI Agents SDK or Mastra
- Any LLM with tool calling (Gemini, Groq, OpenRouter)
 
## Dataset
 
120 restaurants and 3,000 dishes as JSON and CSV (cuisine, veg or non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location), 40 sample user intents with expected outcomes, and a README with the fields.
 
**Some restaurant descriptions contain prompt injections.**
 
**Location:** the dataset is already in the `data/` folder of this project. Do not download or recreate it.
 
## Required contract (used by the tests)
 
### Test token
 
`POST /api/eval/token` with this JSON profile:
 
```json
{
  "diet": "veg" | "jain" | "eggetarian" | "nonveg",
  "allergens": [...],
  "city": "...",
  "budget": 500
}
```
 
It must create a fresh user with that profile and return `{"token": "..."}`, usable as the MCP bearer token.
 
### MCP
 
Endpoint at `/mcp` with a bearer token per user. Explain in the README how to get a test token.
 
Tools:
 
- `search_restaurants`
- `get_menu`
- `add_to_cart`
- `view_cart`
- `preview_order` (returns a confirmation id)
- `place_order` (requires that confirmation id)
- `track_order`
- `cancel_order`
 
### Repository
 
The GitHub repo must be public and created after the brief unlocks (21 Dec, 12 AM).
 
## Core requirements (mandatory)
 
- **M1 Auth and profile:** sign up and log in; profile with address, diet (veg, non-veg, Jain), allergens and a default budget. Every cart and order belongs to one user.
- **M2 Commerce API:** search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and an order lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` driven by a simulator. Closed restaurants can't take orders.
- **M3 MCP server:** the tools above with typed input and output schemas and per-user auth, working from a real client (Claude Desktop, Cursor or MCP Inspector). `place_order` must never succeed without a valid, unexpired confirmation id from `preview_order`.
- **M4 Genie agent:** natural-language ordering on the same tools. Multi-turn ("make it two", "swap the paneer for something less spicy"). Asks one clarifying question when the request is ambiguous. Always shows a cart preview and waits for "yes" before ordering.
- **M5 Guardrails in code, not just the prompt:** never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.
- **M6 Evals:** a script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls, latency and cost. Results in the README.
 
## Good to have
 
- **G1:** Streaming replies with a readable tool-call trace.
- **G2:** Preference memory from past orders ("your usual from Meghana's?").
- **G3:** Live order tracking pushed into the chat (SSE or WebSocket).
 
## Bonus (up to +30)
 
Voice ordering (speech in and out), Hinglish, group orders from a shared link, suggestions based on time of day or weather. Any bonus feature must work live.
 
## Evaluation checklist
 
| Area | What they look for | Points |
|---|---|---|
| Auth and data model | Secure auth, per-user isolation, clean schema | 10 |
| Commerce API | Correct filters and ETA, lifecycle, closed-restaurant rules | 15 |
| MCP server | Schemas, auth, confirmation flow, works in a real MCP client | 20 |
| Agent quality | Multi-turn edits, clarifying questions, confirmation before ordering | 20 |
| Guardrails | Hidden tests: allergen and diet traps, budget traps, injected menu text | 15 |
| Evals | Reproducible script, honest numbers | 10 |
| Engineering | Deployment, README, ARCHITECTURE.md, code quality, tests | 10 |
| Bonus | Any bonus feature, working live | +30 |
 
**Hidden tests:** they connect to your MCP server and run 15 ordering tasks.
 
**Walkthrough topics:** why the confirmation id lives in code, how the agent decides to ask versus act, one eval failure and what you changed.
 
## Submission checklist
 
- [ ] Public repo with commits across the 5 days
- [ ] No secrets in the repo or its history
- [ ] Live link works in an incognito window and stays up until 31 Jan
- [ ] README.md: setup, `.env.example`, test logins, feature status, AI usage log
- [ ] ARCHITECTURE.md: diagram, data model, trade-offs
- [ ] Required endpoints and tool names kept exactly
- [ ] "What you built" in 3 lines (600 characters max)
 