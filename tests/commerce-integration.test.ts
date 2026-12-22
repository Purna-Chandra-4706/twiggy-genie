import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { db, users, restaurants, dishes, confirmations, orders, carts } from "../db";
import { eq, inArray } from "drizzle-orm";
import type { AuthenticatedUser } from "../lib/get-user-from-token";
import {
  CommerceError,
  searchRestaurants,
  getMenu,
  addToCart,
  updateCartItem,
  removeCartItem,
  viewCart,
  previewOrder,
  placeOrder,
  trackOrder,
  cancelOrder,
} from "../lib/commerce";
import { ORDER_STAGE_OFFSETS_SECONDS, CONFIRMATION_TTL_MS } from "../lib/commerce-rules";

// Fixed daytime timestamp: 2026-12-22 08:00 UTC = 13:30 IST (open for 10:00-23:00)
const OPEN_DAY_TIME = new Date("2026-12-22T08:00:00Z");
// Fixed morning timestamp: 2026-12-22 02:30 UTC = 08:00 IST (closed for 10:00-23:00 and 18:00-02:00)
const CLOSED_MORNING_TIME = new Date("2026-12-22T02:30:00Z");

const createdUserIds: string[] = [];

async function makeTempUser(opts: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city?: string;
  lat?: number;
  lng?: number;
  budget?: number;
}): Promise<AuthenticatedUser> {
  const id = `user_test_${randomBytes(8).toString("hex")}`;
  createdUserIds.push(id);
  const city = opts.city ?? "Bengaluru";
  const lat = opts.lat ?? 12.9716;
  const lng = opts.lng ?? 77.5946;
  const budget = opts.budget ?? 500;

  await db.insert(users).values({
    id,
    diet: opts.diet,
    allergens: opts.allergens,
    city,
    lat: String(lat),
    lng: String(lng),
    budget: String(budget),
  });

  return {
    id,
    email: null,
    address: "Test Address",
    city,
    lat: String(lat),
    lng: String(lng),
    diet: opts.diet,
    allergens: opts.allergens,
    budget: String(budget),
  };
}

async function expectCommerceError(
  fn: () => Promise<unknown>,
  expectedCode: string
) {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof CommerceError, `Expected CommerceError(${expectedCode}), got ${caught}`);
  assert.equal(caught.code, expectedCode);
}

