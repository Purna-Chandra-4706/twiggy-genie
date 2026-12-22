/**
 * POST /api/auth/login
 * 
 * Authenticate a user and set a session cookie.
 * Body: { email, password }
 * Returns: { success: true } and sets httpOnly cookie
 */

import { NextRequest, NextResponse } from "next/server";
import { db, users } from "@/db";
import { eq } from "drizzle-orm";
import { verifyPasswordSecure, createSessionPayload, serializeSession } from "@/lib/auth";
import { getClientIP, checkRateLimit } from "@/lib/rate-limit";

const LOGIN_RATE_LIMIT = {
  maxRequests: 10,
  windowSeconds: 3600, // 1 hour
  keyPrefix: "login",
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { error: "email and password are required" },
        { status: 400 }
      );
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Rate limit by IP
    const ip = getClientIP(req);
    const ipCheck = await checkRateLimit(ip, LOGIN_RATE_LIMIT);
    if (!ipCheck.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts. Please try again later." },
        { status: 429 }
      );
    }

    // Rate limit by email
    const emailCheck = await checkRateLimit(normalizedEmail, LOGIN_RATE_LIMIT);
    if (!emailCheck.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts for this email. Please try again later." },
        { status: 429 }
      );
    }

    // Find user
    const userResults = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!userResults || userResults.length === 0) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 401 }
      );
    }

    const user = userResults[0];

    // Check if user has a password (passwordless users can't log in this way)
    if (!user.passwordHash) {
      return NextResponse.json(
        { error: "This account does not have a password" },
        { status: 401 }
      );
    }

    // Verify password
    if (!verifyPasswordSecure(password, user.passwordHash)) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 401 }
      );
    }

    // Create session
    const sessionPayload = createSessionPayload(user.id);
    const sessionCookie = serializeSession(sessionPayload);

    const response = NextResponse.json({ success: true });

    // Set httpOnly cookie
    response.cookies.set({
      name: "session",
      value: sessionCookie,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60, // 7 days
    });

    return response;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
