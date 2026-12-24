/**
 * lib/price-limit.ts
 *
 * Parses explicit price limits from user chat requests (e.g. "under Rs 300",
 * "under ₹300", "below 400", "max INR 250", "within 350") while ignoring
 * time limits ("under 30 minutes") and ratings ("above 4.5").
 */

const CLEAR_LIMIT_RE =
  /\b(?:no\s+(?:price|budget)\s+limit|remove\s+(?:price|budget)\s+limit|ignore\s+(?:price|budget)\s+limit|any\s+price)\b/i;

const PRICE_LIMIT_RE =
  /\b(?:under|below|max(?:imum)?|at\s+most|within|less\s+than|up\s*to|upto|budget(?:\s+of|\s+is)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6}(?:\.\d{1,2})?)\b(?!\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|sec|secs|km|g|gm|gms|kg|ml|l|%|percent|star|stars))/i;

const TRAILING_CURRENCY_LIMIT_RE =
  /(?:₹|rs\.?|inr)\s*(\d{2,6}(?:\.\d{1,2})?)\s*(?:max(?:imum)?|limit|or\s+less)\b/i;

export function extractRequestPriceLimit(text: string): number | null {
  if (!text) return null;

  const m1 = text.match(PRICE_LIMIT_RE);
  if (m1?.[1]) {
    const n = Number(m1[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }

  const m2 = text.match(TRAILING_CURRENCY_LIMIT_RE);
  if (m2?.[1]) {
    const n = Number(m2[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }

  return null;
}

/**
 * Returns the most recent active price limit from the conversation's user
 * messages, or null if none is active (or if explicitly cleared).
 */
export function extractActivePriceLimitFromHistory(
  messages: Array<{ role: "user" | "assistant"; content: string }>
): number | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== "user") continue;
    if (CLEAR_LIMIT_RE.test(msg.content)) return null;
    const limit = extractRequestPriceLimit(msg.content);
    if (limit !== null) return limit;
  }
  return null;
}
