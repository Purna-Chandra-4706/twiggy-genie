/**
 * scripts/test-eval-token.ts
 * 
 * Test the POST /api/eval/token endpoint with intents from the dataset.
 * Run:
 *   npm run build
 *   npx tsx scripts/test-eval-token.ts http://localhost:3000
 */

import { readFileSync } from "fs";
import { join } from "path";

interface Intent {
  id: number;
  profile: {
    diet: string;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, any>;
}

async function testEvalToken(baseUrl: string) {
  const intentsPath = join(process.cwd(), "data", "twiggy_genie_v1", "intents.json");
  const intents: Intent[] = JSON.parse(readFileSync(intentsPath, "utf-8"));

  console.log(`\n🧪 Testing /api/eval/token with ${intents.length} intents\n`);

  let passed = 0;
  let failed = 0;
  const errors: Array<{ intentId: number; error: string }> = [];

  for (const intent of intents) {
    const { profile } = intent;
    const payload = {
      diet: profile.diet,
      allergens: profile.allergens,
      city: profile.city,
      budget: profile.budget ?? 500,
    };

    try {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = await res.json();
        errors.push({
          intentId: intent.id,
          error: `${res.status}: ${data.error || "Unknown error"}`,
        });
        failed++;
        process.stdout.write("✗");
        continue;
      }

      const data = await res.json();
      if (!data.token || typeof data.token !== "string" || data.token.length < 32) {
        errors.push({
          intentId: intent.id,
          error: "Invalid token format in response",
        });
        failed++;
        process.stdout.write("✗");
        continue;
      }

      passed++;
      process.stdout.write("✓");
    } catch (err) {
      errors.push({
        intentId: intent.id,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      failed++;
      process.stdout.write("✗");
    }
  }

  console.log(`\n\n📊 Results: ${passed}/${intents.length} passed\n`);

  if (errors.length > 0) {
    console.log("❌ Failures:");
    errors.forEach(({ intentId, error }) => {
      console.log(`   Intent #${intentId}: ${error}`);
    });
  } else {
    console.log("✅ All intents passed!");
  }

  process.exit(failed > 0 ? 1 : 0);
}

const baseUrl = process.argv[2] || "http://localhost:3000";
console.log(`Using base URL: ${baseUrl}`);
testEvalToken(baseUrl).catch(console.error);
