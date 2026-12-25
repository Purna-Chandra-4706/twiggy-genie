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
import { findAreaInOtherCities, geocodeAddressServerSide } from "@/lib/geocode";
import {
  detectLocalityCityMismatch,
  extractIndianPincode,
  findCityForCoords,
  findCityForPincode,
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

  // 1. Check browser geolocation coordinates first (if provided)
  let lat: number | null = null;
  let lng: number | null = null;
  let locationSource: "geolocation" | "nominatim" = "nominatim";

  if (
    typeof body.lat === "number" &&
    typeof body.lng === "number" &&
    Number.isFinite(body.lat) &&
    Number.isFinite(body.lng)
  ) {
    const distCheck = validateCoordsWithinCity(body.lat, body.lng, cityNorm.canonical);
    if (!distCheck.valid) {
      const otherCity = findCityForCoords(body.lat, body.lng);
      if (otherCity) {
        return NextResponse.json(
          {
            error: `Your current location isn't in ${cityNorm.canonical}. It's in ${otherCity.city}. Change city?`,
            code: "CITY_SWITCH_REQUIRED",
            detectedCity: otherCity.city,
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        {
          error:
            "This location is not served. Twiggy Genie currently delivers in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune.",
          code: "CITY_NOT_SERVED",
        },
        { status: 422 }
      );
    }
    lat = body.lat;
    lng = body.lng;
    locationSource = "geolocation";
  } else {
    // 2. If pincode is present and belongs to another served city, ask to switch
    const pinCheck = validatePincodeForCity(addressLine, cityNorm.canonical);
    if (!pinCheck.valid && pinCheck.pincode) {
      const detectedCity = findCityForPincode(pinCheck.pincode);
      if (detectedCity && detectedCity !== cityNorm.canonical) {
        return NextResponse.json(
          {
            error: `Pincode ${pinCheck.pincode} isn't in ${cityNorm.canonical}. It's in ${detectedCity}. Change city?`,
            code: "CITY_SWITCH_REQUIRED",
            detectedCity,
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: pinCheck.error, code: "PINCODE_CITY_MISMATCH" },
        { status: 400 }
      );
    }

    // 3. Check well-known locality mismatch (handles typos like gacchibowli / secendrabad)
    const localityCheck = detectLocalityCityMismatch(addressLine, cityNorm.canonical);
    if (!localityCheck.valid && localityCheck.matchedCity) {
      return NextResponse.json(
        {
          error: `${addressLine.split(",")[0].trim()} isn't in ${cityNorm.canonical}. It's in ${localityCheck.matchedCity}. Change city?`,
          code: "CITY_SWITCH_REQUIRED",
          detectedCity: localityCheck.matchedCity,
        },
        { status: 409 }
      );
    }

    // 4. Search inside the selected city (within 40 km)
    const geo = await geocodeAddressServerSide(addressLine, cityNorm.canonical);
    if (geo.found && geo.lat !== null && geo.lng !== null) {
      lat = geo.lat;
      lng = geo.lng;
      locationSource = "nominatim";
    } else {
      // 5. Not found in selected city -> check the other 5 supported cities
      const otherMatch = await findAreaInOtherCities(addressLine, cityNorm.canonical);
      if (otherMatch) {
        return NextResponse.json(
          {
            error: `${addressLine.split(",")[0].trim()} isn't in ${cityNorm.canonical}. It's in ${otherMatch.city}. Change city?`,
            code: "CITY_SWITCH_REQUIRED",
            detectedCity: otherMatch.city,
          },
          { status: 409 }
        );
      }

      // 6. Found nowhere -> ask to check the area or add a pincode (never silently use city centre)
      const hasPincode = Boolean(extractIndianPincode(addressLine));
      return NextResponse.json(
        {
          error: hasPincode
            ? `We couldn't find this area in ${cityNorm.canonical} or any other served city. Please check the address spelling or use your current location.`
            : `We couldn't find this area in ${cityNorm.canonical}. Please check the area spelling, add a 6-digit pincode, or use your current location.`,
          code: "AREA_NOT_FOUND",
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
