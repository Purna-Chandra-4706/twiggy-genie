/**
 * lib/address-validation.ts
 *
 * Server-side address vs city consistency checks:
 *  1. Indian 6-digit pincode must match the selected city's prefix.
 *  2. Geocoded or browser geolocation coordinates must be within ~40 km
 *     of the selected city's centre.
 *  3. Well-known mismatch detection catches obvious cross-city landmarks
 *     (e.g. "Gachibowli" with city "Bengaluru") even when Nominatim is down.
 *
 * City-only users (eval tokens, no address) are never blocked.
 */

import { calculateDistanceKm } from "./commerce-rules";
import { normalizeCity } from "./profile";

export const MAX_CITY_DISTANCE_KM = 40;

export const CITY_PINCODE_PREFIXES: Record<string, string[]> = {
  Bengaluru: ["560", "562"],
  Mumbai: ["400"],
  Delhi: ["110"],
  Hyderabad: ["500", "501", "502"],
  Chennai: ["600"],
  Pune: ["411", "412"],
};

const KNOWN_LOCALITY_TO_CITY: Array<{ pattern: RegExp; city: string; label: string }> = [
  { pattern: /\bgac+h+i*b+o+u*w*l+i*\b/i, city: "Hyderabad", label: "Gachibowli" },
  { pattern: /\bhitec\s*city\b|\bhitech\s*city\b/i, city: "Hyderabad", label: "HITEC City" },
  { pattern: /\bbanjara\s*hills\b/i, city: "Hyderabad", label: "Banjara Hills" },
  { pattern: /\bjubilee\s*hills\b/i, city: "Hyderabad", label: "Jubilee Hills" },
  { pattern: /\bmadhapur\b/i, city: "Hyderabad", label: "Madhapur" },
  { pattern: /\bkondapur\b/i, city: "Hyderabad", label: "Kondapur" },
  { pattern: /\bsec[ue]nd[ae]?r?a*b+a*d\b/i, city: "Hyderabad", label: "Secunderabad" },
  { pattern: /\bcharminar\b/i, city: "Hyderabad", label: "Charminar" },
  { pattern: /\bkoramangala\b/i, city: "Bengaluru", label: "Koramangala" },
  { pattern: /\bindiranagar\b/i, city: "Bengaluru", label: "Indiranagar" },
  { pattern: /\bwhitefield\b/i, city: "Bengaluru", label: "Whitefield" },
  { pattern: /\belectronic\s*city\b/i, city: "Bengaluru", label: "Electronic City" },
  { pattern: /\bjayanagar\b/i, city: "Bengaluru", label: "Jayanagar" },
  { pattern: /\bhsr\s*layout\b/i, city: "Bengaluru", label: "HSR Layout" },
  { pattern: /\bandheri\b/i, city: "Mumbai", label: "Andheri" },
  { pattern: /\bbandra\b/i, city: "Mumbai", label: "Bandra" },
  { pattern: /\bpowai\b/i, city: "Mumbai", label: "Powai" },
  { pattern: /\bdadar\b/i, city: "Mumbai", label: "Dadar" },
  { pattern: /\bcolaba\b/i, city: "Mumbai", label: "Colaba" },
  { pattern: /\bconnaught\s*place\b/i, city: "Delhi", label: "Connaught Place" },
  { pattern: /\bdwarka\b/i, city: "Delhi", label: "Dwarka" },
  { pattern: /\bsaket\b/i, city: "Delhi", label: "Saket" },
  { pattern: /\bkarol\s*bagh\b/i, city: "Delhi", label: "Karol Bagh" },
  { pattern: /\badyar\b/i, city: "Chennai", label: "Adyar" },
  { pattern: /\bt\.?\s*nagar\b/i, city: "Chennai", label: "T Nagar" },
  { pattern: /\bvelachery\b/i, city: "Chennai", label: "Velachery" },
  { pattern: /\banna\s*nagar\b/i, city: "Chennai", label: "Anna Nagar" },
  { pattern: /\bhinjewadi\b/i, city: "Pune", label: "Hinjewadi" },
  { pattern: /\bkothrud\b/i, city: "Pune", label: "Kothrud" },
  { pattern: /\bbaner\b/i, city: "Pune", label: "Baner" },
  { pattern: /\bviman\s*nagar\b/i, city: "Pune", label: "Viman Nagar" },
];

export function extractIndianPincode(addressLine: string): string | null {
  const match = addressLine.match(/\b([1-8]\d{5})\b/);
  return match ? match[1] : null;
}

