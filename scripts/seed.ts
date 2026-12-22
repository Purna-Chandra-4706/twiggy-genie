/**
 * scripts/seed.ts
 *
 * Seed the database from data/twiggy_genie_v1/restaurants.json
 * and data/twiggy_genie_v1/dishes.json.
 *
 * Safe to rerun: uses INSERT … ON CONFLICT DO NOTHING.
 * Uses batches of 100 rows to stay within Neon's HTTP payload limits.
 *
 * Run:
 *   npx tsx scripts/seed.ts
 */

import { config } from "dotenv";
import { readFileSync } from "fs";
import { join } from "path";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { count } from "drizzle-orm";
import { restaurants, dishes } from "../db/schema";

// Load .env.local automatically
config({ path: ".env.local" });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function dataPath(filename: string) {
  return join(process.cwd(), "data", "twiggy_genie_v1", filename);
}

// ---------------------------------------------------------------------------
// Types matching the JSON files
// ---------------------------------------------------------------------------

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("❌  DATABASE_URL is not set. Add it to .env.local.");
    process.exit(1);
  }

  const neonSql = neon(process.env.DATABASE_URL);
  const db = drizzle(neonSql);

  // ---- restaurants --------------------------------------------------------

  console.log("📂  Reading restaurants.json …");
  const rawRestaurants: RawRestaurant[] = JSON.parse(
    readFileSync(dataPath("restaurants.json"), "utf-8")
  );
  console.log(`   Found ${rawRestaurants.length} restaurants`);

  const restaurantRows = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: String(r.lat),
    lng: String(r.lng),
    rating: String(r.rating),
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  let restaurantsInserted = 0;
  for (const batch of chunk(restaurantRows, 100)) {
    await db
      .insert(restaurants)
      .values(batch)
      .onConflictDoNothing({ target: restaurants.id });
    restaurantsInserted += batch.length;
    process.stdout.write(`\r   Seeded ${restaurantsInserted}/${restaurantRows.length} restaurants`);
  }
  console.log();

  // ---- dishes -------------------------------------------------------------

  console.log("📂  Reading dishes.json …");
  const rawDishes: RawDish[] = JSON.parse(
    readFileSync(dataPath("dishes.json"), "utf-8")
  );
  console.log(`   Found ${rawDishes.length} dishes`);

  const dishRows = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    price: String(d.price),
    prepMinutes: d.prep_minutes,
    rating: String(d.rating),
  }));

  let dishesInserted = 0;
  for (const batch of chunk(dishRows, 100)) {
    await db
      .insert(dishes)
      .values(batch)
      .onConflictDoNothing({ target: dishes.id });
    dishesInserted += batch.length;
    process.stdout.write(`\r   Seeded ${dishesInserted}/${dishRows.length} dishes    `);
  }
  console.log();

  // ---- verification -------------------------------------------------------

  console.log("\n🔍  Verifying counts …");

  const rCountResult = await db
    .select({ value: count() })
    .from(restaurants);
  const dCountResult = await db
    .select({ value: count() })
    .from(dishes);

  const rTotal = rCountResult[0].value;
  const dTotal = dCountResult[0].value;

  console.log(`   restaurants: ${rTotal} (expected 120)`);
  console.log(`   dishes:      ${dTotal} (expected 3000)`);

  if (rTotal !== 120) {
    console.error(`❌  Restaurant count mismatch: got ${rTotal}, expected 120`);
    process.exit(1);
  }
  if (dTotal !== 3000) {
    console.error(`❌  Dish count mismatch: got ${dTotal}, expected 3000`);
    process.exit(1);
  }

  console.log("\n✅  Seed complete — 120 restaurants and 3 000 dishes.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
