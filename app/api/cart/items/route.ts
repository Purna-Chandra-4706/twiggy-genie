/**
 * POST /api/cart/items
 *
 * Add a dish to the logged-in user's cart.
 * Body: { dishId, quantity? } (quantity defaults to 1)
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { addToCart } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function POST(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const dishId = body.dishId ?? body.dish_id;
    const quantity = body.quantity ?? 1;

    const cart = await addToCart(user, dishId, quantity);
    return NextResponse.json(cart, { status: 201 });
  } catch (err) {
    return handleCommerceError(err);
  }
}
