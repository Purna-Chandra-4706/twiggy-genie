/**
 * POST /api/orders/[id]/cancel
 *
 * Cancel an order belonging to the logged-in user.
 * Only allowed before OUT_FOR_DELIVERY (PLACED, ACCEPTED, PREPARING).
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { cancelOrder } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const result = await cancelOrder(user, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleCommerceError(err);
  }
}
