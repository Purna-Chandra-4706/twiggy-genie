/**
 * lib/get-user-from-token.ts
 * 
 * Shared helper to validate a Bearer token and return the authenticated user.
 * Used by /mcp and other protected endpoints.
 */

import { db, apiTokens, users } from "@/db";
import { eq } from "drizzle-orm";
import { hashTokenForStorage } from "./auth";

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  address: string | null;
  city: string | null;
  lat: string | null;
  lng: string | null;
  diet: string;
  allergens: string[];
  budget: string;
}

export async function getUserFromBearerToken(
  bearerToken: string | undefined | null
): Promise<{ user: AuthenticatedUser | null; error?: string }> {
  if (!bearerToken) {
    return { user: null, error: "Missing Authorization header" };
  }

  // Extract token from "Bearer <token>"
  const parts = bearerToken.split(" ");
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") {
    return { user: null, error: "Invalid Authorization header format" };
  }

  const token = parts[1];
  const tokenHash = hashTokenForStorage(token);

  try {
    // Find the api_token record
    const result = await db
      .select({
        userId: apiTokens.userId,
        expiresAt: apiTokens.expiresAt,
      })
      .from(apiTokens)
      .where(eq(apiTokens.tokenHash, tokenHash))
      .limit(1);

    if (!result || result.length === 0) {
      return { user: null, error: "Invalid token" };
    }

    const { userId, expiresAt } = result[0];

    // Check expiration
    if (new Date(expiresAt) < new Date()) {
      return { user: null, error: "Token expired" };
    }

    // Fetch the user
    const userResults = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!userResults || userResults.length === 0) {
      return { user: null, error: "User not found" };
    }

    const user = userResults[0];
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
      error: `Token validation error: ${err instanceof Error ? err.message : "Unknown error"}`,
    };
  }
}
