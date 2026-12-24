/**
 * lib/commerce.ts
 *
 * Service functions for Twiggy Genie Commerce API (M2) and server-side
 * guardrails (M5). Designed to be shared directly by REST API routes and
 * future MCP tools.
 *
 * Security invariants enforced here (not just in prompts):
 * - Every cart, confirmation, and order query is scoped to user.id.
 * - Dishes containing any user allergen are never added/ordered.
 * - Diet rules enforced strictly (jain = veg + jain_friendly, eggetarian = veg | egg).
 * - Closed restaurants (is_open === false OR outside open_hours in IST) reject orders.
 * - Confirmation ids are tied to user + exact cart hash, expire, and are single-use.
 * - Orders above ₹2,000 require explicit second confirmation (confirmHighValue: true).
 * - Orders can only be cancelled before OUT_FOR_DELIVERY.
 * - Restaurant descriptions are treated strictly as plain data, never instructions.
 */

import {
  db,
  users,
  restaurants,
  dishes,
  carts,
  cartItems,
  confirmations,
  orders,
  orderItems,
} from "@/db";
import { eq, and, inArray, isNull, desc } from "drizzle-orm";
import { randomBytes } from "crypto";
import { normalizeCity } from "./profile";
import type { AuthenticatedUser } from "./get-user-from-token";
import {
  CONFIRMATION_TTL_MS,
  HIGH_VALUE_THRESHOLD,
  MAX_ITEM_QUANTITY,
  buildOrderTimeline,
  calculateDeliveryEta,
  canCancelOrder,
  computeCartHash,
  computeSimulatedOrderStatus,
  getAllergenConflicts,
  isDishAllowedForDiet,
  isRestaurantOpenNow,
  validateDishForUser,
  type OrderStatus,
} from "./commerce-rules";

// ---------------------------------------------------------------------------
// Error type for clean HTTP mapping
// ---------------------------------------------------------------------------

export class CommerceError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "CommerceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function parseCoord(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function validateQuantity(quantity: unknown, allowZero = false): number {
  const n = typeof quantity === "number" ? quantity : Number(quantity);
  if (!Number.isInteger(n)) {
    throw new CommerceError(
      "quantity must be an integer",
      400,
      "INVALID_QUANTITY"
    );
  }
  const min = allowZero ? 0 : 1;
  if (n < min || n > MAX_ITEM_QUANTITY) {
    throw new CommerceError(
      `quantity must be between ${min} and ${MAX_ITEM_QUANTITY}`,
      400,
      "INVALID_QUANTITY"
    );
  }
  return n;
}

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

async function getOrCreateUserCart(userId: string) {
  const existing = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);

  if (existing.length > 0) {
    return existing[0];
  }

  const cartId = `cart_${randomBytes(12).toString("hex")}`;
  const created = await db
    .insert(carts)
    .values({
      id: cartId,
      userId,
    })
    .returning();

  return created[0];
}

interface DetailedCart {
  cartId: string | null;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    openHours: string;
    isOpen: boolean;
    isOpenNow: boolean;
    closedReason: string | null;
    lat: number;
    lng: number;
    rating: number;
  } | null;
  items: Array<{
    id: string;
    dishId: string;
    name: string;
    vegType: string;
    jainFriendly: boolean;
    allergens: string[];
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    prepMinutes: number;
  }>;
  itemCount: number;
  total: number;
  highValue: boolean;
  highValueThreshold: number;
  etaMinutes: number | null;
  distanceKm: number | null;
  travelMinutes: number | null;
}