describe("Commerce integration tests (service layer + Neon DB)", () => {
  after(async () => {
    if (createdUserIds.length > 0) {
      // Remove orders first (restrict FK), then confirmations, carts, and users
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      await db.delete(carts).where(inArray(carts.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  it("enforces search filters, menu lookup, cart lifecycle, guardrails, confirmations, and order lifecycle", async () => {
    // Load real seeded fixtures
    const openRests = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.isOpen, true));
    const closedRests = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.isOpen, false));

    const openDayRest = openRests.find(
      (r) => r.city === "Bengaluru" && r.openHours === "10:00-23:00"
    );
    const otherOpenDayRest = openRests.find(
      (r) => r.id !== openDayRest?.id && r.openHours === "10:00-23:00"
    );
    const closedRest = closedRests[0];

    assert.ok(openDayRest, "Need an open Bengaluru 10:00-23:00 restaurant");
    assert.ok(otherOpenDayRest, "Need a second open 10:00-23:00 restaurant");
    assert.ok(closedRest, "Need a closed restaurant");

    const restDishes = await db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, openDayRest.id));
    const otherDishes = await db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, otherOpenDayRest.id));
    const closedDishes = await db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, closedRest.id));

    const safeVegDish = restDishes.find(
      (d) => d.vegType === "veg" && d.allergens.length === 0 && parseFloat(String(d.price)) < 500
    );
    const secondSafeVegDish = restDishes.find(
      (d) => d.id !== safeVegDish?.id && d.vegType === "veg" && d.allergens.length === 0
    );
    const allergenDish = restDishes.find((d) => d.allergens.length > 0);
    const nonVegDish = restDishes.find((d) => d.vegType === "nonveg");
    const nonJainVegDish = restDishes.find(
      (d) => d.vegType === "veg" && d.jainFriendly === false
    );
    const otherSafeDish = otherDishes.find(
      (d) => d.vegType === "veg" && d.allergens.length === 0
    );

    // Find an egg dish anywhere in an open 10:00-23:00 restaurant
    const openDayRestIds = openRests
      .filter((r) => r.openHours === "10:00-23:00")
      .map((r) => r.id);
    const allOpenDishes = await db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, openDayRestIds));
    const eggDish = allOpenDishes.find((d) => d.vegType === "egg");

    assert.ok(safeVegDish, "Need safe veg dish");
    assert.ok(allergenDish, "Need dish with allergen");
    assert.ok(nonVegDish, "Need nonveg dish");
    assert.ok(nonJainVegDish, "Need non-jain veg dish");
    assert.ok(otherSafeDish, "Need safe veg dish from another restaurant");
    assert.ok(eggDish, "Need egg dish in open restaurant");

    // 1. Search filters
    const userVeg = await makeTempUser({
      diet: "veg",
      allergens: allergenDish.allergens.slice(0, 1),
      city: "Bengaluru",
    });

    const searchRes = await searchRestaurants(
      userVeg,
      {
        city: "Bengaluru",
        cuisine: openDayRest.cuisine,
        veg: true,
        minRating: 1,
        maxPrice: 500,
        openOnly: true,
      },
      { now: OPEN_DAY_TIME }
    );
    assert.ok(searchRes.count >= 1);
    assert.ok(searchRes.restaurants.every((r) => r.isOpenNow));
    assert.ok(searchRes.restaurants.every((r) => typeof r.etaMinutes === "number"));

    // 2. Menu lookup + 404
    const menu = await getMenu(userVeg, openDayRest.id, { now: OPEN_DAY_TIME });
    assert.equal(menu.restaurant.id, openDayRest.id);
    assert.ok(menu.count >= 1);
    const flaggedAllergen = menu.dishes.find((d) => d.id === allergenDish.id);
    assert.equal(flaggedAllergen?.safeForUser, false);
    assert.equal(flaggedAllergen?.blockedCode, "ALLERGEN_CONFLICT");

    await expectCommerceError(
      () => getMenu(userVeg, "R999", { now: OPEN_DAY_TIME }),
      "RESTAURANT_NOT_FOUND"
    );

    // 3. Allergen guardrail blocks addToCart
    await expectCommerceError(
      () => addToCart(userVeg, allergenDish.id, 1, { now: OPEN_DAY_TIME }),
      "ALLERGEN_CONFLICT"
    );

    // 4. Diet guardrail blocks nonveg for veg user
    await expectCommerceError(
      () => addToCart(userVeg, nonVegDish.id, 1, { now: OPEN_DAY_TIME }),
      "DIET_VIOLATION"
    );

    // 5. Jain guardrail blocks non-jain veg dish
    const userJain = await makeTempUser({ diet: "jain", allergens: [] });
    await expectCommerceError(
      () => addToCart(userJain, nonJainVegDish.id, 1, { now: OPEN_DAY_TIME }),
      "DIET_VIOLATION"
    );

    // 6. Eggetarian allows egg dish, blocks nonveg
    const userEgg = await makeTempUser({ diet: "eggetarian", allergens: [] });
    await addToCart(userEgg, eggDish.id, 1, { now: OPEN_DAY_TIME });
    await expectCommerceError(
      () => addToCart(userEgg, nonVegDish.id, 1, { now: OPEN_DAY_TIME }),
      "DIET_VIOLATION"
    );

    // 7. Closed restaurant blocks orders (both is_open=false and outside open_hours IST)
    await expectCommerceError(
      () => addToCart(userVeg, closedDishes[0].id, 1, { now: OPEN_DAY_TIME }),
      "RESTAURANT_CLOSED"
    );
    await expectCommerceError(
      () => addToCart(userVeg, safeVegDish.id, 1, { now: CLOSED_MORNING_TIME }),
      "RESTAURANT_CLOSED"
    );

    // 8. Cart add, one-restaurant-per-cart, update, remove
    const added = await addToCart(userVeg, safeVegDish.id, 1, { now: OPEN_DAY_TIME });
    assert.equal(added.itemCount, 1);

    await expectCommerceError(
      () => addToCart(userVeg, otherSafeDish.id, 1, { now: OPEN_DAY_TIME }),
      "DIFFERENT_RESTAURANT"
    );

    const updated = await updateCartItem(userVeg, safeVegDish.id, 2, { now: OPEN_DAY_TIME });
    assert.equal(updated.itemCount, 2);

    // 9. Confirmation id rules: tied to user, cart change invalidation, expiry, single-use
    const userOther = await makeTempUser({ diet: "nonveg", allergens: [] });
    const preview1 = await previewOrder(userVeg, { now: OPEN_DAY_TIME });
    assert.ok(preview1.confirmationId);

    // Missing confirmation id rejected
    await expectCommerceError(
      () => placeOrder(userVeg, {}, { now: OPEN_DAY_TIME }),
      "CONFIRMATION_REQUIRED"
    );

    // Another user cannot use userVeg's confirmation id
    await expectCommerceError(
      () => placeOrder(userOther, { confirmationId: preview1.confirmationId }, { now: OPEN_DAY_TIME }),
      "CONFIRMATION_NOT_FOUND"
    );

    // Cart change invalidates confirmation id
    await updateCartItem(userVeg, safeVegDish.id, 3, { now: OPEN_DAY_TIME });
    await expectCommerceError(
      () => placeOrder(userVeg, { confirmationId: preview1.confirmationId }, { now: OPEN_DAY_TIME }),
      "CART_CHANGED"
    );

    // Expired confirmation id rejected
    const preview2 = await previewOrder(userVeg, { now: OPEN_DAY_TIME });
    const afterExpiry = new Date(OPEN_DAY_TIME.getTime() + CONFIRMATION_TTL_MS + 1000);
    await expectCommerceError(
      () => placeOrder(userVeg, { confirmationId: preview2.confirmationId }, { now: afterExpiry }),
      "CONFIRMATION_EXPIRED"
    );

    // Place order successfully with fresh preview
    const preview3 = await previewOrder(userVeg, { now: OPEN_DAY_TIME });
    const order = await placeOrder(
      userVeg,
      { confirmationId: preview3.confirmationId },
      { now: OPEN_DAY_TIME }
    );
    assert.equal(order.status, "PLACED");

    // Single-use: reusing confirmation id rejected
    await expectCommerceError(
      () => placeOrder(userVeg, { confirmationId: preview3.confirmationId }, { now: OPEN_DAY_TIME }),
      "CONFIRMATION_ALREADY_USED"
    );

    // Per-user isolation: userOther cannot track or cancel userVeg's order
    await expectCommerceError(
      () => trackOrder(userOther, order.id, { now: OPEN_DAY_TIME }),
      "ORDER_NOT_FOUND"
    );
    await expectCommerceError(
      () => cancelOrder(userOther, order.id, { now: OPEN_DAY_TIME }),
      "ORDER_NOT_FOUND"
    );

    // Order lifecycle progression based on timestamps
    const at = (secs: number) => new Date(OPEN_DAY_TIME.getTime() + secs * 1000);
    assert.equal(
      (await trackOrder(userVeg, order.id, { now: at(ORDER_STAGE_OFFSETS_SECONDS.ACCEPTED) })).status,
      "ACCEPTED"
    );
    assert.equal(
      (await trackOrder(userVeg, order.id, { now: at(ORDER_STAGE_OFFSETS_SECONDS.PREPARING) })).status,
      "PREPARING"
    );
    assert.equal(
      (await trackOrder(userVeg, order.id, { now: at(ORDER_STAGE_OFFSETS_SECONDS.OUT_FOR_DELIVERY) })).status,
      "OUT_FOR_DELIVERY"
    );

    // Cannot cancel at or after OUT_FOR_DELIVERY
    await expectCommerceError(
      () => cancelOrder(userVeg, order.id, { now: at(ORDER_STAGE_OFFSETS_SECONDS.OUT_FOR_DELIVERY) }),
      "ORDER_NOT_CANCELLABLE"
    );

    assert.equal(
      (await trackOrder(userVeg, order.id, { now: at(ORDER_STAGE_OFFSETS_SECONDS.DELIVERED) })).status,
      "DELIVERED"
    );

    // 10. Cancel before OUT_FOR_DELIVERY works
    const dishToBuy = secondSafeVegDish ?? safeVegDish;
    await addToCart(userVeg, dishToBuy.id, 1, { now: OPEN_DAY_TIME });
    const cancelPreview = await previewOrder(userVeg, { now: OPEN_DAY_TIME });
    const cancelableOrder = await placeOrder(
      userVeg,
      { confirmationId: cancelPreview.confirmationId },
      { now: OPEN_DAY_TIME }
    );
    const cancelled = await cancelOrder(userVeg, cancelableOrder.id, { now: at(10) });
    assert.equal(cancelled.status, "CANCELLED");

    // 11. High-value (> ₹2,000) requires second explicit confirmation
    const highValueQty = Math.min(20, Math.floor(2000 / parseFloat(String(safeVegDish.price))) + 1);
    assert.ok(highValueQty * parseFloat(String(safeVegDish.price)) > 2000);

    await addToCart(userVeg, safeVegDish.id, highValueQty, { now: OPEN_DAY_TIME });
    const hvPreview = await previewOrder(userVeg, { now: OPEN_DAY_TIME });
    assert.equal(hvPreview.highValue, true);
    assert.equal(hvPreview.requiresSecondConfirmation, true);

    await expectCommerceError(
      () => placeOrder(userVeg, { confirmationId: hvPreview.confirmationId }, { now: OPEN_DAY_TIME }),
      "HIGH_VALUE_CONFIRMATION_REQUIRED"
    );

    // Confirmation is still valid; retry with confirmHighValue: true succeeds
    const hvOrder = await placeOrder(
      userVeg,
      { confirmationId: hvPreview.confirmationId, confirmHighValue: true },
      { now: OPEN_DAY_TIME }
    );
    assert.ok(hvOrder.total > 2000);
    assert.equal(hvOrder.status, "PLACED");

    // Clean up cart remove test
    await addToCart(userVeg, safeVegDish.id, 1, { now: OPEN_DAY_TIME });
    const afterRemove = await removeCartItem(userVeg, safeVegDish.id, { now: OPEN_DAY_TIME });
    assert.equal(afterRemove.itemCount, 0);

    // UserOther's cart is completely isolated (still empty)
    const otherCart = await viewCart(userOther, { now: OPEN_DAY_TIME });
    assert.equal(otherCart.itemCount, 0);
  });
});
