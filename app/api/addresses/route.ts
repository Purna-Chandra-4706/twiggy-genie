/**
 * GET /api/addresses
 * POST /api/addresses
 *
 * Lists and creates saved delivery addresses (Home / Work / Other) scoped
 * to the authenticated user. Never accepts arbitrary cross-user IDs.
 */

import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, userAddresses } from "@/db";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { normalizeCity } from "@/lib/profile";
import { geocodeAddressServerSide } from "@/lib/geocode";
import {
  detectLocalityCityMismatch,
  validateCoordsWithinCity,
  validatePincodeForCity,
} from "@/lib/address-validation";
import {
  clearUserCart,
  invalidateUserConfirmations,
  listUserAddresses,
  syncDefaultToUserProfile,
  VALID_ADDRESS_LABELS,
} from "@/lib/addresses";

const SUPPORTED_CITIES = new Set([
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

  const addresses = await listUserAddresses(user.id);
  return NextResponse.json({ addresses });
}

export async function POST(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  let body: {
    label?: unknown;
    addressLine?: unknown;
    city?: unknown;
    lat?: unknown;
    lng?: unknown;
    locationSource?: unknown;
    isDefault?: unknown;
    acceptApproximate?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const label = String(body.label ?? "Other").trim();
  if (!VALID_ADDRESS_LABELS.includes(label as (typeof VALID_ADDRESS_LABELS)[number])) {
    return NextResponse.json(
      { error: "label must be Home, Work, or Other" },
      { status: 400 }
    );
  }

  const addressLine = String(body.addressLine ?? "").trim();
  if (addressLine.length < 10) {
    return NextResponse.json(
      { error: "Please include house/flat and street details (at least 10 characters)." },
      { status: 400 }
    );
  }

  const cityNorm = normalizeCity(String(body.city ?? "").trim());
  if (!cityNorm.canonical || !SUPPORTED_CITIES.has(cityNorm.canonical)) {
    return NextResponse.json(
      { error: "Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune." },
      { status: 400 }
    );
  }

  // Server-side pincode and locality checks against selected city
  const pinCheck = validatePincodeForCity(addressLine, cityNorm.canonical);
  if (!pinCheck.valid) {
    return NextResponse.json(
      { error: pinCheck.error, code: "PINCODE_CITY_MISMATCH" },
      { status: 400 }
    );
  }

  const localityCheck = detectLocalityCityMismatch(addressLine, cityNorm.canonical);
  if (!localityCheck.valid) {
    return NextResponse.json(
      { error: localityCheck.error, code: "ADDRESS_CITY_MISMATCH" },
      { status: 400 }
    );
  }

  // Use browser geolocation coordinates if provided; otherwise geocode server-side with Nominatim
  let lat: number | null = null;
  let lng: number | null = null;
  let locationSource: "geolocation" | "nominatim" | "approximate" = "approximate";

  if (
    typeof body.lat === "number" &&
    typeof body.lng === "number" &&
    Number.isFinite(body.lat) &&
    Number.isFinite(body.lng)
  ) {
    const distCheck = validateCoordsWithinCity(body.lat, body.lng, cityNorm.canonical);
    if (!distCheck.valid) {
      return NextResponse.json(
        { error: distCheck.error, code: "LOCATION_OUTSIDE_CITY" },
        { status: 400 }
      );
    }
    lat = body.lat;
    lng = body.lng;
    locationSource = "geolocation";
  } else {
    const geo = await geocodeAddressServerSide(addressLine, cityNorm.canonical);
    if (geo.found && geo.lat !== null && geo.lng !== null) {
      const distCheck = validateCoordsWithinCity(geo.lat, geo.lng, cityNorm.canonical);
      if (!distCheck.valid) {
        return NextResponse.json(
          { error: distCheck.error, code: "ADDRESS_OUTSIDE_CITY" },
          { status: 400 }
        );
      }
      lat = geo.lat;
      lng = geo.lng;
      locationSource = "nominatim";
    } else if (body.acceptApproximate === true) {
      lat = cityNorm.lat;
      lng = cityNorm.lng;
      locationSource = "approximate";
    } else {
      return NextResponse.json(
        {
          error:
            "We couldn't verify this address on the map. Please check the street/pincode or accept an approximate city-centre location.",
          code: "ADDRESS_NOT_FOUND",
          requiresApproximateConfirm: true,
        },
        { status: 422 }
      );
    }
  }

  const existing = await listUserAddresses(user.id);
  const makeDefault = Boolean(body.isDefault) || existing.length === 0;

  if (makeDefault) {
    await db
      .update(userAddresses)
      .set({ isDefault: false, updatedAt: new Date() })
      .where(eq(userAddresses.userId, user.id));
  }

  const id = `addr_${randomBytes(10).toString("hex")}`;
  const [created] = await db
    .insert(userAddresses)
    .values({
      id,
      userId: user.id,
      label,
      addressLine,
      city: cityNorm.canonical,
      lat: lat !== null ? String(lat) : null,
      lng: lng !== null ? String(lng) : null,
      locationSource,
      isDefault: makeDefault,
    })
    .returning();

  let cartCleared = false;
  let warning: string | null = null;

  if (makeDefault) {
    const { cityChanged, previousCity } = await syncDefaultToUserProfile(user.id, {
      addressLine,
      city: cityNorm.canonical,
      lat,
      lng,
    });
    await invalidateUserConfirmations(user.id);
    if (cityChanged) {
      cartCleared = await clearUserCart(user.id);
      if (cartCleared) {
        warning = `City changed from ${previousCity} to ${cityNorm.canonical}, so your cart was cleared.`;
      }
    }
  }

  return NextResponse.json(
    {
      address: {
        id: created.id,
        label: created.label,
        addressLine: created.addressLine,
        city: created.city,
        lat: created.lat !== null ? parseFloat(String(created.lat)) : null,
        lng: created.lng !== null ? parseFloat(String(created.lng)) : null,
        locationSource: created.locationSource,
        isDefault: created.isDefault,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
      cartCleared,
      warning,
    },
    { status: 201 }
  );
}