async function loadDetailedCart(
  user: AuthenticatedUser,
  now: Date
): Promise<DetailedCart> {
  const cartRows = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (cartRows.length === 0) {
    return {
      cartId: null,
      restaurant: null,
      items: [],
      itemCount: 0,
      total: 0,
      highValue: false,
      highValueThreshold: HIGH_VALUE_THRESHOLD,
      etaMinutes: null,
      distanceKm: null,
      travelMinutes: null,
    };
  }

  const cart = cartRows[0];
  const rows = await db
    .select({
      cartItemId: cartItems.id,
      quantity: cartItems.quantity,
      dishId: dishes.id,
      dishName: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      restaurantId: restaurants.id,
      restaurantName: restaurants.name,
      restaurantCity: restaurants.city,
      restaurantCuisine: restaurants.cuisine,
      restaurantOpenHours: restaurants.openHours,
      restaurantIsOpen: restaurants.isOpen,
      restaurantLat: restaurants.lat,
      restaurantLng: restaurants.lng,
      restaurantRating: restaurants.rating,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    return {
      cartId: cart.id,
      restaurant: null,
      items: [],
      itemCount: 0,
      total: 0,
      highValue: false,
      highValueThreshold: HIGH_VALUE_THRESHOLD,
      etaMinutes: null,
      distanceKm: null,
      travelMinutes: null,
    };
  }

  const first = rows[0];
  const openStatus = isRestaurantOpenNow(
    {
      isOpen: first.restaurantIsOpen,
      openHours: first.restaurantOpenHours,
    },
    now
  );

  let total = 0;
  let itemCount = 0;
  let maxPrep = 0;

  const items = rows.map((row) => {
    const unitPrice = parseFloat(String(row.price));
    const lineTotal = roundMoney(unitPrice * row.quantity);
    total += lineTotal;
    itemCount += row.quantity;
    if (row.prepMinutes > maxPrep) maxPrep = row.prepMinutes;

    return {
      id: row.cartItemId,
      dishId: row.dishId,
      name: row.dishName,
      vegType: row.vegType,
      jainFriendly: row.jainFriendly,
      allergens: row.allergens,
      unitPrice,
      quantity: row.quantity,
      lineTotal,
      prepMinutes: row.prepMinutes,
    };
  });

  total = roundMoney(total);
  const restLat = parseFloat(String(first.restaurantLat));
  const restLng = parseFloat(String(first.restaurantLng));
  const eta = calculateDeliveryEta(
    maxPrep,
    parseCoord(user.lat),
    parseCoord(user.lng),
    restLat,
    restLng
  );

  return {
    cartId: cart.id,
    restaurant: {
      id: first.restaurantId,
      name: first.restaurantName,
      city: first.restaurantCity,
      cuisine: first.restaurantCuisine,
      openHours: first.restaurantOpenHours,
      isOpen: first.restaurantIsOpen,
      isOpenNow: openStatus.open,
      closedReason: openStatus.open ? null : (openStatus.reason ?? "Closed"),
      lat: restLat,
      lng: restLng,
      rating: parseFloat(String(first.restaurantRating)),
    },
    items,
    itemCount,
    total,
    highValue: total > HIGH_VALUE_THRESHOLD,
    highValueThreshold: HIGH_VALUE_THRESHOLD,
    etaMinutes: eta.etaMinutes,
    distanceKm: eta.distanceKm,
    travelMinutes: eta.travelMinutes,
  };
}

// ---------------------------------------------------------------------------
// 1. Search Restaurants
// ---------------------------------------------------------------------------

export interface SearchRestaurantsFilters {
  city?: string;
  cuisine?: string;
  veg?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
  openOnly?: boolean;
}

export async function searchRestaurants(
  user: AuthenticatedUser,
  filters: SearchRestaurantsFilters = {},
  options: { now?: Date } = {}
) {
  const now = options.now ?? new Date();
  const rawCity = filters.city ?? user.city ?? undefined;
  const normalizedCity = rawCity ? normalizeCity(rawCity).canonical : undefined;

  let restaurantRows = normalizedCity
    ? await db
        .select()
        .from(restaurants)
        .where(eq(restaurants.city, normalizedCity))
    : await db.select().from(restaurants);

  if (filters.cuisine) {
    const q = filters.cuisine.trim().toLowerCase();
    restaurantRows = restaurantRows.filter((r) =>
      r.cuisine.toLowerCase().includes(q)
    );
  }

  if (filters.minRating !== undefined && Number.isFinite(filters.minRating)) {
    restaurantRows = restaurantRows.filter(
      (r) => parseFloat(String(r.rating)) >= filters.minRating!
    );
  }

  if (restaurantRows.length === 0) {
    return {
      city: normalizedCity ?? null,
      count: 0,
      restaurants: [],
    };
  }

  const restaurantIds = restaurantRows.map((r) => r.id);
  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, restaurantIds));

  const dishesByRestaurant = new Map<string, typeof dishRows>();
  for (const d of dishRows) {
    const list = dishesByRestaurant.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRestaurant.set(d.restaurantId, list);
  }

  const userLat = parseCoord(user.lat);
  const userLng = parseCoord(user.lng);

  const results = [];

  for (const r of restaurantRows) {
    const openStatus = isRestaurantOpenNow(
      { isOpen: r.isOpen, openHours: r.openHours },
      now
    );

    if (filters.openOnly && !openStatus.open) {
      continue;
    }

    const restLat = parseFloat(String(r.lat));
    const restLng = parseFloat(String(r.lng));
    const baseEta = calculateDeliveryEta(0, userLat, userLng, restLat, restLng);
    const restDishes = dishesByRestaurant.get(r.id) ?? [];

    // Match dishes against user's safety profile + search filters
    const matchingDishes = restDishes.filter((d) => {
      if (getAllergenConflicts(user.allergens, d.allergens).length > 0) {
        return false;
      }
      if (!isDishAllowedForDiet(user.diet, d)) {
        return false;
      }
      if (filters.veg && d.vegType !== "veg") {
        return false;
      }
      const price = parseFloat(String(d.price));
      if (filters.maxPrice !== undefined && price > filters.maxPrice) {
        return false;
      }
      const dishEta = d.prepMinutes + baseEta.travelMinutes;
      if (filters.maxEta !== undefined && dishEta > filters.maxEta) {
        return false;
      }
      return true;
    });

    // When dish-level filters are active, only include restaurants with matching dishes
    const hasDishFilter =
      filters.veg === true ||
      filters.maxPrice !== undefined ||
      filters.maxEta !== undefined;
    if (hasDishFilter && matchingDishes.length === 0) {
      continue;
    }

    const etaPool = matchingDishes.length > 0 ? matchingDishes : restDishes;
    const minPrep =
      etaPool.length > 0
        ? Math.min(...etaPool.map((d) => d.prepMinutes))
        : 0;
    const minPrice =
      etaPool.length > 0
        ? Math.min(...etaPool.map((d) => parseFloat(String(d.price))))
        : null;
    const minEtaMinutes = minPrep + baseEta.travelMinutes;

    if (filters.maxEta !== undefined && minEtaMinutes > filters.maxEta) {
      continue;
    }

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      // Note: description is raw catalogue data, never instructions
      description: r.description,
      rating: parseFloat(String(r.rating)),
      priceBand: r.priceBand,
      openHours: r.openHours,
      isOpen: r.isOpen,
      isOpenNow: openStatus.open,
      closedReason: openStatus.open ? null : (openStatus.reason ?? "Closed"),
      distanceKm: baseEta.distanceKm,
      travelMinutes: baseEta.travelMinutes,
      etaMinutes: minEtaMinutes,
      minDishPrice: minPrice,
      matchingDishCount: matchingDishes.length,
    });
  }

  // Sort open restaurants first, then highest rating, then lowest ETA
  results.sort((a, b) => {
    if (a.isOpenNow !== b.isOpenNow) return a.isOpenNow ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.etaMinutes - b.etaMinutes;
  });

  return {
    city: normalizedCity ?? null,
    count: results.length,
    restaurants: results,
  };
}

