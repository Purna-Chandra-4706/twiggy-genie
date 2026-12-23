/**
 * POST /api/chat
 *
 * Streaming chat endpoint for the Genie web agent (M4 / G1).
 * Streams newline-delimited JSON (NDJSON) events:
 *   - tool_call   { name, args }
 *   - tool_result { entry: { name, args, ok, summary, error? } }
 *   - cart        { cart }
 *   - text        { text }
 *   - done        { reply, toolCalls, latencyMs, model, inputTokens, outputTokens, detectedAllergens }
 *   - error       { error }
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { runGenieAgent, type ChatMessage } from "@/lib/genie-agent";
import { normalizeCity } from "@/lib/profile";

// ---------------------------------------------------------------------------
// Allergen detection: scan conversation text for mentions
// ---------------------------------------------------------------------------

const ALLERGEN_VARIANTS: Record<string, string> = {
  peanuts: "peanut",
  peanut: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  butter: "dairy",
  dairy: "dairy",
  wheat: "gluten",
  bread: "gluten",
  flour: "gluten",
  maida: "gluten",
  atta: "gluten",
  gluten: "gluten",
  nuts: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  hazelnut: "tree_nut",
  hazelnuts: "tree_nut",
  tree_nut: "tree_nut",
  egg: "egg",
  eggs: "egg",
  soy: "soy",
  tofu: "soy",
  soya: "soy",
  prawn: "shellfish",
  prawns: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  shrimp: "shellfish",
  seafood: "shellfish",
  shellfish: "shellfish",
};

// Allergen trigger phrases — only detect when user expresses concern, not just mentions
const ALLERGEN_CONCERN_RE =
  /(?:allergic|allergy|allergen|intolerant|intolerance|can(?:'t| not)\s+(?:eat|have|take)|avoid|no\s+)[\s\w,]+/gi;

function detectAllergensInText(text: string): Set<string> {
  const found = new Set<string>();
  const lower = text.toLowerCase();

  // Check for concern phrases
  const matches = lower.match(ALLERGEN_CONCERN_RE) ?? [];
  for (const match of matches) {
    for (const [variant, canonical] of Object.entries(ALLERGEN_VARIANTS)) {
      // Use word-boundary check to avoid partial matches
      const wordRe = new RegExp(`\\b${variant}\\b`);
      if (wordRe.test(match)) {
        found.add(canonical);
      }
    }
  }

  // Also scan for direct explicit phrases: "I'm allergic to X"
  const explicitRe =
    /(?:i(?:'m|\s+am)\s+allergic\s+to|i\s+have\s+(?:a[n]?\s+)?allergy\s+to|i\s+can(?:'t| not)\s+(?:eat|have)\s+)\s*([\w\s,]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = explicitRe.exec(lower)) !== null) {
    const phrase = m[1];
    for (const [variant, canonical] of Object.entries(ALLERGEN_VARIANTS)) {
      const wordRe = new RegExp(`\\b${variant}\\b`);
      if (wordRe.test(phrase)) {
        found.add(canonical);
      }
    }
  }

  return found;
}

function detectAllergensInHistory(messages: ChatMessage[]): string[] {
  const found = new Set<string>();
  for (const msg of messages) {
    if (msg.role === "user") {
      const detected = detectAllergensInText(msg.content);
      detected.forEach((a) => found.add(a));
    }
  }
  return [...found];
}

export async function POST(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json(
      { error: error || "Not authenticated" },
      { status: 401 }
    );
  }

  if (!process.env.GEMINI_API_KEY) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server" },
      { status: 500 }
    );
  }

  let body: { messages?: unknown; city?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const selectedCity =
    typeof body.city === "string" && body.city.trim().length > 0
      ? normalizeCity(body.city).canonical
      : null;

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json(
      { error: "messages must be a non-empty array" },
      { status: 400 }
    );
  }

  const messages: ChatMessage[] = [];
  for (const m of body.messages.slice(-24)) {
    if (
      m &&
      typeof m === "object" &&
      ("role" in m) &&
      ("content" in m) &&
      (m.role === "user" || m.role === "assistant") &&
      typeof m.content === "string" &&
      m.content.trim().length > 0
    ) {
      messages.push({ role: m.role, content: m.content.trim() });
    }
  }

  if (messages.length === 0) {
    return NextResponse.json(
      { error: "No valid messages provided" },
      { status: 400 }
    );
  }

  // Detect allergens mentioned in conversation and merge session-scoped into user object.
  // This does NOT save to DB — the merge is in-memory for this request only.
  const detectedInChat = detectAllergensInHistory(messages);
  const savedAllergens = new Set(user.allergens.map((a) => a.toLowerCase()));
  const newlyDetected = detectedInChat.filter((a) => !savedAllergens.has(a));
  const mergedAllergens = [...new Set([...user.allergens, ...detectedInChat])];
  const effectiveUser =
    mergedAllergens.length !== user.allergens.length
      ? { ...user, allergens: mergedAllergens }
      : user;

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        } catch {
          // Stream may already be closed by client
        }
      };

      try {
        await runGenieAgent(effectiveUser, messages, {
          selectedCity,
          onEvent: (event) => {
            // Attach detectedAllergens to the done event so the UI can show a save banner
            if (event.type === "done" && newlyDetected.length > 0) {
              send({ ...event, detectedAllergens: newlyDetected });
            } else {
              send(event);
            }
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to run Genie agent";
        send({ type: "error", error: message });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
