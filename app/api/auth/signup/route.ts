/**
 * POST /api/auth/signup
 * 
 * Create a new user account.
 * Body: { email, password }
 * Returns: { success: true, userId: "..." } or error
 */

import { NextRequest, NextResponse } from "next/server";
import { db, users } from "@/db";
import { eq } from "drizzle-orm";
import { hashPasswordSecure } from "@/lib/auth";
import { getClientIP, checkRateLimit } from "@/lib/rate-limit";
import { randomBytes } from "crypto";

const SIGNUP_RATE_LIMIT = {
  maxRequests: 10,
  windowSeconds: 900, // 15 minutes
  keyPrefix: "signup",
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch((err) => {
      console.error("JSON parse error:", err);
      throw new Error(`Invalid JSON: ${err.message}`);
    });

    const { email, password } = body;

    // Validate input
    if (!email || typeof email !== "string") {
      return NextResponse.json(
        { error: "email is required" },
        { status: 400 }
      );
    }

    if (!password || typeof password !== "string") {
      return NextResponse.json(
        { error: "password is required" },
        { status: 400 }
      );
    }

    // Normalize email: trim and lowercase
    const normalizedEmail = email.trim().toLowerCase();

    // Basic email validation
    if (!normalizedEmail.includes("@")) {
      return NextResponse.json(
        { error: "Invalid email address" },
        { status: 400 }
      );
    }

    // Password validation: at least 8 characters
    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters" },
        { status: 400 }
      );
    }

    // Rate limit by IP and email
    const ip = getClientIP(req);
    const ipCheck = await checkRateLimit(ip, SIGNUP_RATE_LIMIT);
    if (!ipCheck.allowed) {
      return NextResponse.json(
        { error: "Too many signup attempts. Please try again later." },
        { status: 429 }
      );
    }

    const emailCheck = await checkRateLimit(normalizedEmail, SIGNUP_RATE_LIMIT);
    if (!emailCheck.allowed) {
      return NextResponse.json(
        { error: "Too many signup attempts for this email. Please try again later." },
        { status: 429 }
      );
    }

    // Check if email already exists
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existing && existing.length > 0) {
      return NextResponse.json(
        { error: "Email already registered" },
        { status: 400 }
      );
    }

    // Hash password
    const passwordHash = hashPasswordSecure(password);

    // Create user with default profile
    const userId = `user_${randomBytes(12).toString("hex")}`;
    const newUser = await db
      .insert(users)
      .values({
        id: userId,
        email: normalizedEmail,
        passwordHash,
        diet: "veg",
        allergens: [],
        budget: "500",
      })
      .returning();

    return NextResponse.json(
      {
        success: true,
        userId: newUser[0].id,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("Signup error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
