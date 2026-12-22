/**
 * scripts/verify-schema.ts
 * 
 * Verify that all tables, enums, and indexes were created correctly.
 * Run: npx tsx scripts/verify-schema.ts
 */

import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { sql } from "drizzle-orm";

config({ path: ".env.local" });

async function main() {
  const neonSql = neon(process.env.DATABASE_URL!);
  const db = drizzle(neonSql);

  console.log("📋 Schema Verification\n");

  // ---- Tables -----
  const tables = await neonSql`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
    ORDER BY table_name
  `;
  
  console.log("Tables created:");
  const expectedTables = [
    "restaurants",
    "dishes",
    "users",
    "api_tokens",
    "carts",
    "cart_items",
    "confirmations",
    "orders",
    "order_items",
  ];
  
  (tables as Array<{ table_name: string }>).forEach((t) => {
    const exists = expectedTables.includes(t.table_name);
    console.log(`  ${exists ? "✓" : "✗"} ${t.table_name}`);
  });

  // ---- Enums -----
  const enums = await neonSql`
    SELECT typname 
    FROM pg_type 
    WHERE typtype = 'e' 
    ORDER BY typname
  `;
  
  console.log("\nEnums created:");
  const expectedEnums = [
    "diet",
    "order_status",
    "veg_type",
  ];
  
  (enums as Array<{ typname: string }>).forEach((e) => {
    const exists = expectedEnums.includes(e.typname);
    console.log(`  ${exists ? "✓" : "✗"} ${e.typname}`);
  });

  // ---- Sample rows -----
  console.log("\nData counts:");
  const rcounts = await neonSql`SELECT COUNT(*) as count FROM restaurants`;
  const dcounts = await neonSql`SELECT COUNT(*) as count FROM dishes`;
  
  const rCount = (rcounts as Array<{ count: string }>)[0];
  const dCount = (dcounts as Array<{ count: string }>)[0];
  
  console.log(`  restaurants: ${rCount.count} / 120`);
  console.log(`  dishes:      ${dCount.count} / 3000`);

  if (tables.length === expectedTables.length && parseInt(rCount.count) === 120 && parseInt(dCount.count) === 3000) {
    console.log("\n✅ Schema verification passed!");
  } else {
    console.log("\n⚠️  Some tables or data are missing.");
  }
}

main().catch(console.error);
