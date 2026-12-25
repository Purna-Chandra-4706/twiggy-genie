/**
 * lib/geocode.ts
 *
 * Server-side geocoding using OpenStreetMap Nominatim.
 * Follows Nominatim usage policy:
 *  - Descriptive User-Agent header
 *  - Single request per address save (never called on keystroke)
 *  - Graceful fallback to city centre with source="approximate" on failure
 */

import { normalizeCity } from "./profile";

export interface GeocodeResult {
  lat: number | null;
  lng: number | null;
  source: "nominatim" | "approximate";
  found: boolean;
}

export async function geocodeAddressServerSide(
  addressLine: string,
  city: string
): Promise<GeocodeResult> {
  const cityNorm = normalizeCity(city);
  const fallback: GeocodeResult = {
    lat: cityNorm.lat,
    lng: cityNorm.lng,
    source: "approximate",
    found: false,
  };

  if (!addressLine.trim() || !cityNorm.canonical) {
    return fallback;
  }

  try {
    // Query without forcing city name so mismatched addresses (e.g. Gachibowli
    // with city Bengaluru) resolve to their real coordinates and fail the 40 km check.
    const query = `${addressLine.trim()}, India`;
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);

    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "TwiggyGenie/1.0 (food-ordering-demo; demo@twiggy-genie.local)",
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      if (!res.ok) return fallback;
      const data = (await res.json()) as Array<{ lat?: string; lon?: string }>;
      if (!Array.isArray(data) || data.length === 0) return fallback;

      const lat = Number(data[0].lat);
      const lng = Number(data[0].lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return fallback;

      return { lat, lng, source: "nominatim", found: true };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return fallback;
  }
}