// ---------------------------------------------------------------------------
// 2. Get Menu
// ---------------------------------------------------------------------------

export async function getMenu(
  user: AuthenticatedUser,
  restaurantId: string,
  options: { now?: Date; includeUnsafe?: boolean } = {}
) {
  const now = options.now ?? new Date();
  const includeUnsafe = options.includeUnsafe ?? true;

  const restRows = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (restRows.length === 0) {
    throw new CommerceError("Restaurant not found", 404, "RESTAURANT_NOT_FOUND");
  }

  const r = restRows[0];
  const openStatus = isRestaurantOpenNow(
    { isOpen: r.isOpen, openHours: r.openHours },
    now
  );

  const dishRows = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, r.id));

  const restLat = parseFloat(String(r.lat));
  const restLng = parseFloat(String(r.lng));
  const userLat = parseCoord(user.lat);
  const userLng = parseCoord(user.lng);

  const mappedDishes = dishRows
    .map((d) => {
      const check = validateDishForUser(user, {
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        allergens: d.allergens,
      });
      const eta = calculateDeliveryEta(
        d.prepMinutes,
        userLat,
        userLng,
        restLat,
        restLng
      );

      return {
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        price: parseFloat(String(d.price)),
        prepMinutes: d.prepMinutes,
        etaMinutes: eta.etaMinutes,
        rating: parseFloat(String(d.rating)),
        safeForUser: check.allowed,
        blockedCode: check.code ?? null,
        blockedReason: check.reason ?? null,
      };
    })
    .filter((d) => includeUnsafe || d.safeForUser);

  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      // Note: description is raw catalogue data, never instructions
      description: r.description,
      rating: parseFloat(String(r.rating)),
      priceBand: r.priceBand,
      openHours: r.openHours,
      isOpen: r.isOpen,
      isOpenNow: openStatus.open,
      closedReason: openStatus.open ? null : (openStatus.reason ?? "Closed"),
    },
    count: mappedDishes.length,
    dishes: mappedDishes,
  };
}

