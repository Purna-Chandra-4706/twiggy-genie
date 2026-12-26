/**
 * GET /api/orders/usual
 *
 * Returns the authenticated user's most frequently ordered non-cancelled
 * restaurant & dishes ("your usual from ...?") for G2 preference memory.
 * Strictly scoped to the authenticated user.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db, orders, orderItems, restaurants, dishes } from "@/db";
import { getAuthenticatedUser } from "@/lib/get-auth-user";

export async function GET(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  const pastOrders = await db
    .select({
      id: orders.id,
      restaurantId: orders.restaurantId,
      restaurantName: restaurants.name,
      placedAt: orders.placedAt,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.userId, user.id), ne(orders.status, "CANCELLED")))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  if (pastOrders.length === 0) {
    return NextResponse.json({ usual: null });
  }

  // Pick the most frequent restaurant (ties break to most recent since ordered desc)
  const restCounts = new Map<string, { name: string; count: number; orderIds: string[] }>();
  for (const o of pastOrders) {
    const existing = restCounts.get(o.restaurantId);
    if (existing) {
      existing.count += 1;
      existing.orderIds.push(o.id);
    } else {
      restCounts.set(o.restaurantId, {
        name: o.restaurantName,
        count: 1,
        orderIds: [o.id],
      });
    }
  }

  let topRestId = pastOrders[0].restaurantId;
  let topRest = restCounts.get(topRestId)!;
  for (const [restId, info] of restCounts.entries()) {
    if (info.count > topRest.count) {
      topRestId = restId;
      topRest = info;
    }
  }

  const items = await db
    .select({
      dishId: orderItems.dishId,
      quantity: orderItems.quantity,
      name: dishes.name,
    })
    .from(orderItems)
    .innerJoin(dishes, eq(orderItems.dishId, dishes.id))
    .where(inArray(orderItems.orderId, topRest.orderIds));

  // Count how many times each dish appeared; keep top 3
  const dishCounts = new Map<string, { dishId: string; name: string; count: number; quantity: number }>();
  for (const item of items) {
    const existing = dishCounts.get(item.dishId);
    if (existing) {
      existing.count += 1;
    } else {
      dishCounts.set(item.dishId, {
        dishId: item.dishId,
        name: item.name,
        count: 1,
        quantity: item.quantity,
      });
    }
  }

  const topItems = [...dishCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map(({ dishId, name, quantity }) => ({ dishId, name, quantity }));

  return NextResponse.json({
    usual: {
      restaurantId: topRestId,
      restaurantName: topRest.name,
      orderCount: topRest.count,
      items: topItems,
    },
  });
}
