/**
 * lib/get-auth-user.ts
 *
 * Unified auth helper for Commerce API routes.
 * Accepts either:
 *   1. Authorization: Bearer <token>  (eval / MCP / API clients)
 *   2. httpOnly "session" cookie      (browser UI clients)
 */

import { NextRequest } from "next/server";
import { db, users } from "@/db";
import { eq } from "drizzle-orm";
import { deserializeSession } from "./auth";
import {
  AuthenticatedUser,
  getUserFromBearerToken,
} from "./get-user-from-token";

export type { AuthenticatedUser };

export async function getAuthenticatedUser(
  req: NextRequest
): Promise<{ user: AuthenticatedUser | null; error?: string }> {
  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    return getUserFromBearerToken(authHeader);
  }

  const sessionCookie = req.cookies.get("session")?.value;
  if (!sessionCookie) {
    return { user: null, error: "Not authenticated" };
  }

  const session = deserializeSession(sessionCookie);
  if (!session?.userId) {
    return { user: null, error: "Invalid or expired session" };
  }

  try {
    const result = await db
      .select()
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);

    if (!result || result.length === 0) {
      return { user: null, error: "User not found" };
    }

    const user = result[0];
    return {
      user: {
        id: user.id,
        email: user.email,
        address: user.address,
        city: user.city,
        lat: user.lat ? String(user.lat) : null,
        lng: user.lng ? String(user.lng) : null,
        diet: user.diet,
        allergens: user.allergens,
        budget: String(user.budget),
      },
    };
  } catch (err) {
    return {
      user: null,
      error: `Authentication error: ${err instanceof Error ? err.message : "Unknown error"}`,
    };
  }
}