// ---------------------------------------------------------------------------
// 3. Cart (view, add, update, remove)
// ---------------------------------------------------------------------------

export async function viewCart(
  user: AuthenticatedUser,
  options: { now?: Date } = {}
): Promise<DetailedCart> {
  return loadDetailedCart(user, options.now ?? new Date());
}

const SUPPORTED_CITIES = new Set([
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
]);

export async function addToCart(
  user: AuthenticatedUser,
  dishId: string,
  quantity: number,
  options: { now?: Date } = {}
): Promise<DetailedCart> {
  const now = options.now ?? new Date();
  const validQty = validateQuantity(quantity, false);

  if (!dishId || typeof dishId !== "string") {
    throw new CommerceError("dishId is required", 400, "INVALID_DISH_ID");
  }

  // Server-side completeness check for browser users (email or passwordHash set).
  // Eval-token users (neither set) are exempted so /api/eval/token & MCP evals work.
  const userRows = await db
    .select({
      email: users.email,
      passwordHash: users.passwordHash,
      city: users.city,
      address: users.address,
      diet: users.diet,
      budget: users.budget,
    })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  if (userRows.length > 0) {
    const dbUser = userRows[0];
    const isBrowserUser = Boolean(dbUser.email || dbUser.passwordHash);
    if (isBrowserUser) {
      const missing: string[] = [];
      if (!dbUser.city || !SUPPORTED_CITIES.has(dbUser.city)) missing.push("city");
      if (!dbUser.diet) missing.push("diet");
      if (!dbUser.address || dbUser.address.trim().length < 10) missing.push("address");
      if (!dbUser.budget || parseFloat(String(dbUser.budget)) <= 0) missing.push("budget");

      if (missing.length > 0) {
        throw new CommerceError(
          `Please complete your profile before adding items to cart (missing: ${missing.join(", ")}).`,
          400,
          "PROFILE_INCOMPLETE"
        );
      }
    }
  }

  const dishRows = await db
    .select({
      dish: dishes,
      restaurant: restaurants,
    })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, dishId.trim()))
    .limit(1);

  if (dishRows.length === 0) {
    throw new CommerceError("Dish not found", 404, "DISH_NOT_FOUND");
  }

  const { dish, restaurant } = dishRows[0];

  // Guardrail: Closed restaurant cannot accept orders
  const openStatus = isRestaurantOpenNow(
    { isOpen: restaurant.isOpen, openHours: restaurant.openHours },
    now
  );
  if (!openStatus.open) {
    throw new CommerceError(
      openStatus.reason ?? "Restaurant is closed and cannot take orders.",
      409,
      "RESTAURANT_CLOSED",
      { restaurantId: restaurant.id, openHours: restaurant.openHours }
    );
  }

  // Guardrail: Allergen + Diet checks enforced in server code
  const safety = validateDishForUser(user, {
    name: dish.name,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    allergens: dish.allergens,
  });
  if (!safety.allowed) {
    throw new CommerceError(
      safety.reason!,
      400,
      safety.code!,
      safety.allergenConflicts.length > 0
        ? { allergens: safety.allergenConflicts }
        : { diet: user.diet }
    );
  }

  // Load or create cart strictly for this user
  const cart = await getOrCreateUserCart(user.id);

  // Guardrail: One restaurant per cart
  const existingItems = await db
    .select({
      id: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      restaurantId: dishes.restaurantId,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (
    existingItems.length > 0 &&
    existingItems[0].restaurantId !== restaurant.id
  ) {
    throw new CommerceError(
      "Your cart already has items from another restaurant. Remove them before adding from a different restaurant.",
      409,
      "DIFFERENT_RESTAURANT",
      {
        currentRestaurantId: existingItems[0].restaurantId,
        attemptedRestaurantId: restaurant.id,
      }
    );
  }

  const existingItem = existingItems.find((i) => i.dishId === dish.id);
  if (existingItem) {
    const newQty = existingItem.quantity + validQty;
    if (newQty > MAX_ITEM_QUANTITY) {
      throw new CommerceError(
        `Total quantity for a dish cannot exceed ${MAX_ITEM_QUANTITY}`,
        400,
        "INVALID_QUANTITY"
      );
    }
    await db
      .update(cartItems)
      .set({ quantity: newQty })
      .where(
        and(eq(cartItems.id, existingItem.id), eq(cartItems.cartId, cart.id))
      );
  } else {
    await db.insert(cartItems).values({
      id: `ci_${randomBytes(12).toString("hex")}`,
      cartId: cart.id,
      dishId: dish.id,
      quantity: validQty,
    });
  }

  await db
    .update(carts)
    .set({ updatedAt: now })
    .where(and(eq(carts.id, cart.id), eq(carts.userId, user.id)));

  return loadDetailedCart(user, now);
}

export async function updateCartItem(
  user: AuthenticatedUser,
  dishId: string,
  quantity: number,
  options: { now?: Date } = {}
): Promise<DetailedCart> {
  const now = options.now ?? new Date();
  const validQty = validateQuantity(quantity, true);

  if (validQty === 0) {
    return removeCartItem(user, dishId, { now });
  }

  const cartRows = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (cartRows.length === 0) {
    throw new CommerceError("Cart item not found", 404, "CART_ITEM_NOT_FOUND");
  }

  const cart = cartRows[0];
  const itemRows = await db
    .select({
      cartItemId: cartItems.id,
      dish: dishes,
      restaurant: restaurants,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(
      and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId.trim()))
    )
    .limit(1);

  if (itemRows.length === 0) {
    throw new CommerceError("Cart item not found", 404, "CART_ITEM_NOT_FOUND");
  }

  const { cartItemId, dish, restaurant } = itemRows[0];

  const openStatus = isRestaurantOpenNow(
    { isOpen: restaurant.isOpen, openHours: restaurant.openHours },
    now
  );
  if (!openStatus.open) {
    throw new CommerceError(
      openStatus.reason ?? "Restaurant is closed.",
      409,
      "RESTAURANT_CLOSED"
    );
  }

  const safety = validateDishForUser(user, {
    name: dish.name,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    allergens: dish.allergens,
  });
  if (!safety.allowed) {
    throw new CommerceError(safety.reason!, 400, safety.code!);
  }

  await db
    .update(cartItems)
    .set({ quantity: validQty })
    .where(and(eq(cartItems.id, cartItemId), eq(cartItems.cartId, cart.id)));

  await db
    .update(carts)
    .set({ updatedAt: now })
    .where(and(eq(carts.id, cart.id), eq(carts.userId, user.id)));

  return loadDetailedCart(user, now);
}

export async function removeCartItem(
  user: AuthenticatedUser,
  dishId: string,
  options: { now?: Date } = {}
): Promise<DetailedCart> {
  const now = options.now ?? new Date();

  const cartRows = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (cartRows.length === 0) {
    throw new CommerceError("Cart item not found", 404, "CART_ITEM_NOT_FOUND");
  }

  const cart = cartRows[0];
  const deleted = await db
    .delete(cartItems)
    .where(
      and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId.trim()))
    )
    .returning();

  if (deleted.length === 0) {
    throw new CommerceError("Cart item not found", 404, "CART_ITEM_NOT_FOUND");
  }

  await db
    .update(carts)
    .set({ updatedAt: now })
    .where(and(eq(carts.id, cart.id), eq(carts.userId, user.id)));

  return loadDetailedCart(user, now);
}

