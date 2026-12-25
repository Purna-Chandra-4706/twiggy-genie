/**
 * GET /api/profile
 * PUT /api/profile
 *
 * Read and edit the authenticated user's profile.
 * Uses session cookie for authentication.
 *
 * PUT also clears cart items that become invalid after allergen/diet change
 * and returns { ..., cartCleared: boolean, cartClearedReason?: string }.
 */

import { NextRequest, NextResponse } from "next/server";
import { db, users, carts, cartItems, dishes } from "@/db";
import { eq, and } from "drizzle-orm";
import { deserializeSession } from "@/lib/auth";
import { normalizeCity, validateAllergens, validateDiet } from "@/lib/profile";
import { getAllergenConflicts, isDishAllowedForDiet } from "@/lib/commerce-rules";
import {
  detectLocalityCityMismatch,
  requirePincodeForCity,
} from "@/lib/address-validation";
import { geocodeAddressServerSide } from "@/lib/geocode";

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

    // Track geocoded coords from a validated typed address
    let geocodedLat: number | null = null;
    let geocodedLng: number | null = null;

    // Validate address if provided
    if (address !== undefined && address !== null && address !== "") {
      const trimmed = String(address).trim();
      if (trimmed.length > 0 && trimmed.length < 10) {
        return NextResponse.json(
          { error: "Address must be at least 10 characters" },
          { status: 400 }
        );
      }

      // Check address consistency against effective city (pincode REQUIRED + locality + geocode)
      const effectiveCity =
        city !== undefined
          ? normalizeCity(String(city)).canonical
          : (
              await db
                .select({ city: users.city })
                .from(users)
                .where(eq(users.id, userId))
                .limit(1)
            )[0]?.city ?? "";

      if (effectiveCity && trimmed.length > 0) {
        const pinCheck = requirePincodeForCity(trimmed, effectiveCity);
        if (!pinCheck.valid) {
          return NextResponse.json(
            { error: pinCheck.error, code: pinCheck.code ?? "PINCODE_INVALID" },
            { status: 400 }
          );
        }
        const locCheck = detectLocalityCityMismatch(trimmed, effectiveCity);
        if (!locCheck.valid) {
          return NextResponse.json(
            { error: locCheck.error, code: "ADDRESS_CITY_MISMATCH" },
            { status: 400 }
          );
        }

        const geo = await geocodeAddressServerSide(trimmed, effectiveCity);
        if (!geo.found || geo.lat === null || geo.lng === null) {
          return NextResponse.json(
            {
              error: `We couldn't find this area in ${effectiveCity}. Please correct the address or use your current location.`,
              code: "AREA_NOT_FOUND_IN_CITY",
            },
            { status: 422 }
          );
        }
        geocodedLat = geo.lat;
        geocodedLng = geo.lng;
      }
    }

    // Build update object
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updateData: Record<string, any> = {};

    if (address !== undefined) {
      updateData.address = address ? String(address).trim() : null;
    }

    if (city !== undefined) {
      const cityNormalized = normalizeCity(city);
      updateData.city = cityNormalized.canonical;
      updateData.lat = geocodedLat !== null ? String(geocodedLat) : cityNormalized.lat;
      updateData.lng = geocodedLng !== null ? String(geocodedLng) : cityNormalized.lng;
    } else if (geocodedLat !== null && geocodedLng !== null) {
      updateData.lat = String(geocodedLat);
      updateData.lng = String(geocodedLng);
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
    await db.update(users).set(updateData).where(eq(users.id, userId));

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

    // After saving, check and clear any cart items now invalid due to new allergens/diet
    let cartCleared = false;
    let cartClearedReason: string | undefined;

    try {
      const userCarts = await db
        .select()
        .from(carts)
        .where(eq(carts.userId, userId))
        .limit(1);

      if (userCarts.length > 0) {
        const cartRow = userCarts[0];
        const items = await db
          .select({ id: cartItems.id, dishId: cartItems.dishId })
          .from(cartItems)
          .where(eq(cartItems.cartId, cartRow.id));

        if (items.length > 0) {
          const dishIds = items.map((i) => i.dishId);
          const dishRows = await db
            .select()
            .from(dishes)
            .where(
              dishIds.length === 1
                ? eq(dishes.id, dishIds[0])
                : // For multiple dishes, check each
                  eq(dishes.id, dishIds[0]) // will refine below
            );

          // Fetch all dishes properly
          const allDishRows = await Promise.all(
            dishIds.map((id) =>
              db.select().from(dishes).where(eq(dishes.id, id)).limit(1)
            )
          );
          const dishMap = new Map(
            allDishRows.flatMap((r) => r.map((d) => [d.id, d]))
          );

          const newAllergens = user.allergens ?? [];
          const newDiet = user.diet;

          const blockedItemIds: string[] = [];
          for (const item of items) {
            const dish = dishMap.get(item.dishId);
            if (!dish) continue;
            const allergenConflicts = getAllergenConflicts(newAllergens, dish.allergens ?? []);
            if (allergenConflicts.length > 0 || !isDishAllowedForDiet(newDiet, dish)) {
              blockedItemIds.push(item.id);
            }
          }

          if (blockedItemIds.length > 0) {
            // Delete only the blocked items (not the whole cart)
            for (const itemId of blockedItemIds) {
              await db
                .delete(cartItems)
                .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cartRow.id)));
            }
            cartCleared = true;
            cartClearedReason = `${blockedItemIds.length} cart item(s) removed because they conflict with your updated diet or allergens.`;
          }
        }
      }
    } catch {
      // Non-fatal: cart cleanup failure should not block profile save
    }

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
      cartCleared,
      ...(cartClearedReason ? { cartClearedReason } : {}),
    });
  } catch (err) {
    console.error("Profile update error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
