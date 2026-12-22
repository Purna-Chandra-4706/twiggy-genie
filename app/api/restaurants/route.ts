/**
 * GET /api/restaurants
 *
 * Search restaurants with optional filters:
 *   city, cuisine, veg (true/false), maxPrice, minRating, maxEta, openOnly
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { searchRestaurants, type SearchRestaurantsFilters } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function GET(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const filters: SearchRestaurantsFilters = {};

    const city = searchParams.get("city");
    if (city) filters.city = city;

    const cuisine = searchParams.get("cuisine");
    if (cuisine) filters.cuisine = cuisine;

    const veg = searchParams.get("veg");
    if (veg === "true" || veg === "1") filters.veg = true;

    const openOnly = searchParams.get("openOnly");
    if (openOnly === "true" || openOnly === "1") filters.openOnly = true;

    const maxPrice = searchParams.get("maxPrice");
    if (maxPrice !== null) {
      const n = parseFloat(maxPrice);
      if (!Number.isFinite(n) || n < 0) {
        return NextResponse.json(
          { error: "maxPrice must be a non-negative number" },
          { status: 400 }
        );
      }
      filters.maxPrice = n;
    }

    const minRating = searchParams.get("minRating");
    if (minRating !== null) {
      const n = parseFloat(minRating);
      if (!Number.isFinite(n) || n < 0 || n > 5) {
        return NextResponse.json(
          { error: "minRating must be between 0 and 5" },
          { status: 400 }
        );
      }
      filters.minRating = n;
    }

    const maxEta = searchParams.get("maxEta");
    if (maxEta !== null) {
      const n = parseFloat(maxEta);
      if (!Number.isFinite(n) || n < 0) {
        return NextResponse.json(
          { error: "maxEta must be a non-negative number" },
          { status: 400 }
        );
      }
      filters.maxEta = n;
    }

    const result = await searchRestaurants(user, filters);
    return NextResponse.json(result);
  } catch (err) {
    return handleCommerceError(err);
  }
}