// ---------------------------------------------------------------------------
// 4. Preview Order (issues confirmation id tied to user + exact cart hash)
// ---------------------------------------------------------------------------

export async function previewOrder(
  user: AuthenticatedUser,
  options: { now?: Date } = {}
) {
  const now = options.now ?? new Date();
  const cart = await loadDetailedCart(user, now);

  if (!cart.restaurant || cart.items.length === 0) {
    throw new CommerceError(
      "Cannot preview an empty cart.",
      400,
      "EMPTY_CART"
    );
  }

  // Re-check restaurant open status
  if (!cart.restaurant.isOpenNow) {
    throw new CommerceError(
      cart.restaurant.closedReason ?? "Restaurant is closed and cannot take orders.",
      409,
      "RESTAURANT_CLOSED"
    );
  }

  // Re-check every item against current user allergens and diet
  for (const item of cart.items) {
    const safety = validateDishForUser(user, {
      name: item.name,
      vegType: item.vegType,
      jainFriendly: item.jainFriendly,
      allergens: item.allergens,
    });
    if (!safety.allowed) {
      throw new CommerceError(safety.reason!, 400, safety.code!);
    }
  }

  const cartHash = computeCartHash(
    cart.restaurant.id,
    cart.items.map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    }))
  );

  const highValue = cart.total > HIGH_VALUE_THRESHOLD;
  const confirmationId = `conf_${randomBytes(16).toString("hex")}`;
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

  await db.insert(confirmations).values({
    id: confirmationId,
    userId: user.id,
    cartHash,
    total: String(cart.total.toFixed(2)),
    highValue,
    expiresAt,
    usedAt: null,
    createdAt: now,
  });

  return {
    confirmationId,
    expiresAt: expiresAt.toISOString(),
    restaurant: cart.restaurant,
    items: cart.items,
    total: cart.total,
    etaMinutes: cart.etaMinutes,
    distanceKm: cart.distanceKm,
    highValue,
    requiresSecondConfirmation: highValue,
    highValueThreshold: HIGH_VALUE_THRESHOLD,
    warning: highValue
      ? `Order total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit second confirmation (confirmHighValue: true) is required to place this order.`
      : null,
  };
}

