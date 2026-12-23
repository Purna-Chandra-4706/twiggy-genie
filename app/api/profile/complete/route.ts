/**
 * GET /api/profile/complete
 *
 * Returns { complete: boolean, missing: string[] } for the authenticated user.
 * Eval-token users (no email, no password_hash) are always marked complete.
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { db, users } from "@/db";
import { eq } from "drizzle-orm";

const KNOWN_CITIES = new Set([
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
]);

export async function GET(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  // Fetch full user row to check email + passwordHash (eval-token users have neither)
  const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
  if (rows.length === 0) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const dbUser = rows[0];

  // Eval-token users: no email, no password_hash → always complete
  if (!dbUser.email && !dbUser.passwordHash) {
    return NextResponse.json({ complete: true, missing: [] });
  }

  const missing: string[] = [];

  if (!dbUser.city || !KNOWN_CITIES.has(dbUser.city)) {
    missing.push("city");
  }
  if (!dbUser.diet) {
    missing.push("diet");
  }
  if (!dbUser.address || dbUser.address.trim().length < 10) {
    missing.push("address");
  }
  if (!dbUser.budget || parseFloat(String(dbUser.budget)) <= 0) {
    missing.push("budget");
  }

  return NextResponse.json({ complete: missing.length === 0, missing });
}
