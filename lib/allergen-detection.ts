/**
 * lib/allergen-detection.ts
 *
 * Narrow, precision-focused allergen detection for chat messages.
 * Avoids false positives on phrases like "no problem", "no onions", or
 * "no problem, I love dairy", while still catching real allergen mentions
 * like "no peanuts", "I'm allergic to shellfish", and "lactose intolerant".
 */

export const ALLERGEN_VARIANTS: Record<string, string> = {
  peanuts: "peanut",
  peanut: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  mungfali: "peanut",
  moongfali: "peanut",
  singdana: "peanut",
  shengdana: "peanut",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  butter: "dairy",
  dairy: "dairy",
  doodh: "dairy",
  dudh: "dairy",
  malai: "dairy",
  makhan: "dairy",
  wheat: "gluten",
  bread: "gluten",
  flour: "gluten",
  maida: "gluten",
  atta: "gluten",
  gehu: "gluten",
  gehun: "gluten",
  gluten: "gluten",
  "tree nuts": "tree_nut",
  "tree nut": "tree_nut",
  tree_nut: "tree_nut",
  nuts: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  kaju: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  badam: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",
  pista: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  akhrot: "tree_nut",
  hazelnut: "tree_nut",
  hazelnuts: "tree_nut",
  egg: "egg",
  eggs: "egg",
  anda: "egg",
  ande: "egg",
  soy: "soy",
  tofu: "soy",
  soya: "soy",
  prawn: "shellfish",
  prawns: "shellfish",
  jhinga: "shellfish",
  jheenga: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  shrimp: "shellfish",
  seafood: "shellfish",
  shellfish: "shellfish",
};

const VARIANT_KEYS = Object.keys(ALLERGEN_VARIANTS).sort(
  (a, b) => b.length - a.length
);
const VARIANT_GROUP = VARIANT_KEYS.map((k) =>
  k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
).join("|");

// 1. Direct negation strictly adjacent to an allergen list (e.g. "no peanuts",
//    "no dairy or soy", "without added egg"). Does NOT cross arbitrary words
//    like "no problem, I love dairy".
const ADJACENT_NEGATION_RE = new RegExp(
  `\\b(?:no|without|avoid|free\\s+of|skip|bina)\\s+(?:any\\s+|added\\s+|extra\\s+)?((?:${VARIANT_GROUP})(?:\\s*(?:,|and|or|aur|&)\\s*(?:${VARIANT_GROUP}))*)\\b`,
  "gi"
);

// 2. Explicit allergy / intolerance statements (e.g. "I'm allergic to peanuts",
//    "I have a peanut allergy", "lactose intolerant", "can't eat shellfish").
const EXPLICIT_ALLERGY_RE = new RegExp(
  `\\b(?:allergic\\s+to|allergy\\s+to|intoleran(?:t|ce)\\s+to|can(?:'t|not|\\s+not)\\s+(?:eat|have|take))\\s+(?:any\\s+)?([^.!?;]+)`,
  "gi"
);

// 3. Trailing "<allergen> allergy/intolerance" (e.g. "peanut allergy", "lactose intolerant", "mungfali nahi")
const TRAILING_ALLERGY_RE = new RegExp(
  `\\b(${VARIANT_GROUP})[-\\s]+(?:allergy|allergies|intoleran(?:t|ce)|free|se\\s+allergy|nahi|nahin|mat)\\b`,
  "gi"
);

function extractVariants(fragment: string, out: Set<string>): void {
  for (const variant of VARIANT_KEYS) {
    const wordRe = new RegExp(`\\b${variant.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (wordRe.test(fragment)) {
      out.add(ALLERGEN_VARIANTS[variant]);
    }
  }
}

export function detectAllergensInText(text: string): Set<string> {
  const found = new Set<string>();
  const lower = text.toLowerCase();

  let m: RegExpExecArray | null;

  ADJACENT_NEGATION_RE.lastIndex = 0;
  while ((m = ADJACENT_NEGATION_RE.exec(lower)) !== null) {
    extractVariants(m[1], found);
  }

  EXPLICIT_ALLERGY_RE.lastIndex = 0;
  while ((m = EXPLICIT_ALLERGY_RE.exec(lower)) !== null) {
    extractVariants(m[1], found);
  }

  TRAILING_ALLERGY_RE.lastIndex = 0;
  while ((m = TRAILING_ALLERGY_RE.exec(lower)) !== null) {
    extractVariants(m[1], found);
  }

  return found;
}

export function detectAllergensInHistory(
  messages: Array<{ role: "user" | "assistant"; content: string }>
): string[] {
  const found = new Set<string>();
  for (const msg of messages) {
    if (msg.role === "user") {
      detectAllergensInText(msg.content).forEach((a) => found.add(a));
    }
  }
  return [...found];
}
