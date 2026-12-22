/**
 * GET /api/orders/[id]
 *
 * Track an order belonging to the logged-in user.
 * Progresses status deterministically from placedAt timestamp.
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { trackOrder } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const order = await trackOrder(user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleCommerceError(err);
  }
}
