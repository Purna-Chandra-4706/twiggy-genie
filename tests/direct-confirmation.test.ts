/**
 * tests/direct-confirmation.test.ts
 *
 * End-to-end DB tests for deterministic server-side preview -> "yes" -> place_order.
 * Runs against Neon Postgres (requires DATABASE_URL in .env.local).
 *
 * Covers:
 *  1. preview -> "yes" places exactly ONE order with order ID, status, and ETA
 *  2. second "yes" after success never creates another order
 *  3. "no" and change requests do not place an order
 *  4. > ₹2,000: first "yes" shows high-value warning; second "yes" places once
 *  5. expired confirmation issues a new preview and explains why
 *  6. changed cart issues a new preview and explains why
 *  7. invalidated confirmation (e.g. address change) issues a new preview and explains why
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, users, restaurants, dishes, orders, confirmations } from "@/db";
import type { AuthenticatedUser } from "@/lib/get-user-from-token";
import { addToCart, previewOrder } from "@/lib/commerce";
import { tryDirectServerConfirmation } from "@/lib/pending-confirmation";
import { invalidateUserConfirmations } from "@/lib/addresses";

const OPEN_DAY_TIME = new Date("2026-12-22T07:30:00Z"); // 13:00 IST

async function makeTempUser(): Promise<AuthenticatedUser> {
  const id = `dconf_${randomBytes(8).toString("hex")}`;
  await db.insert(users).values({
    id,
    diet: "nonveg",
    allergens: [],
    city: "Bengaluru",
    lat: "12.9716",
    lng: "77.5946",
    budget: "5000",
    address: "100 Feet Road, Indiranagar, Bengaluru 560038",
  });
  return {
    id,
    email: null,
    address: "100 Feet Road, Indiranagar, Bengaluru 560038",
    city: "Bengaluru",
    lat: "12.9716",
    lng: "77.5946",
    diet: "nonveg",
    allergens: [],
    budget: "5000",
  };
}

async function cleanupUser(userId: string) {
  await db.delete(orders).where(eq(orders.userId, userId)).catch(() => {});
  await db.delete(confirmations).where(eq(confirmations.userId, userId)).catch(() => {});
  await db.delete(users).where(eq(users.id, userId)).catch(() => {});
}

async function findSafeDish() {
  const openRests = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.isOpen, true));
  const dayRest = openRests.find((r) => r.openHours === "10:00-23:00");
  assert.ok(dayRest, "Need an open 10:00-23:00 restaurant");
  const restDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, dayRest.id));
  const dish = restDishes.find((d) => parseFloat(String(d.price)) >= 150 && parseFloat(String(d.price)) <= 500);
  const dish2 = restDishes.find((d) => d.id !== dish?.id);
  assert.ok(dish && dish2, "Need two dishes from the same restaurant");
  return { dish, dish2 };
}

describe("Direct server-side confirmation flow (E2E DB)", () => {
  it("handles preview -> yes once, blocks second yes, no/change, >2000 2-step, expiry, cart change, and address invalidation", async () => {
    const { dish, dish2 } = await findSafeDish();
    const u1 = await makeTempUser();
    const u2 = await makeTempUser();

    try {
      // 1. Add item -> preview -> "yes" -> exactly ONE order in DB
      await addToCart(u1, dish.id, 1, { now: OPEN_DAY_TIME });
      const prev1 = await previewOrder(u1, { now: OPEN_DAY_TIME });
      const previewMsg = `Here is your order preview from **${prev1.restaurant.name}**: Total ₹${prev1.total}. Reply **yes** to place this order.`;

      // 3a. "no" must NOT place order
      const noRes = await tryDirectServerConfirmation(
        u1,
        [
          { role: "user", content: "preview order" },
          { role: "assistant", content: previewMsg },
          { role: "user", content: "no" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(noRes.handled, false);

      // 3b. change request must NOT place order
      const changeRes = await tryDirectServerConfirmation(
        u1,
        [
          { role: "user", content: "preview order" },
          { role: "assistant", content: previewMsg },
          { role: "user", content: "ok, but change it to 2" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(changeRes.handled, false);

      // Confirm 0 orders so far
      let dbOrders = await db.select().from(orders).where(eq(orders.userId, u1.id));
      assert.equal(dbOrders.length, 0);

      // 1. Valid "yes" places order directly on server
      const yesRes = await tryDirectServerConfirmation(
        u1,
        [
          { role: "user", content: "preview order" },
          { role: "assistant", content: previewMsg },
          { role: "user", content: "yes" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(yesRes.handled, true);
      if (yesRes.handled) {
        assert.ok(
          yesRes.order && typeof yesRes.order === "object" && "id" in yesRes.order &&
            String((yesRes.order as { id: unknown }).id).startsWith("ord_")
        );
        assert.doesNotMatch(yesRes.reply, /ord_/);
        assert.match(yesRes.reply, /PLACED/);
        assert.match(yesRes.reply, /ETA/i);
        assert.equal(yesRes.toolCalls[0]?.name, "place_order");
        assert.equal(yesRes.toolCalls[0]?.ok, true);
      }
      dbOrders = await db.select().from(orders).where(eq(orders.userId, u1.id));
      assert.equal(dbOrders.length, 1, "Expected exactly 1 order after yes");

      // 2. Second "yes" after success must NOT create another order
      const secondYesAfterReceipt = await tryDirectServerConfirmation(
        u1,
        [
          { role: "user", content: "preview order" },
          { role: "assistant", content: previewMsg },
          { role: "user", content: "yes" },
          { role: "assistant", content: yesRes.handled ? yesRes.reply : "" },
          { role: "user", content: "yes" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(secondYesAfterReceipt.handled, false);
      dbOrders = await db.select().from(orders).where(eq(orders.userId, u1.id));
      assert.equal(dbOrders.length, 1, "Second yes must NOT create a second order");

      // 5. Expired confirmation -> issues new preview and explains why
      await addToCart(u1, dish.id, 1, { now: OPEN_DAY_TIME });
      await previewOrder(u1, { now: OPEN_DAY_TIME });
      const futureNow = new Date(OPEN_DAY_TIME.getTime() + 20 * 60 * 1000);
      const expiredRes = await tryDirectServerConfirmation(
        u1,
        [
          { role: "user", content: "preview" },
          { role: "assistant", content: previewMsg },
          { role: "user", content: "yes" },
        ],
        { now: futureNow }
      );
      assert.equal(expiredRes.handled, true);
      if (expiredRes.handled) {
        assert.match(expiredRes.reply, /expired/i);
        assert.ok(expiredRes.preview, "Expected fresh preview on expiry");
      }
      dbOrders = await db.select().from(orders).where(eq(orders.userId, u1.id));
      assert.equal(dbOrders.length, 1, "Expired preview must NOT place order");

      // 6. Cart changed after preview -> issues new preview and explains why
      await addToCart(u1, dish2.id, 1, { now: OPEN_DAY_TIME });
      const changedRes = await tryDirectServerConfirmation(
        u1,
        [
          { role: "user", content: "preview" },
          { role: "assistant", content: previewMsg },
          { role: "user", content: "yes" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(changedRes.handled, true);
      if (changedRes.handled) {
        assert.match(changedRes.reply, /cart changed/i);
        assert.ok(changedRes.preview, "Expected fresh preview on cart change");
      }
      dbOrders = await db.select().from(orders).where(eq(orders.userId, u1.id));
      assert.equal(dbOrders.length, 1, "Changed cart must NOT place order");

      // 7. Address invalidated confirmation -> issues new preview and explains why
      await invalidateUserConfirmations(u1.id);
      const invalidatedRes = await tryDirectServerConfirmation(
        u1,
        [
          { role: "user", content: "preview" },
          { role: "assistant", content: previewMsg },
          { role: "user", content: "yes" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(invalidatedRes.handled, true);
      if (invalidatedRes.handled) {
        assert.match(invalidatedRes.reply, /no longer valid/i);
        assert.ok(invalidatedRes.preview, "Expected fresh preview on invalidation");
      }
      dbOrders = await db.select().from(orders).where(eq(orders.userId, u1.id));
      assert.equal(dbOrders.length, 1, "Invalidated confirmation must NOT place order");

      // 4. High-value order (> ₹2,000): first yes warns; second yes places once
      const qtyForOver2k = Math.min(20, Math.ceil(2200 / parseFloat(String(dish.price))));
      await addToCart(u2, dish.id, qtyForOver2k, { now: OPEN_DAY_TIME });
      const hvPrev = await previewOrder(u2, { now: OPEN_DAY_TIME });
      assert.equal(hvPrev.highValue, true, "Expected high-value preview > ₹2,000");

      const hvPreviewMsg = `Order preview from **${hvPrev.restaurant.name}**: Total ₹${hvPrev.total} (above ₹2,000). Reply **yes** to confirm.`;

      // First "yes" -> warning only, 0 orders in DB
      const hvFirstYes = await tryDirectServerConfirmation(
        u2,
        [
          { role: "user", content: "order bulk" },
          { role: "assistant", content: hvPreviewMsg },
          { role: "user", content: "yes" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(hvFirstYes.handled, true);
      if (hvFirstYes.handled) {
        assert.match(hvFirstYes.reply, /second time|above/i);
      }
      let hvOrders = await db.select().from(orders).where(eq(orders.userId, u2.id));
      assert.equal(hvOrders.length, 0, "First yes on > ₹2,000 must NOT place order");

      // Second "yes" -> places order once
      const hvSecondYes = await tryDirectServerConfirmation(
        u2,
        [
          { role: "user", content: "order bulk" },
          { role: "assistant", content: hvPreviewMsg },
          { role: "user", content: "yes" },
          { role: "assistant", content: hvFirstYes.handled ? hvFirstYes.reply : "" },
          { role: "user", content: "yes" },
        ],
        { now: OPEN_DAY_TIME }
      );
      assert.equal(hvSecondYes.handled, true);
      if (hvSecondYes.handled) {
        assert.doesNotMatch(hvSecondYes.reply, /ord_/);
        assert.match(hvSecondYes.reply, /PLACED/);
      }
      hvOrders = await db.select().from(orders).where(eq(orders.userId, u2.id));
      assert.equal(hvOrders.length, 1, "Second yes on > ₹2,000 must place exactly 1 order");
    } finally {
      await cleanupUser(u1.id);
      await cleanupUser(u2.id);
    }
  });
});
