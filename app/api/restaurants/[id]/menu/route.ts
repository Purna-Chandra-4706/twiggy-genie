/**
 * GET /api/restaurants/[id]/menu
 *
 * Returns a restaurant's menu annotated with safety flags for the logged-in user.
 * Optional query param: includeUnsafe=false to hide blocked dishes.
 */

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/get-auth-user";
import { getMenu } from "@/lib/commerce";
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
    const { searchParams } = new URL(req.url);
    const includeUnsafe = searchParams.get("includeUnsafe") !== "false";

    const result = await getMenu(user, id, { includeUnsafe });
    return NextResponse.json(result);
  } catch (err) {
    return handleCommerceError(err);
  }
}
