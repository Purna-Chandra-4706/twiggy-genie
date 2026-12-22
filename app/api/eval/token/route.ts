/**
 * POST /api/eval/token
 * 
 * Test token endpoint per M1 contract in brief.md.
 * Creates a fresh user and returns a long-lived API token.
 * 
 * Body: { diet, allergens, city, budget (optional) }
 * Returns: { token: "..." }
 */

import { NextRequest, NextResponse } from "next/server";
import { db, users, apiTokens } from "@/db";
import { randomBytes } from "crypto";
import { hashTokenForStorage } from "@/lib/auth";
import { getClientIP, checkRateLimit } from "@/lib/rate-limit";
import { normalizeCity, validateAllergens, validateDiet } from "@/lib/profile";

const EVAL_RATE_LIMIT = {
  maxRequests: 100, // Generous: 100 token creations per hour per IP
  windowSeconds: 3600,
  keyPrefix: "eval",
};

export async function POST(req: NextRequest) {
  try {
    // Rate limit by IP (generous for automated testing)
    const ip = getClientIP(req);
    const ipCheck = await checkRateLimit(ip, EVAL_RATE_LIMIT);
    if (!ipCheck.allowed) {
      return NextResponse.json(
        { error: "Too many test token requests. Please try again later." },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { diet, allergens, city, budget } = body;

    // Validate required fields
    const dietValidation = validateDiet(diet);
    if (!dietValidation.valid) {
      return NextResponse.json(
        { error: dietValidation.error },
        { status: 400 }
      );
    }

    if (!city || typeof city !== "string") {
      return NextResponse.json(
        { error: "city is required" },
        { status: 400 }
      );
    }

    // Validate allergens
    const allergenValidation = validateAllergens(allergens ?? []);
    if (!allergenValidation.valid) {
      return NextResponse.json(
        { error: allergenValidation.errors.join("; ") },
        { status: 400 }
      );
    }

    // Normalize city
    const cityNormalized = normalizeCity(city);

    // Parse budget (default 500)
    let parsedBudget = 500;
    if (budget !== undefined) {
      const b = parseFloat(budget);
      if (isNaN(b) || b < 0) {
        return NextResponse.json(
          { error: "budget must be a non-negative number" },
          { status: 400 }
        );
      }
      parsedBudget = b;
    }

    // Create user
    const userId = `user_${randomBytes(12).toString("hex")}`;
    const newUser = await db
      .insert(users)
      .values({
        id: userId,
        diet: dietValidation.diet!,
        allergens: allergenValidation.cleaned,
        city: cityNormalized.canonical,
        lat: cityNormalized.lat ? String(cityNormalized.lat) : null,
        lng: cityNormalized.lng ? String(cityNormalized.lng) : null,
        budget: String(parsedBudget),
      })
      .returning();

    // Create API token (expires 31 Jan 2027 at 23:59:59 UTC)
    const expirationDate = new Date("2027-01-31T23:59:59Z");
    const token = randomBytes(32).toString("hex");
    const tokenHash = hashTokenForStorage(token);

    await db.insert(apiTokens).values({
      id: `token_${randomBytes(12).toString("hex")}`,
      userId: newUser[0].id,
      tokenHash,
      expiresAt: expirationDate,
    });

    return NextResponse.json(
      { token },
      { status: 201 }
    );
  } catch (err) {
    console.error("Eval token error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
