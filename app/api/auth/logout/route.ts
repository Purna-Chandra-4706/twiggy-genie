/**
 * POST /api/auth/logout
 * 
 * Clear the session cookie.
 */

import { NextRequest, NextResponse } from "next/server";

export async function POST(_req: NextRequest) {
  const response = NextResponse.json({ success: true });
  
  response.cookies.set({
    name: "session",
    value: "",
    httpOnly: true,
    maxAge: 0, // Expire immediately
  });

  return response;
}
