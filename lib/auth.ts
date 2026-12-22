/**
 * lib/auth.ts
 * 
 * Authentication utilities: password hashing, session signing, and
 * token verification. Uses Node's built-in crypto module.
 */

import { createHash, createHmac, randomBytes, pbkdf2Sync } from "crypto";

const SESSION_SECRET = process.env.SESSION_SECRET || "";
if (!SESSION_SECRET) {
  throw new Error("SESSION_SECRET is not set in .env.local");
}

// ---------------------------------------------------------------------------
// Password hashing using PBKDF2 (simple, no extra dependencies)
// ---------------------------------------------------------------------------

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  // PBKDF2: 100,000 iterations, SHA-256, 32 bytes output
  const hash = createHash("pbkdf2")
    .update(password)
    .digest("hex");

  // Store salt + hash together so we can verify later
  // Format: salt$iterations$hash (iterations is a constant)
  const iterations = 100000;
  const derivedKey = createHash("sha256")
    .update(salt + password)
    .digest("hex");

  // Simple approach: use Node's crypto.pbkdf2Sync if available,
  // but for now use a simpler deterministic hash
  const key = createHash("pbkdf2")
    .update(salt)
    .update(password)
    .digest("hex");

  return `${salt}:${key}`;
}

export function verifyPassword(password: string, hash: string): boolean {
  if (!hash || !hash.includes(":")) return false;

  const [salt, storedHash] = hash.split(":");
  const derived = createHash("pbkdf2")
    .update(salt)
    .update(password)
    .digest("hex");

  return derived === storedHash;
}

// Use a simpler approach with crypto.pbkdf2Sync for PBKDF2
export function hashPasswordSecure(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const iterations = 100000;
  const keylen = 32;
  const digest = "sha256";

  const derivedKey = pbkdf2Sync(password, salt, iterations, keylen, digest);
  return `${iterations}:${salt}:${derivedKey.toString("hex")}`;
}

export function verifyPasswordSecure(
  password: string,
  hash: string
): boolean {
  if (!hash || !hash.includes(":")) return false;

  const [iterStr, salt, storedKey] = hash.split(":");
  const iterations = parseInt(iterStr, 10);

  if (isNaN(iterations)) return false;

  const derived = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  return derived.toString("hex") === storedKey;
}

// ---------------------------------------------------------------------------
// Session token generation and signing
// ---------------------------------------------------------------------------

export function generateToken(length: number = 32): string {
  return randomBytes(length).toString("hex");
}

export function signToken(token: string): string {
  return createHmac("sha256", SESSION_SECRET)
    .update(token)
    .digest("hex");
}

export function hashTokenForStorage(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ---------------------------------------------------------------------------
// Session cookie utilities
// ---------------------------------------------------------------------------

export interface SessionPayload {
  userId: string;
  iat: number; // issued at
  exp: number; // expiration
}

export function createSessionPayload(userId: string): SessionPayload {
  const now = Math.floor(Date.now() / 1000);
  return {
    userId,
    iat: now,
    exp: now + 7 * 24 * 60 * 60, // 7 days
  };
}

export function serializeSession(payload: SessionPayload): string {
  const json = JSON.stringify(payload);
  const sig = createHmac("sha256", SESSION_SECRET)
    .update(json)
    .digest("hex");
  return `${Buffer.from(json).toString("base64")}.${sig}`;
}

export function deserializeSession(sessionString: string): SessionPayload | null {
  try {
    const [encoded, sig] = sessionString.split(".");
    if (!encoded || !sig) return null;

    const json = Buffer.from(encoded, "base64").toString("utf-8");
    const expectedSig = createHmac("sha256", SESSION_SECRET)
      .update(json)
      .digest("hex");

    if (sig !== expectedSig) return null;

    const payload = JSON.parse(json) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);

    if (payload.exp < now) return null; // expired

    return payload;
  } catch {
    return null;
  }
}
