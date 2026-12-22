/**
 * lib/commerce-rules.ts
 *
 * Pure business logic and guardrail rules for Twiggy Genie commerce.
 * No database access — easy to unit test in isolation.
 */

import { createHash } from "crypto";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const HIGH_VALUE_THRESHOLD = 2000; // ₹2,000 requires second explicit confirmation
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_TRAVEL_MINUTES = 15; // Fallback when user has no lat/lng
export const MAX_ITEM_QUANTITY = 20;

export const ORDER_STATUS_LIFECYCLE = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export type OrderLifecycleStatus = (typeof ORDER_STATUS_LIFECYCLE)[number];
export type OrderStatus = OrderLifecycleStatus | "CANCELLED";

export const CANCELLABLE_STATUSES = new Set<OrderStatus>([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
]);

/**
 * Timestamp-based lifecycle progression (seconds after placed_at).
 * Drives the order-status simulator deterministically across restarts.
 */
export const ORDER_STAGE_OFFSETS_SECONDS: Record<OrderLifecycleStatus, number> = {
  PLACED: 0,
  ACCEPTED: 15,
  PREPARING: 45,
  OUT_FOR_DELIVERY: 120,
  DELIVERED: 240,
};

// ---------------------------------------------------------------------------
// Distance & ETA
// ---------------------------------------------------------------------------

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two coordinates using the Haversine formula.
 * Returns kilometers rounded to 2 decimal places.
 */
export function calculateDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const EARTH_RADIUS_KM = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Travel time estimate based on urban delivery speed (~20 km/h => 3 min/km),
 * with a minimum floor of 5 minutes.
 */
export function estimateTravelMinutes(distanceKm: number): number {
  return Math.max(5, Math.ceil(distanceKm * 3));
}

/**
 * Delivery ETA = prepMinutes + distance-based travel time.
 * Falls back to DEFAULT_TRAVEL_MINUTES when user coordinates are missing.
 */
export function calculateDeliveryEta(
  prepMinutes: number,
  userLat: number | null,
  userLng: number | null,
  restaurantLat: number,
  restaurantLng: number
): { etaMinutes: number; travelMinutes: number; distanceKm: number | null } {
  if (
    userLat === null ||
    userLng === null ||
    Number.isNaN(userLat) ||
    Number.isNaN(userLng)
  ) {
    return {
      etaMinutes: prepMinutes + DEFAULT_TRAVEL_MINUTES,
      travelMinutes: DEFAULT_TRAVEL_MINUTES,
      distanceKm: null,
    };
  }

  const distanceKm = calculateDistanceKm(
    userLat,
    userLng,
    restaurantLat,
    restaurantLng
  );
  const travelMinutes = estimateTravelMinutes(distanceKm);

  return {
    etaMinutes: prepMinutes + travelMinutes,
    travelMinutes,
    distanceKm,
  };
}

// ---------------------------------------------------------------------------
// Restaurant open hours (IST = UTC+05:30)
// ---------------------------------------------------------------------------

/**
 * Returns minutes since midnight in India Standard Time (UTC+05:30).
 */
export function getIstMinutesSinceMidnight(now: Date = new Date()): number {
  const IST_OFFSET_MINUTES = 5 * 60 + 30;
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (utcMinutes + IST_OFFSET_MINUTES) % (24 * 60);
}

function parseClockMinutes(clock: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Checks whether `now` falls within `openHours` (format: "HH:MM-HH:MM") in IST.
 * Supports both same-day windows ("10:00-23:00") and overnight windows ("18:00-02:00").
 */
export function isWithinOpenHoursIST(
  openHours: string,
  now: Date = new Date()
): boolean {
  if (!openHours || typeof openHours !== "string") return false;
  const parts = openHours.split("-");
  if (parts.length !== 2) return false;

  const start = parseClockMinutes(parts[0]);
  const end = parseClockMinutes(parts[1]);
  if (start === null || end === null) return false;

  const current = getIstMinutesSinceMidnight(now);

  // 24-hour window
  if (start === end) return true;

  // Same-day window (e.g. 10:00-23:00)
  if (start < end) {
    return current >= start && current < end;
  }

  // Overnight window (e.g. 18:00-02:00)
  return current >= start || current < end;
}

/**
 * A restaurant can accept orders only when BOTH `isOpen === true`
 * AND the current time in IST is within `openHours`.
 */
export function isRestaurantOpenNow(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date = new Date()
): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return {
      open: false,
      reason: "Restaurant is currently closed.",
    };
  }

  if (!isWithinOpenHoursIST(restaurant.openHours, now)) {
    return {
      open: false,
      reason: `Restaurant is outside open hours (${restaurant.openHours} IST).`,
    };
  }

  return { open: true };
}