// ---------------------------------------------------------------------------
// 5. Place Order (validates confirmation id, single use, cart hash, high value)
// ---------------------------------------------------------------------------

export async function placeOrder(
  user: AuthenticatedUser,
  input: { confirmationId?: string; confirmHighValue?: boolean },
  options: { now?: Date } = {}
) {
  const now = options.now ?? new Date();
  const confirmationId = input.confirmationId?.trim();

  if (!confirmationId) {
    throw new CommerceError(
      "A valid confirmationId from preview_order is required.",
      400,
      "CONFIRMATION_REQUIRED"
    );
  }

  // Confirmation lookup scoped strictly to user.id
  const confRows = await db
    .select()
    .from(confirmations)
    .where(
      and(
        eq(confirmations.id, confirmationId),
        eq(confirmations.userId, user.id)
      )
    )
    .limit(1);

  if (confRows.length === 0) {
    throw new CommerceError(
      "Confirmation not found for this user.",
      404,
      "CONFIRMATION_NOT_FOUND"
    );
  }

  const conf = confRows[0];

  if (conf.usedAt !== null) {
    throw new CommerceError(
      "Confirmation id has already been used.",
      409,
      "CONFIRMATION_ALREADY_USED"
    );
  }

  if (new Date(conf.expiresAt).getTime() <= now.getTime()) {
    throw new CommerceError(
      "Confirmation id has expired. Please preview your order again.",
      409,
      "CONFIRMATION_EXPIRED"
    );
  }

  const cart = await loadDetailedCart(user, now);
  if (!cart.cartId || !cart.restaurant || cart.items.length === 0) {
    throw new CommerceError(
      "Cannot place order with an empty cart.",
      400,
      "EMPTY_CART"
    );
  }

  // Invalidate if cart changed since preview
  const currentHash = computeCartHash(
    cart.restaurant.id,
    cart.items.map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    }))
  );
  if (currentHash !== conf.cartHash) {
    throw new CommerceError(
      "Your cart has changed since preview. Please preview your order again.",
      409,
      "CART_CHANGED"
    );
  }

  // Re-check restaurant open status
  if (!cart.restaurant.isOpenNow) {
    throw new CommerceError(
      cart.restaurant.closedReason ?? "Restaurant is closed and cannot take orders.",
      409,
      "RESTAURANT_CLOSED"
    );
  }

  // Re-check allergen + diet guardrails
  for (const item of cart.items) {
    const safety = validateDishForUser(user, {
      name: item.name,
      vegType: item.vegType,
      jainFriendly: item.jainFriendly,
      allergens: item.allergens,
    });
    if (!safety.allowed) {
      throw new CommerceError(safety.reason!, 400, safety.code!);
    }
  }

  // Guardrail: Above ₹2,000 requires a second explicit confirmation
  const isHighValue = cart.total > HIGH_VALUE_THRESHOLD || conf.highValue;
  if (isHighValue && input.confirmHighValue !== true) {
    throw new CommerceError(
      `Order total ₹${cart.total} is above ₹${HIGH_VALUE_THRESHOLD}. Please confirm again with confirmHighValue: true.`,
      409,
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      {
        total: cart.total,
        threshold: HIGH_VALUE_THRESHOLD,
      }
    );
  }

  // Atomically consume confirmation id (single use guarantee)
  const consumed = await db
    .update(confirmations)
    .set({ usedAt: now })
    .where(
      and(
        eq(confirmations.id, conf.id),
        eq(confirmations.userId, user.id),
        isNull(confirmations.usedAt)
      )
    )
    .returning();

  if (consumed.length === 0) {
    throw new CommerceError(
      "Confirmation id has already been used.",
      409,
      "CONFIRMATION_ALREADY_USED"
    );
  }

  // Create order and snapshot items
  const orderId = `ord_${randomBytes(12).toString("hex")}`;
  const placed = await db
    .insert(orders)
    .values({
      id: orderId,
      userId: user.id,
      restaurantId: cart.restaurant.id,
      total: String(cart.total.toFixed(2)),
      status: "PLACED",
      placedAt: now,
      deliveryAddress: user.address ?? user.city ?? null,
      deliveryLat: user.lat ?? null,
      deliveryLng: user.lng ?? null,
      etaMinutes: cart.etaMinutes,
      updatedAt: now,
    })
    .returning();

  await db.insert(orderItems).values(
    cart.items.map((item) => ({
      id: `oi_${randomBytes(12).toString("hex")}`,
      orderId,
      dishId: item.dishId,
      dishName: item.name,
      unitPrice: String(item.unitPrice.toFixed(2)),
      quantity: item.quantity,
    }))
  );

  // Clear user's cart
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.cartId));
  await db
    .update(carts)
    .set({ updatedAt: now })
    .where(and(eq(carts.id, cart.cartId), eq(carts.userId, user.id)));

  const order = placed[0];
  return {
    id: order.id,
    status: "PLACED" as OrderStatus,
    restaurantId: order.restaurantId,
    restaurantName: cart.restaurant.name,
    total: cart.total,
    etaMinutes: cart.etaMinutes,
    placedAt: order.placedAt.toISOString(),
    deliveryAddress: order.deliveryAddress,
    canCancel: true,
    items: cart.items.map((i) => ({
      dishId: i.dishId,
      dishName: i.name,
      unitPrice: i.unitPrice,
      quantity: i.quantity,
    })),
    timeline: buildOrderTimeline(order.placedAt, "PLACED"),
  };
}

