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
import { detectAllergensInHistory } from "@/lib/allergen-detection";
import { getUserAddressById } from "@/lib/addresses";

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

  let body: { messages?: unknown; city?: unknown; selectedAddressId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  let effectiveLocation = {
    address: user.address,
    city: user.city,
    lat: user.lat,
    lng: user.lng,
  };
  let selectedCity =
    typeof body.city === "string" && body.city.trim().length > 0
      ? normalizeCity(body.city).canonical
      : null;

  if (typeof body.selectedAddressId === "string" && body.selectedAddressId.trim()) {
    const ownedAddress = await getUserAddressById(
      user.id,
      body.selectedAddressId.trim()
    );
    if (ownedAddress) {
      effectiveLocation = {
        address: ownedAddress.addressLine,
        city: ownedAddress.city,
        lat: ownedAddress.lat !== null ? String(ownedAddress.lat) : null,
        lng: ownedAddress.lng !== null ? String(ownedAddress.lng) : null,
      };
      selectedCity = ownedAddress.city;
    }
  }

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
  const effectiveUser = {
    ...user,
    ...effectiveLocation,
    allergens:
      mergedAllergens.length !== user.allergens.length
        ? mergedAllergens
        : user.allergens,
  };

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
