/**
 * PATCH  /api/cart/items/[dishId]  - Update item quantity (0 removes it)
 * DELETE /api/cart/items/[dishId]  - Remove item from cart
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { updateCartItem, removeCartItem } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ dishId: string }> }
) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const { dishId } = await context.params;
    const body = await req.json();
    const cart = await updateCartItem(user, dishId, body.quantity);
    return NextResponse.json(cart);
  } catch (err) {
    return handleCommerceError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ dishId: string }> }
) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const { dishId } = await context.params;
    const cart = await removeCartItem(user, dishId);
    return NextResponse.json(cart);
  } catch (err) {
    return handleCommerceError(err);
  }
}
