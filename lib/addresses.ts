/**
 * lib/addresses.ts
 *
 * Per-user saved delivery address management (Home / Work / Other).
 * - Never deletes existing user profile data; lazily imports legacy
 *   users.address as "Home" default when a user has no saved address rows.
 * - Strictly scoped by authenticated userId.
 * - Invalidates unused confirmations whenever the default address changes.
 * - Clears cart and returns a warning when the default city changes.
 */

import { randomBytes } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, users, userAddresses, carts, cartItems, confirmations } from "@/db";
import { normalizeCity } from "./profile";

export const VALID_ADDRESS_LABELS = ["Home", "Work", "Other"] as const;
export type AddressLabel = (typeof VALID_ADDRESS_LABELS)[number];

export interface SavedAddressDto {
  id: string;
  label: string;
  addressLine: string;
  city: string;
  lat: number | null;
  lng: number | null;
  locationSource: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

function toDto(row: typeof userAddresses.$inferSelect): SavedAddressDto {
  return {
    id: row.id,
    label: row.label,
    addressLine: row.addressLine,
    city: row.city,
    lat: row.lat !== null ? parseFloat(String(row.lat)) : null,
    lng: row.lng !== null ? parseFloat(String(row.lng)) : null,
    locationSource: row.locationSource,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function invalidateUserConfirmations(userId: string): Promise<void> {
  await db
    .update(confirmations)
    .set({ usedAt: new Date() })
    .where(and(eq(confirmations.userId, userId), isNull(confirmations.usedAt)));
}

export async function clearUserCart(userId: string): Promise<boolean> {
  const userCarts = await db
    .select({ id: carts.id })
    .from(carts)
    .where(eq(carts.userId, userId));
  if (userCarts.length === 0) return false;

  const existing = await db
    .select({ id: cartItems.id })
    .from(cartItems)
    .where(eq(cartItems.cartId, userCarts[0].id))
    .limit(1);

  if (existing.length === 0) return false;
  await db.delete(cartItems).where(eq(cartItems.cartId, userCarts[0].id));
  return true;
}

export async function syncDefaultToUserProfile(
  userId: string,
  addr: { addressLine: string; city: string; lat: number | null; lng: number | null }
): Promise<{ cityChanged: boolean; previousCity: string | null }> {
  const rows = await db
    .select({ city: users.city })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const previousCity = rows[0]?.city ?? null;
  const cityChanged =
    previousCity !== null &&
    previousCity.toLowerCase() !== addr.city.toLowerCase();

  await db
    .update(users)
    .set({
      address: addr.addressLine,
      city: addr.city,
      lat: addr.lat !== null ? String(addr.lat) : null,
      lng: addr.lng !== null ? String(addr.lng) : null,
    })
    .where(eq(users.id, userId));

  return { cityChanged, previousCity };
}

/**
 * Lazily preserves an existing users.address as a "Home" saved address
 * if the user has zero rows in user_addresses.
 */
export async function listUserAddresses(userId: string): Promise<SavedAddressDto[]> {
  let rows = await db
    .select()
    .from(userAddresses)
    .where(eq(userAddresses.userId, userId))
    .orderBy(asc(userAddresses.createdAt));

  if (rows.length === 0) {
    const userRows = await db
      .select({
        address: users.address,
        city: users.city,
        lat: users.lat,
        lng: users.lng,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const legacy = userRows[0];
    if (legacy?.address && legacy.city) {
      const cityNorm = normalizeCity(legacy.city);
      const inserted = await db
        .insert(userAddresses)
        .values({
          id: `addr_${randomBytes(10).toString("hex")}`,
          userId,
          label: "Home",
          addressLine: legacy.address,
          city: cityNorm.canonical,
          lat: legacy.lat !== null ? String(legacy.lat) : cityNorm.lat !== null ? String(cityNorm.lat) : null,
          lng: legacy.lng !== null ? String(legacy.lng) : cityNorm.lng !== null ? String(cityNorm.lng) : null,
          locationSource: "approximate",
          isDefault: true,
        })
        .returning();
      rows = inserted;
    }
  }

  return rows.map(toDto);
}

export async function getUserAddressById(
  userId: string,
  addressId: string
): Promise<SavedAddressDto | null> {
  const rows = await db
    .select()
    .from(userAddresses)
    .where(and(eq(userAddresses.id, addressId), eq(userAddresses.userId, userId)))
    .limit(1);
  return rows.length > 0 ? toDto(rows[0]) : null;
}
