/**
 * GET /api/profile
 * PUT /api/profile
 * 
 * Read and edit the authenticated user's profile.
 * Uses session cookie for authentication.
 */

import { NextRequest, NextResponse } from "next/server";
import { db, users } from "@/db";
import { eq } from "drizzle-orm";
import { deserializeSession } from "@/lib/auth";
import { normalizeCity, validateAllergens, validateDiet } from "@/lib/profile";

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

  const result = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!result || result.length === 0) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const user = result[0];
  return NextResponse.json({
    id: user.id,
    email: user.email,
    address: user.address,
    city: user.city,
    lat: user.lat ? parseFloat(String(user.lat)) : null,
    lng: user.lng ? parseFloat(String(user.lng)) : null,
    diet: user.diet,
    allergens: user.allergens,
    budget: parseFloat(String(user.budget)),
  });
}

export async function PUT(req: NextRequest) {
  const userId = getSessionUser(req);
  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { address, city, diet, allergens, budget } = body;

    // Validate diet if provided
    if (diet !== undefined) {
      const dietValidation = validateDiet(diet);
      if (!dietValidation.valid) {
        return NextResponse.json(
          { error: dietValidation.error },
          { status: 400 }
        );
      }
    }

    // Validate allergens if provided
    if (allergens !== undefined) {
      const allergenValidation = validateAllergens(allergens);
      if (!allergenValidation.valid) {
        return NextResponse.json(
          { error: allergenValidation.errors.join("; ") },
          { status: 400 }
        );
      }
    }

    // Validate budget if provided
    if (budget !== undefined) {
      const b = parseFloat(budget);
      if (isNaN(b) || b < 0) {
        return NextResponse.json(
          { error: "budget must be a non-negative number" },
          { status: 400 }
        );
      }
    }

    // Build update object
    const updateData: Record<string, any> = {};

    if (address !== undefined) {
      updateData.address = address ? String(address).trim() : null;
    }

    if (city !== undefined) {
      const cityNormalized = normalizeCity(city);
      updateData.city = cityNormalized.canonical;
      updateData.lat = cityNormalized.lat;
      updateData.lng = cityNormalized.lng;
    }

    if (diet !== undefined) {
      updateData.diet = diet.toLowerCase();
    }

    if (allergens !== undefined) {
      const allergenValidation = validateAllergens(allergens);
      updateData.allergens = allergenValidation.cleaned;
    }

    if (budget !== undefined) {
      updateData.budget = String(parseFloat(budget));
    }

    // Update user
    await db
      .update(users)
      .set(updateData)
      .where(eq(users.id, userId));

    // Return updated profile
    const updated = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!updated || updated.length === 0) {
      return NextResponse.json({ error: "Update failed" }, { status: 500 });
    }

    const user = updated[0];
    return NextResponse.json({
      id: user.id,
      email: user.email,
      address: user.address,
      city: user.city,
      lat: user.lat ? parseFloat(String(user.lat)) : null,
      lng: user.lng ? parseFloat(String(user.lng)) : null,
      diet: user.diet,
      allergens: user.allergens,
      budget: parseFloat(String(user.budget)),
    });
  } catch (err) {
    console.error("Profile update error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
