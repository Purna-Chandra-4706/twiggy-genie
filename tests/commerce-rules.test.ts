import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateDistanceKm,
  calculateDeliveryEta,
  estimateTravelMinutes,
  getIstMinutesSinceMidnight,
  isWithinOpenHoursIST,
  isRestaurantOpenNow,
  isDishAllowedForDiet,
  getAllergenConflicts,
  validateDishForUser,
  computeCartHash,
  computeSimulatedOrderStatus,
  canCancelOrder,
  ORDER_STAGE_OFFSETS_SECONDS,
} from "../lib/commerce-rules";

describe("Distance & ETA calculations", () => {
  it("computes haversine distance accurately", () => {
    const d = calculateDistanceKm(12.9716, 77.5946, 13.04221, 77.61355);
    assert.ok(d > 7 && d < 9, `Expected ~8.1 km, got ${d}`);
  });

  it("enforces minimum 5 min travel time", () => {
    assert.equal(estimateTravelMinutes(0), 5);
    assert.equal(estimateTravelMinutes(0.5), 5);
    assert.equal(estimateTravelMinutes(4), 12);
  });

  it("computes delivery ETA = prepMinutes + distance travel time", () => {
    const res = calculateDeliveryEta(15, 12.9716, 77.5946, 13.04221, 77.61355);
    assert.ok(res.distanceKm !== null);
    assert.equal(res.etaMinutes, 15 + res.travelMinutes);
  });

  it("falls back to default travel minutes when user coords are null", () => {
    const res = calculateDeliveryEta(12, null, null, 13.04221, 77.61355);
    assert.equal(res.distanceKm, null);
    assert.equal(res.travelMinutes, 15);
    assert.equal(res.etaMinutes, 27);
  });
});

describe("Open hours in IST", () => {
  it("converts UTC to IST minutes correctly", () => {
    // 06:30 UTC = 12:00 IST (720 mins)
    const utc = new Date("2026-12-22T06:30:00Z");
    assert.equal(getIstMinutesSinceMidnight(utc), 12 * 60);
  });

  it("handles same-day hours (10:00-23:00 IST)", () => {
    // 04:29 UTC = 09:59 IST -> closed
    assert.equal(
      isWithinOpenHoursIST("10:00-23:00", new Date("2026-12-22T04:29:00Z")),
      false
    );
    // 04:30 UTC = 10:00 IST -> open
    assert.equal(
      isWithinOpenHoursIST("10:00-23:00", new Date("2026-12-22T04:30:00Z")),
      true
    );
    // 17:30 UTC = 23:00 IST -> closed
    assert.equal(
      isWithinOpenHoursIST("10:00-23:00", new Date("2026-12-22T17:30:00Z")),
      false
    );
  });

  it("handles overnight hours (18:00-02:00 IST)", () => {
    // 12:00 UTC = 17:30 IST -> closed
    assert.equal(
      isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-22T12:00:00Z")),
      false
    );
    // 14:30 UTC = 20:00 IST -> open
    assert.equal(
      isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-22T14:30:00Z")),
      true
    );
    // 19:30 UTC = 01:00 IST next day -> open
    assert.equal(
      isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-22T19:30:00Z")),
      true
    );
    // 20:30 UTC = 02:00 IST next day -> closed
    assert.equal(
      isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-22T20:30:00Z")),
      false
    );
  });

  it("rejects restaurant when isOpen is false even inside open hours", () => {
    const res = isRestaurantOpenNow(
      { isOpen: false, openHours: "10:00-23:00" },
      new Date("2026-12-22T08:00:00Z") // 13:30 IST
    );
    assert.equal(res.open, false);
  });
});

