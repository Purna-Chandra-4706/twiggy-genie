/**
 * lib/rate-limit.ts
 * 
 * Database-backed rate limiting for serverless (Vercel/Neon).
 * Uses the rate_limits table to track attempts across requests.
 */

import { db, rateLimits } from "@/db";
import { eq, and, gt, lte, desc } from "drizzle-orm";
import { randomBytes } from "crypto";

export interface RateLimitConfig {
  maxRequests: number; // Max attempts in the window
  windowSeconds: number; // Time window (e.g., 3600 for 1 hour)
  keyPrefix: string; // "login", "signup", "eval"
}

export async function checkRateLimit(
  identifier: string, // IP address, email, or combination
  config: RateLimitConfig
): Promise<{ allowed: boolean; remaining: number; resetAt: Date }> {
  const key = `${config.keyPrefix}:${identifier}`;
  const now = new Date();
  const resetAt = new Date(now.getTime() + config.windowSeconds * 1000);

  try {
    // Delete expired records for this key so windows reset cleanly
    await db
      .delete(rateLimits)
      .where(
        and(
          eq(rateLimits.key, key),
          lte(rateLimits.resetAt, now)
        )
      );

    // Find existing active rate limit record
    const existing = await db
      .select()
      .from(rateLimits)
      .where(
        and(
          eq(rateLimits.key, key),
          gt(rateLimits.resetAt, now) // Not yet expired
        )
      )
      .orderBy(desc(rateLimits.resetAt))
      .limit(1);

    if (existing.length === 0) {
      // First request in this window: create new record
      await db.insert(rateLimits).values({
        id: `rl_${randomBytes(12).toString("hex")}`,
        key,
        count: 1,
        resetAt,
      });

      return {
        allowed: true,
        remaining: config.maxRequests - 1,
        resetAt,
      };
    }

    const record = existing[0];
    const newCount = record.count + 1;
    const allowed = newCount <= config.maxRequests;

    // Update count
    await db
      .update(rateLimits)
      .set({ count: newCount })
      .where(eq(rateLimits.id, record.id));

    return {
      allowed,
      remaining: Math.max(0, config.maxRequests - newCount),
      resetAt: record.resetAt,
    };
  } catch (err) {
    // On DB error, allow the request (fail open, don't block user)
    console.error("Rate limit check error:", err);
    return {
      allowed: true,
      remaining: config.maxRequests,
      resetAt: new Date(now.getTime() + config.windowSeconds * 1000),
    };
  }
}

// Extract IP from request headers (works with Vercel & proxies)
export function getClientIP(req: Request): string {
  const headers = req.headers;

  // Try X-Forwarded-For first (set by Vercel & reverse proxies)
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }

  // Fallback to X-Real-IP
  const realIp = headers.get("x-real-ip");
  if (realIp) {
    return realIp;
  }

  // Last resort: direct connection (rarely used in production)
  return "127.0.0.1";
}

// Cleanup: Remove expired rate limit records (call periodically)
export async function cleanupExpiredRateLimits() {
  const now = new Date();
  await db
    .delete(rateLimits)
    .where(lte(rateLimits.resetAt, now));
}
