/**
 * GET /api/tokens
 *
 * Returns the list of non-expired API tokens for the authenticated user (session cookie).
 * Never returns the token hash.
 */

import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db, apiTokens } from "@/db";
import { and, eq, gt } from "drizzle-orm";
import { deserializeSession, hashTokenForStorage } from "@/lib/auth";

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

/**
 * POST /api/tokens
 *
 * Creates a new API token belonging to the authenticated session user.
 * Returns the plaintext token once alongside its metadata.
 */
export async function POST(req: NextRequest) {
  const userId = getSessionUser(req);
  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const tokenId = `token_${randomBytes(12).toString("hex")}`;
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashTokenForStorage(token);
  const expiresAt = new Date("2027-01-31T23:59:59Z");

  const [created] = await db
    .insert(apiTokens)
    .values({
      id: tokenId,
      userId,
      tokenHash,
      expiresAt,
    })
    .returning({
      id: apiTokens.id,
      expiresAt: apiTokens.expiresAt,
      createdAt: apiTokens.createdAt,
    });

  return NextResponse.json(
    {
      id: created.id,
      token,
      expiresAt: created.expiresAt.toISOString(),
      createdAt: created.createdAt.toISOString(),
    },
    { status: 201 }
  );
}
