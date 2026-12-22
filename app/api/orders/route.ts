/**
 * GET  /api/orders  - List the logged-in user's orders
 * POST /api/orders  - Place an order using a valid confirmationId
 *                     Body: { confirmationId, confirmHighValue? }
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { listOrders, placeOrder } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function GET(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const orders = await listOrders(user);
    return NextResponse.json({ orders });
  } catch (err) {
    return handleCommerceError(err);
  }
}

export async function POST(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const confirmationId = body.confirmationId ?? body.confirmation_id;
    const confirmHighValue =
      body.confirmHighValue ?? body.confirm_high_value ?? false;

    const order = await placeOrder(user, {
      confirmationId,
      confirmHighValue: confirmHighValue === true,
    });
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleCommerceError(err);
  }
}