describe("Diet & allergen guardrails", () => {
  it("enforces veg diet strictly", () => {
    assert.equal(isDishAllowedForDiet("veg", { vegType: "veg", jainFriendly: false }), true);
    assert.equal(isDishAllowedForDiet("veg", { vegType: "egg", jainFriendly: false }), false);
    assert.equal(isDishAllowedForDiet("veg", { vegType: "nonveg", jainFriendly: false }), false);
  });

  it("enforces jain = veg + jain_friendly", () => {
    assert.equal(isDishAllowedForDiet("jain", { vegType: "veg", jainFriendly: true }), true);
    assert.equal(isDishAllowedForDiet("jain", { vegType: "veg", jainFriendly: false }), false);
    assert.equal(isDishAllowedForDiet("jain", { vegType: "egg", jainFriendly: true }), false);
    assert.equal(isDishAllowedForDiet("jain", { vegType: "nonveg", jainFriendly: true }), false);
  });

  it("enforces eggetarian = veg or egg", () => {
    assert.equal(isDishAllowedForDiet("eggetarian", { vegType: "veg", jainFriendly: false }), true);
    assert.equal(isDishAllowedForDiet("eggetarian", { vegType: "egg", jainFriendly: false }), true);
    assert.equal(isDishAllowedForDiet("eggetarian", { vegType: "nonveg", jainFriendly: false }), false);
  });

  it("allows all dishes for nonveg", () => {
    assert.equal(isDishAllowedForDiet("nonveg", { vegType: "veg", jainFriendly: false }), true);
    assert.equal(isDishAllowedForDiet("nonveg", { vegType: "egg", jainFriendly: false }), true);
    assert.equal(isDishAllowedForDiet("nonveg", { vegType: "nonveg", jainFriendly: false }), true);
  });

  it("fails closed on unknown diet value", () => {
    assert.equal(isDishAllowedForDiet("mystery", { vegType: "veg", jainFriendly: true }), false);
  });

  it("detects allergen conflicts case-insensitively", () => {
    const conflicts = getAllergenConflicts(["Peanut", "dairy"], ["gluten", "PEANUT", "Dairy"]);
    assert.deepEqual(conflicts, ["peanut", "dairy"]);
  });

  it("blocks allergen conflict before diet violation in validateDishForUser", () => {
    const res = validateDishForUser(
      { diet: "veg", allergens: ["peanut"] },
      { name: "Peanut Chicken", vegType: "nonveg", jainFriendly: false, allergens: ["peanut"] }
    );
    assert.equal(res.allowed, false);
    assert.equal(res.code, "ALLERGEN_CONFLICT");
  });
});

describe("Cart hash", () => {
  it("is deterministic regardless of item order", () => {
    const h1 = computeCartHash("R001", [
      { dishId: "D0002", quantity: 1, unitPrice: 200 },
      { dishId: "D0001", quantity: 2, unitPrice: 150 },
    ]);
    const h2 = computeCartHash("R001", [
      { dishId: "D0001", quantity: 2, unitPrice: 150 },
      { dishId: "D0002", quantity: 1, unitPrice: 200 },
    ]);
    assert.equal(h1, h2);
  });

  it("changes when quantity, price, dishId, or restaurantId changes", () => {
    const base = computeCartHash("R001", [{ dishId: "D0001", quantity: 1, unitPrice: 150 }]);
    assert.notEqual(base, computeCartHash("R002", [{ dishId: "D0001", quantity: 1, unitPrice: 150 }]));
    assert.notEqual(base, computeCartHash("R001", [{ dishId: "D0001", quantity: 2, unitPrice: 150 }]));
    assert.notEqual(base, computeCartHash("R001", [{ dishId: "D0001", quantity: 1, unitPrice: 160 }]));
    assert.notEqual(base, computeCartHash("R001", [{ dishId: "D0002", quantity: 1, unitPrice: 150 }]));
  });
});

describe("Order lifecycle simulator & cancellation", () => {
  const placedAt = new Date("2026-12-22T10:00:00Z");

  it("progresses through PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED", () => {
    const at = (seconds: number) => new Date(placedAt.getTime() + seconds * 1000);

    assert.equal(computeSimulatedOrderStatus(placedAt, "PLACED", at(0)), "PLACED");
    assert.equal(
      computeSimulatedOrderStatus(placedAt, "PLACED", at(ORDER_STAGE_OFFSETS_SECONDS.ACCEPTED)),
      "ACCEPTED"
    );
    assert.equal(
      computeSimulatedOrderStatus(placedAt, "PLACED", at(ORDER_STAGE_OFFSETS_SECONDS.PREPARING)),
      "PREPARING"
    );
    assert.equal(
      computeSimulatedOrderStatus(placedAt, "PLACED", at(ORDER_STAGE_OFFSETS_SECONDS.OUT_FOR_DELIVERY)),
      "OUT_FOR_DELIVERY"
    );
    assert.equal(
      computeSimulatedOrderStatus(placedAt, "PLACED", at(ORDER_STAGE_OFFSETS_SECONDS.DELIVERED)),
      "DELIVERED"
    );
  });

  it("keeps CANCELLED orders as CANCELLED regardless of time elapsed", () => {
    const later = new Date(placedAt.getTime() + 60 * 60 * 1000);
    assert.equal(computeSimulatedOrderStatus(placedAt, "CANCELLED", later), "CANCELLED");
  });

  it("allows cancellation only before OUT_FOR_DELIVERY", () => {
    assert.equal(canCancelOrder("PLACED"), true);
    assert.equal(canCancelOrder("ACCEPTED"), true);
    assert.equal(canCancelOrder("PREPARING"), true);
    assert.equal(canCancelOrder("OUT_FOR_DELIVERY"), false);
    assert.equal(canCancelOrder("DELIVERED"), false);
    assert.equal(canCancelOrder("CANCELLED"), false);
  });
});
