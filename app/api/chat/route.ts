/**
 * POST /api/chat
 *
 * Streaming chat endpoint for the Genie web agent (M4 / G1).
 * Streams newline-delimited JSON (NDJSON) events:
 *   - tool_call   { name, args }
 *   - tool_result { entry: { name, args, ok, summary, error? } }
 *   - cart        { cart }
 *   - text        { text }
 *   - done        { reply, toolCalls, latencyMs, model, inputTokens, outputTokens }
 *   - error       { error }
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { runGenieAgent, type ChatMessage } from "@/lib/genie-agent";
import { normalizeCity } from "@/lib/profile";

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
        await runGenieAgent(user, messages, {
          selectedCity,
          onEvent: (event) => send(event),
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
