import { config } from "dotenv";
import type { Config } from "drizzle-kit";

// drizzle-kit doesn't load Next.js env files automatically
config({ path: ".env.local" });

export default {
  schema: "./db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    // Use the direct (non-pooled) URL for migrations so drizzle-kit can open
    // a persistent TCP connection. Falls back to DATABASE_URL if not set.
    url: (process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL)!,
  },
} satisfies Config;