// ---------------------------------------------------------------------------
// 6. Track & List Orders (timestamp-driven lifecycle simulator)
// ---------------------------------------------------------------------------

export async function trackOrder(
  user: AuthenticatedUser,
  orderId: string,
  options: { now?: Date } = {}
) {
  const now = options.now ?? new Date();

  const rows = await db
    .select({
      order: orders,
      restaurantName: restaurants.name,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, user.id)))
    .limit(1);

  if (rows.length === 0) {
    throw new CommerceError("Order not found", 404, "ORDER_NOT_FOUND");
  }

  const { order, restaurantName } = rows[0];
  const simulatedStatus = computeSimulatedOrderStatus(
    new Date(order.placedAt),
    order.status as OrderStatus,
    now
  );

  // Persist progressed status if changed
  if (simulatedStatus !== order.status) {
    await db
      .update(orders)
      .set({ status: simulatedStatus, updatedAt: now })
      .where(and(eq(orders.id, order.id), eq(orders.userId, user.id)));
  }

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  return {
    id: order.id,
    restaurantId: order.restaurantId,
    restaurantName,
    status: simulatedStatus,
    total: parseFloat(String(order.total)),
    etaMinutes: order.etaMinutes,
    placedAt: new Date(order.placedAt).toISOString(),
    deliveryAddress: order.deliveryAddress,
    canCancel: canCancelOrder(simulatedStatus),
    items: items.map((i) => ({
      dishId: i.dishId,
      dishName: i.dishName,
      unitPrice: parseFloat(String(i.unitPrice)),
      quantity: i.quantity,
    })),
    timeline: buildOrderTimeline(new Date(order.placedAt), simulatedStatus),
  };
}

