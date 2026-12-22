/**
 * GET /api/cart
 *
 * View the logged-in user's cart.
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { viewCart } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function GET(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const cart = await viewCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleCommerceError(err);
  }
}
