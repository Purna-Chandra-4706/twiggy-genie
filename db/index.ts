import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

// DATABASE_URL must be set in .env.local (never committed).
// The neon() helper creates a sql-over-HTTP executor that works in both
// Node.js and edge runtimes without a persistent TCP connection.

const sql = neon(process.env.DATABASE_URL!);

export const db = drizzle(sql, { schema });

export * from "./schema";
