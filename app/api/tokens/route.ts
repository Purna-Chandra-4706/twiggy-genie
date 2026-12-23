/**
 * GET /api/tokens
 *
 * Returns the list of non-expired API tokens for the authenticated user (session cookie).
 * Never returns the token hash.
 */

import { NextRequest, NextResponse } from "next/server";
import { db, apiTokens } from "@/db";
import { and, eq, gt } from "drizzle-orm";
import { deserializeSession } from "@/lib/auth";

function getSessionUser(req: NextRequest): string | null {
  const sessionCookie = req.cookies.get("session")?.value;
  if (!sessionCookie) return null;
  const session = deserializeSession(sessionCookie);
  return session?.userId ?? null;
}

export async function GET(req: NextRequest) {
  const userId = getSessionUser(req);
  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const now = new Date();
  const tokens = await db
    .select({
      id: apiTokens.id,
      expiresAt: apiTokens.expiresAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), gt(apiTokens.expiresAt, now)));

  return NextResponse.json(
    tokens.map((t) => ({
      id: t.id,
      expiresAt: t.expiresAt.toISOString(),
      createdAt: t.createdAt.toISOString(),
    }))
  );
}
