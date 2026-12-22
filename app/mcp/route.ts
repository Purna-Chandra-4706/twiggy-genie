/**
 * /mcp — Remote Stateless Streamable HTTP MCP Server
 *
 * Uses the official @modelcontextprotocol/sdk WebStandardStreamableHTTPServerTransport
 * in stateless mode so it runs reliably on Vercel serverless functions.
 *
 * Authentication:
 *   Requires Authorization: Bearer <token> validated via getUserFromBearerToken().
 *   Missing, invalid, or expired tokens are rejected with 401 Unauthorized.
 */

import { NextRequest, NextResponse } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getUserFromBearerToken } from "@/lib/get-user-from-token";
import { createTwiggyMcpServer } from "@/lib/mcp-server";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

async function handleMcpRequest(req: NextRequest): Promise<Response> {
  const { user, error } = await getUserFromBearerToken(
    req.headers.get("authorization")
  );

  if (!user) {
    return NextResponse.json(
      { error: error || "Unauthorized" },
      { status: 401, headers: CORS_HEADERS }
    );
  }

  const server = createTwiggyMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // Stateless mode for Vercel / serverless
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(req);
    return withCors(response);
  } finally {
    // Clean up per-request server & transport instances after the response is built
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

export async function POST(req: NextRequest) {
  return handleMcpRequest(req);
}

export async function GET() {
  // Stateless server does not keep SSE streams open between requests
  return NextResponse.json(
    {
      name: "twiggy-genie-mcp",
      transport: "streamable-http",
      stateless: true,
      message: "Use HTTP POST with Authorization: Bearer <token> to call MCP methods.",
    },
    { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } }
  );
}

export async function DELETE() {
  return NextResponse.json(
    { error: "Stateless MCP server does not maintain sessions to delete." },
    { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } }
  );
}
