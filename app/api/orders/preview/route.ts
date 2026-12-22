/**
 * POST /api/orders/preview
 *
 * Previews the logged-in user's cart and issues a single-use, expiring
 * confirmationId bound to the user and exact cart state.
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { previewOrder } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/api-error";

export async function POST(req: NextRequest) {
  const { user, error } = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: error || "Not authenticated" }, { status: 401 });
  }

  try {
    const preview = await previewOrder(user);
    return NextResponse.json(preview);
  } catch (err) {
    return handleCommerceError(err);
  }
}