// ---------------------------------------------------------------------------
// Diet & Allergen Guardrails
// ---------------------------------------------------------------------------

/**
 * Diet rules:
 * - veg:        veg only
 * - jain:       veg AND jainFriendly === true
 * - eggetarian: veg OR egg
 * - nonveg:     all allowed
 */
export function isDishAllowedForDiet(
  diet: string,
  dish: { vegType: string; jainFriendly: boolean }
): boolean {
  const normalizedDiet = diet.toLowerCase().trim();
  const normalizedVeg = dish.vegType.toLowerCase().trim();

  switch (normalizedDiet) {
    case "veg":
      return normalizedVeg === "veg";
    case "jain":
      return normalizedVeg === "veg" && dish.jainFriendly === true;
    case "eggetarian":
      return normalizedVeg === "veg" || normalizedVeg === "egg";
    case "nonveg":
      return true;
    default:
      // Fail closed on unknown diet value
      return false;
  }
}

/**
 * Case-insensitive allergen intersection. Returns matched allergens.
 */
export function getAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[]
): string[] {
  const userSet = new Set(
    userAllergens.map((a) => a.trim().toLowerCase()).filter(Boolean)
  );
  if (userSet.size === 0) return [];

  const conflicts: string[] = [];
  for (const allergen of dishAllergens) {
    const normalized = allergen.trim().toLowerCase();
    if (normalized && userSet.has(normalized) && !conflicts.includes(normalized)) {
      conflicts.push(normalized);
    }
  }
  return conflicts;
}

/**
 * Validates a dish against both allergen and diet guardrails.
 */
export function validateDishForUser(
  user: { diet: string; allergens: string[] },
  dish: { name: string; vegType: string; jainFriendly: boolean; allergens: string[] }
): {
  allowed: boolean;
  code?: "ALLERGEN_CONFLICT" | "DIET_VIOLATION";
  reason?: string;
  allergenConflicts: string[];
} {
  const allergenConflicts = getAllergenConflicts(user.allergens, dish.allergens);
  if (allergenConflicts.length > 0) {
    return {
      allowed: false,
      code: "ALLERGEN_CONFLICT",
      reason: `"${dish.name}" contains your allergen(s): ${allergenConflicts.join(", ")}.`,
      allergenConflicts,
    };
  }

  if (!isDishAllowedForDiet(user.diet, dish)) {
    const dietLabel =
      user.diet === "jain"
        ? "Jain (must be veg and jain-friendly)"
        : user.diet;
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      reason: `"${dish.name}" does not match your ${dietLabel} diet.`,
      allergenConflicts: [],
    };
  }

  return { allowed: true, allergenConflicts: [] };
}

// ---------------------------------------------------------------------------
// Cart Hash (binds confirmation id to exact cart state)
// ---------------------------------------------------------------------------

export function computeCartHash(
  restaurantId: string,
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>
): string {
  const canonicalItems = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice.toFixed(2)),
    }));

  const payload = JSON.stringify({ restaurantId, items: canonicalItems });
  return createHash("sha256").update(payload).digest("hex");
}

// ---------------------------------------------------------------------------
// Order Status Lifecycle Simulator (timestamp-based)
// ---------------------------------------------------------------------------

export function computeSimulatedOrderStatus(
  placedAt: Date,
  storedStatus: OrderStatus,
  now: Date = new Date()
): OrderStatus {
  if (storedStatus === "CANCELLED") {
    return "CANCELLED";
  }

  const elapsedSeconds = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);

  let status: OrderLifecycleStatus = "PLACED";
  for (const stage of ORDER_STATUS_LIFECYCLE) {
    if (elapsedSeconds >= ORDER_STAGE_OFFSETS_SECONDS[stage]) {
      status = stage;
    }
  }
  return status;
}

export function canCancelOrder(status: OrderStatus): boolean {
  return CANCELLABLE_STATUSES.has(status);
}

export function buildOrderTimeline(
  placedAt: Date,
  currentStatus: OrderStatus
): Array<{ status: OrderLifecycleStatus; reached: boolean; expectedAt: string }> {
  const currentIndex =
    currentStatus === "CANCELLED"
      ? -1
      : ORDER_STATUS_LIFECYCLE.indexOf(currentStatus);

  return ORDER_STATUS_LIFECYCLE.map((status, idx) => ({
    status,
    reached: currentStatus !== "CANCELLED" && idx <= currentIndex,
    expectedAt: new Date(
      placedAt.getTime() + ORDER_STAGE_OFFSETS_SECONDS[status] * 1000
    ).toISOString(),
  }));
}