export function requirePincodeForCity(
  addressLine: string,
  city: string
): { valid: boolean; pincode: string | null; code?: string; error?: string } {
  const canonical = normalizeCity(city).canonical;
  const prefixes = CITY_PINCODE_PREFIXES[canonical];
  const pincode = extractIndianPincode(addressLine);

  if (!pincode) {
    return {
      valid: false,
      pincode: null,
      code: "PINCODE_REQUIRED",
      error: prefixes
        ? `Please include a 6-digit pincode for ${canonical} (starting with ${prefixes.join("/")}).`
        : "Please include a valid 6-digit Indian pincode.",
    };
  }

  if (prefixes && !prefixes.includes(pincode.slice(0, 3))) {
    return {
      valid: false,
      pincode,
      code: "PINCODE_CITY_MISMATCH",
      error: `Pincode ${pincode} does not belong to ${canonical} (expected ${prefixes.join("/")}). Please correct the pincode or select the matching city.`,
    };
  }

  return { valid: true, pincode };
}

export function validatePincodeForCity(
  addressLine: string,
  city: string
): { valid: boolean; pincode: string | null; error?: string } {
  const canonical = normalizeCity(city).canonical;
  const prefixes = CITY_PINCODE_PREFIXES[canonical];
  const pincode = extractIndianPincode(addressLine);

  if (!pincode || !prefixes) {
    return { valid: true, pincode };
  }

  const prefix = pincode.slice(0, 3);
  if (!prefixes.includes(prefix)) {
    return {
      valid: false,
      pincode,
      error: `Pincode ${pincode} does not belong to ${canonical} (expected ${prefixes.join("/")}). Please correct the pincode or select the matching city.`,
    };
  }

  return { valid: true, pincode };
}

export function detectLocalityCityMismatch(
  addressLine: string,
  city: string
): { valid: boolean; matchedCity?: string; error?: string } {
  const canonical = normalizeCity(city).canonical;
  if (!canonical) return { valid: true };

  for (const entry of KNOWN_LOCALITY_TO_CITY) {
    if (entry.pattern.test(addressLine) && entry.city !== canonical) {
      return {
        valid: false,
        matchedCity: entry.city,
        error: `${entry.label} is in ${entry.city}, not ${canonical}. Please select ${entry.city} or correct the address.`,
      };
    }
  }

  // Also catch explicit other supported city names written inside the address line
  for (const otherCity of Object.keys(CITY_PINCODE_PREFIXES)) {
    if (otherCity === canonical) continue;
    const re = new RegExp(`\\b${otherCity}\\b`, "i");
    if (re.test(addressLine)) {
      return {
        valid: false,
        matchedCity: otherCity,
        error: `This address mentions ${otherCity}, which does not match your selected city ${canonical}. Please select ${otherCity} or correct the address.`,
      };
    }
  }

  return { valid: true };
}

export function findCityForCoords(
  lat: number,
  lng: number,
  maxDistanceKm: number = MAX_CITY_DISTANCE_KM
): { city: string; distanceKm: number } | null {
  let closest: { city: string; distanceKm: number } | null = null;

  for (const cityName of Object.keys(CITY_PINCODE_PREFIXES)) {
    const cityNorm = normalizeCity(cityName);
    if (cityNorm.lat === null || cityNorm.lng === null) continue;
    const distanceKm =
      Math.round(calculateDistanceKm(cityNorm.lat, cityNorm.lng, lat, lng) * 10) / 10;
    if (distanceKm <= maxDistanceKm) {
      if (!closest || distanceKm < closest.distanceKm) {
        closest = { city: cityNorm.canonical, distanceKm };
      }
    }
  }

  return closest;
}

export function findCityForPincode(pincode: string): string | null {
  const prefix = pincode.slice(0, 3);
  for (const [city, prefixes] of Object.entries(CITY_PINCODE_PREFIXES)) {
    if (prefixes.includes(prefix)) return city;
  }
  return null;
}

export function validateCoordsWithinCity(
  lat: number,
  lng: number,
  city: string,
  maxDistanceKm: number = MAX_CITY_DISTANCE_KM
): { valid: boolean; distanceKm: number | null; error?: string } {
  const cityNorm = normalizeCity(city);
  if (cityNorm.lat === null || cityNorm.lng === null) {
    return { valid: true, distanceKm: null };
  }

  const distanceKm =
    Math.round(calculateDistanceKm(cityNorm.lat, cityNorm.lng, lat, lng) * 10) / 10;

  if (distanceKm > maxDistanceKm) {
    return {
      valid: false,
      distanceKm,
      error: `That location is about ${distanceKm} km from ${cityNorm.canonical} centre (must be within ${maxDistanceKm} km). Please select the matching city or update the address.`,
    };
  }

  return { valid: true, distanceKm };
}
