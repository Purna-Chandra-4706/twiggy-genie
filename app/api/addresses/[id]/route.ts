/**
 * PATCH /api/addresses/[id]
 * DELETE /api/addresses/[id]
 *
 * Edit or delete a saved address owned by the authenticated user.
 * Syncs default address to users.* (used by MCP) and invalidates unused
 * confirmations whenever the default changes.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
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
  getUserAddressById,
  invalidateUserConfirmations,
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

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  const { id } = await params;
  const existing = await getUserAddressById(user.id, id);
  if (!existing) {
    return NextResponse.json({ error: "Address not found" }, { status: 404 });
  }

  let body: {
    label?: unknown;
    addressLine?: unknown;
    city?: unknown;
    lat?: unknown;
    lng?: unknown;
    isDefault?: unknown;
    acceptApproximate?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const nextLabel =
    body.label !== undefined ? String(body.label).trim() : existing.label;
  if (!VALID_ADDRESS_LABELS.includes(nextLabel as (typeof VALID_ADDRESS_LABELS)[number])) {
    return NextResponse.json(
      { error: "label must be Home, Work, or Other" },
      { status: 400 }
    );
  }

  const nextAddressLine =
    body.addressLine !== undefined
      ? String(body.addressLine).trim()
      : existing.addressLine;
  if (nextAddressLine.length < 10) {
    return NextResponse.json(
      { error: "Please include house/flat and street details (at least 10 characters)." },
      { status: 400 }
    );
  }

  const nextCityNorm = normalizeCity(
    body.city !== undefined ? String(body.city).trim() : existing.city
  );
  if (!nextCityNorm.canonical || !SUPPORTED_CITIES.has(nextCityNorm.canonical)) {
    return NextResponse.json(
      { error: "Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune." },
      { status: 400 }
    );
  }

  // Server-side pincode and locality checks against selected city
  const pinCheck = validatePincodeForCity(nextAddressLine, nextCityNorm.canonical);
  if (!pinCheck.valid) {
    return NextResponse.json(
      { error: pinCheck.error, code: "PINCODE_CITY_MISMATCH" },
      { status: 400 }
    );
  }

  const localityCheck = detectLocalityCityMismatch(nextAddressLine, nextCityNorm.canonical);
  if (!localityCheck.valid) {
    return NextResponse.json(
      { error: localityCheck.error, code: "ADDRESS_CITY_MISMATCH" },
      { status: 400 }
    );
  }

  let nextLat = existing.lat;
  let nextLng = existing.lng;
  let nextSource = existing.locationSource;

  if (
    typeof body.lat === "number" &&
    typeof body.lng === "number" &&
    Number.isFinite(body.lat) &&
    Number.isFinite(body.lng)
  ) {
    const distCheck = validateCoordsWithinCity(body.lat, body.lng, nextCityNorm.canonical);
    if (!distCheck.valid) {
      return NextResponse.json(
        { error: distCheck.error, code: "LOCATION_OUTSIDE_CITY" },
        { status: 400 }
      );
    }
    nextLat = body.lat;
    nextLng = body.lng;
    nextSource = "geolocation";
  } else if (
    nextAddressLine !== existing.addressLine ||
    nextCityNorm.canonical !== existing.city
  ) {
    const geo = await geocodeAddressServerSide(nextAddressLine, nextCityNorm.canonical);
    if (geo.found && geo.lat !== null && geo.lng !== null) {
      const distCheck = validateCoordsWithinCity(geo.lat, geo.lng, nextCityNorm.canonical);
      if (!distCheck.valid) {
        return NextResponse.json(
          { error: distCheck.error, code: "ADDRESS_OUTSIDE_CITY" },
          { status: 400 }
        );
      }
      nextLat = geo.lat;
      nextLng = geo.lng;
      nextSource = "nominatim";
    } else if (body.acceptApproximate === true) {
      nextLat = nextCityNorm.lat;
      nextLng = nextCityNorm.lng;
      nextSource = "approximate";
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

  const makeDefault = body.isDefault === true ? true : existing.isDefault;

  if (makeDefault && !existing.isDefault) {
    await db
      .update(userAddresses)
      .set({ isDefault: false, updatedAt: new Date() })
      .where(eq(userAddresses.userId, user.id));
  }

  const [updated] = await db
    .update(userAddresses)
    .set({
      label: nextLabel,
      addressLine: nextAddressLine,
      city: nextCityNorm.canonical,
      lat: nextLat !== null ? String(nextLat) : null,
      lng: nextLng !== null ? String(nextLng) : null,
      locationSource: nextSource,
      isDefault: makeDefault,
      updatedAt: new Date(),
    })
    .where(and(eq(userAddresses.id, id), eq(userAddresses.userId, user.id)))
    .returning();

  let cartCleared = false;
  let warning: string | null = null;

  if (makeDefault) {
    const { cityChanged, previousCity } = await syncDefaultToUserProfile(user.id, {
      addressLine: nextAddressLine,
      city: nextCityNorm.canonical,
      lat: nextLat,
      lng: nextLng,
    });
    await invalidateUserConfirmations(user.id);
    if (cityChanged) {
      cartCleared = await clearUserCart(user.id);
      if (cartCleared) {
        warning = `City changed from ${previousCity} to ${nextCityNorm.canonical}, so your cart was cleared.`;
      }
    }
  }

  return NextResponse.json({
    address: {
      id: updated.id,
      label: updated.label,
      addressLine: updated.addressLine,
      city: updated.city,
      lat: updated.lat !== null ? parseFloat(String(updated.lat)) : null,
      lng: updated.lng !== null ? parseFloat(String(updated.lng)) : null,
      locationSource: updated.locationSource,
      isDefault: updated.isDefault,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    },
    cartCleared,
    warning,
  });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  const { id } = await params;
  const existing = await getUserAddressById(user.id, id);
  if (!existing) {
    return NextResponse.json({ error: "Address not found" }, { status: 404 });
  }

  await db
    .delete(userAddresses)
    .where(and(eq(userAddresses.id, id), eq(userAddresses.userId, user.id)));

  let cartCleared = false;
  let warning: string | null = null;

  if (existing.isDefault) {
    await invalidateUserConfirmations(user.id);
    const remaining = await db
      .select()
      .from(userAddresses)
      .where(eq(userAddresses.userId, user.id))
      .orderBy(asc(userAddresses.createdAt))
      .limit(1);

    if (remaining.length > 0) {
      const nextDefault = remaining[0];
      await db
        .update(userAddresses)
        .set({ isDefault: true, updatedAt: new Date() })
        .where(eq(userAddresses.id, nextDefault.id));
      const { cityChanged, previousCity } = await syncDefaultToUserProfile(user.id, {
        addressLine: nextDefault.addressLine,
        city: nextDefault.city,
        lat: nextDefault.lat !== null ? parseFloat(String(nextDefault.lat)) : null,
        lng: nextDefault.lng !== null ? parseFloat(String(nextDefault.lng)) : null,
      });
      if (cityChanged) {
        cartCleared = await clearUserCart(user.id);
        if (cartCleared) {
          warning = `City changed from ${previousCity} to ${nextDefault.city}, so your cart was cleared.`;
        }
      }
    }
  }

  return NextResponse.json({ success: true, id, cartCleared, warning });
}
