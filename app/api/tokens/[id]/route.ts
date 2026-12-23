/**
 * DELETE /api/tokens/[id]
 *
 * Deletes the api_token with the given id, only if it belongs to the authenticated user.
 */

import { NextRequest, NextResponse } from "next/server";
import { db, apiTokens } from "@/db";
import { and, eq } from "drizzle-orm";
import { deserializeSession } from "@/lib/auth";

function getSessionUser(req: NextRequest): string | null {
  const sessionCookie = req.cookies.get("session")?.value;
  if (!sessionCookie) return null;
  const session = deserializeSession(sessionCookie);
  return session?.userId ?? null;
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userId = getSessionUser(req);
  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "Token id is required" }, { status: 400 });
  }

  const deleted = await db
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
    .returning({ id: apiTokens.id });

  if (deleted.length === 0) {
    return NextResponse.json(
      { error: "Token not found or does not belong to you" },
      { status: 404 }
    );
  }

  return NextResponse.json({ success: true, id: deleted[0].id });
}
