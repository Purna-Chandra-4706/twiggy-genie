/**
 * lib/profile.ts
 * 
 * Profile utilities: city normalization, allergen validation,
 * and location lookups.
 */

// City aliases and their canonical coordinates
const cityAliases: Record<string, { canonical: string; lat: number; lng: number }> = {
  // Bengaluru
  bengaluru: { canonical: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  bangalore: { canonical: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  "bangalore city": { canonical: "Bengaluru", lat: 12.9716, lng: 77.5946 },

  // Mumbai
  mumbai: { canonical: "Mumbai", lat: 19.076, lng: 72.8777 },
  bombay: { canonical: "Mumbai", lat: 19.076, lng: 72.8777 },

  // Delhi
  delhi: { canonical: "Delhi", lat: 28.7041, lng: 77.1025 },
  "new delhi": { canonical: "Delhi", lat: 28.7041, lng: 77.1025 },
  "delhi ncr": { canonical: "Delhi", lat: 28.7041, lng: 77.1025 },

  // Chennai
  chennai: { canonical: "Chennai", lat: 13.0827, lng: 80.2707 },
  madras: { canonical: "Chennai", lat: 13.0827, lng: 80.2707 },

  // Hyderabad
  hyderabad: { canonical: "Hyderabad", lat: 17.3850, lng: 78.4867 },
  secunderabad: { canonical: "Hyderabad", lat: 17.3850, lng: 78.4867 },

  // Pune
  pune: { canonical: "Pune", lat: 18.5204, lng: 73.8567 },
  poona: { canonical: "Pune", lat: 18.5204, lng: 73.8567 },
};

// Valid allergen values (from the dishes data)
const validAllergens = new Set([
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
]);

// ---------------------------------------------------------------------------
// City normalization
// ---------------------------------------------------------------------------

export function normalizeCity(city: string): {
  canonical: string;
  lat: number | null;
  lng: number | null;
} {
  const lower = city.toLowerCase().trim();
  const lookup = cityAliases[lower];

  if (lookup) {
    return {
      canonical: lookup.canonical,
      lat: lookup.lat,
      lng: lookup.lng,
    };
  }

  // Unknown city: return as-is with no coordinates
  return {
    canonical: city,
    lat: null,
    lng: null,
  };
}

// ---------------------------------------------------------------------------
// Allergen validation
// ---------------------------------------------------------------------------

export function validateAllergens(allergens: string[]): {
  valid: boolean;
  errors: string[];
  cleaned: string[];
} {
  const errors: string[] = [];
  const cleaned: string[] = [];

  if (!Array.isArray(allergens)) {
    return {
      valid: false,
      errors: ["allergens must be an array"],
      cleaned: [],
    };
  }

  allergens.forEach((allergen, idx) => {
    const trimmed = String(allergen).trim().toLowerCase();

    if (!trimmed) {
      errors.push(`allergens[${idx}]: empty string`);
      return;
    }

    if (!validAllergens.has(trimmed)) {
      errors.push(
        `allergens[${idx}]: "${allergen}" is not a valid allergen. Valid values: ${Array.from(validAllergens).join(", ")}`
      );
      return;
    }

    cleaned.push(trimmed);
  });

  return {
    valid: errors.length === 0,
    errors,
    cleaned: [...new Set(cleaned)], // deduplicate
  };
}

// ---------------------------------------------------------------------------
// Diet validation
// ---------------------------------------------------------------------------

export const validDiets = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof validDiets)[number];

export function validateDiet(diet: string): { valid: boolean; diet?: Diet; error?: string } {
  if (!diet || typeof diet !== "string") {
    return { valid: false, error: "diet is required" };
  }

  const lower = diet.toLowerCase().trim();
  if (!validDiets.includes(lower as Diet)) {
    return {
      valid: false,
      error: `diet must be one of: ${validDiets.join(", ")}`,
    };
  }

  return { valid: true, diet: lower as Diet };
}