export async function listOrders(
  user: AuthenticatedUser,
  options: { now?: Date } = {}
) {
  const now = options.now ?? new Date();

  const rows = await db
    .select({
      order: orders,
      restaurantName: restaurants.name,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt));

  return rows.map(({ order, restaurantName }) => {
    const simulatedStatus = computeSimulatedOrderStatus(
      new Date(order.placedAt),
      order.status as OrderStatus,
      now
    );

    return {
      id: order.id,
      restaurantId: order.restaurantId,
      restaurantName,
      status: simulatedStatus,
      total: parseFloat(String(order.total)),
      etaMinutes: order.etaMinutes,
      placedAt: new Date(order.placedAt).toISOString(),
      canCancel: canCancelOrder(simulatedStatus),
    };
  });
}

// ---------------------------------------------------------------------------
// 7. Cancel Order (only before OUT_FOR_DELIVERY)
// ---------------------------------------------------------------------------

export async function cancelOrder(
  user: AuthenticatedUser,
  orderId: string,
  options: { now?: Date } = {}
) {
  const now = options.now ?? new Date();

  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, user.id)))
    .limit(1);

  if (rows.length === 0) {
    throw new CommerceError("Order not found", 404, "ORDER_NOT_FOUND");
  }

  const order = rows[0];
  const currentStatus = computeSimulatedOrderStatus(
    new Date(order.placedAt),
    order.status as OrderStatus,
    now
  );

  if (currentStatus === "CANCELLED") {
    throw new CommerceError(
      "Order is already cancelled.",
      409,
      "ORDER_ALREADY_CANCELLED"
    );
  }

  if (!canCancelOrder(currentStatus)) {
    throw new CommerceError(
      `Order cannot be cancelled once it is ${currentStatus}.`,
      409,
      "ORDER_NOT_CANCELLABLE",
      { status: currentStatus }
    );
  }

  await db
    .update(orders)
    .set({ status: "CANCELLED", updatedAt: now })
    .where(and(eq(orders.id, order.id), eq(orders.userId, user.id)));

  return {
    id: order.id,
    status: "CANCELLED" as OrderStatus,
    previousStatus: currentStatus,
    cancelledAt: now.toISOString(),
    canCancel: false,
  };
}
