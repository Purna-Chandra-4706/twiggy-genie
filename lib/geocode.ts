/**
 * lib/geocode.ts
 *
 * Server-side geocoding using OpenStreetMap Nominatim.
 * - Searches ONLY within the selected city (bounded viewbox ~40 km around centre).
 * - Tries (1) area + city, then (2) pincode + city.
 * - Logs exact query and response for debugging.
 * - Rejects any result > 40 km from the selected city centre.
 * - Never silently falls back to the city centre when not found.
 */

import { normalizeCity } from "./profile";
import {
  CITY_PINCODE_PREFIXES,
  extractIndianPincode,
  MAX_CITY_DISTANCE_KM,
  validateCoordsWithinCity,
} from "./address-validation";

export interface GeocodeAttemptLog {
  step: "area+city" | "pincode+city";
  query: string;
  url: string;
  status: number | null;
  resultCount: number;
  accepted: boolean;
  reason?: string;
  topResult?: { lat: number; lng: number; displayName: string; distanceKm: number | null };
}

export interface GeocodeResult {
  lat: number | null;
  lng: number | null;
  source: "nominatim" | "approximate";
  found: boolean;
  displayName?: string;
  distanceKm?: number | null;
  attempts: GeocodeAttemptLog[];
}

function buildCityViewbox(lat: number, lng: number, radiusKm = MAX_CITY_DISTANCE_KM): string {
  const latDelta = radiusKm / 111;
  const lngDelta = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  const left = (lng - lngDelta).toFixed(4);
  const top = (lat + latDelta).toFixed(4);
  const right = (lng + lngDelta).toFixed(4);
  const bottom = (lat - latDelta).toFixed(4);
  return `${left},${top},${right},${bottom}`;
}

async function queryNominatim(
  step: "area+city" | "pincode+city",
  query: string,
  cityCanonical: string,
  cityLat: number | null,
  cityLng: number | null
): Promise<GeocodeAttemptLog & { lat?: number; lng?: number; displayName?: string }> {
  const params = new URLSearchParams({
    format: "json",
    limit: "3",
    countrycodes: "in",
    q: query,
  });

  if (cityLat !== null && cityLng !== null) {
    params.set("viewbox", buildCityViewbox(cityLat, cityLng));
    params.set("bounded", "1");
  }

  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "TwiggyGenie/1.0 (food-ordering-demo; demo@twiggy-genie.local)",
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      const log: GeocodeAttemptLog = {
        step,
        query,
        url,
        status: res.status,
        resultCount: 0,
        accepted: false,
        reason: `HTTP ${res.status}`,
      };
      console.log("[geocode]", JSON.stringify(log));
      return log;
    }

    const data = (await res.json()) as Array<{
      lat?: string;
      lon?: string;
      display_name?: string;
    }>;

    if (!Array.isArray(data) || data.length === 0) {
      const log: GeocodeAttemptLog = {
        step,
        query,
        url,
        status: res.status,
        resultCount: 0,
        accepted: false,
        reason: "No results inside city bounds",
      };
      console.log("[geocode]", JSON.stringify(log));
      return log;
    }

    const top = data[0];
    const lat = Number(top.lat);
    const lng = Number(top.lon);
    const displayName = String(top.display_name ?? "");

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      const log: GeocodeAttemptLog = {
        step,
        query,
        url,
        status: res.status,
        resultCount: data.length,
        accepted: false,
        reason: "Invalid coordinates in response",
      };
      console.log("[geocode]", JSON.stringify(log));
      return log;
    }

    const distCheck = validateCoordsWithinCity(lat, lng, cityCanonical);
    const log: GeocodeAttemptLog = {
      step,
      query,
      url,
      status: res.status,
      resultCount: data.length,
      accepted: distCheck.valid,
      ...(distCheck.valid ? {} : { reason: distCheck.error }),
      topResult: {
        lat,
        lng,
        displayName,
        distanceKm: distCheck.distanceKm,
      },
    };
    console.log("[geocode]", JSON.stringify(log));

    if (!distCheck.valid) return log;
    return { ...log, lat, lng, displayName };
  } catch (err) {
    const log: GeocodeAttemptLog = {
      step,
      query,
      url,
      status: null,
      resultCount: 0,
      accepted: false,
      reason: err instanceof Error ? err.message : "Geocode request failed",
    };
    console.log("[geocode]", JSON.stringify(log));
    return log;
  } finally {
    clearTimeout(timer);
  }
}

export async function geocodeAddressServerSide(
  addressLine: string,
  city: string
): Promise<GeocodeResult> {
  const cityNorm = normalizeCity(city);
  const attempts: GeocodeAttemptLog[] = [];

  if (!addressLine.trim() || !cityNorm.canonical) {
    return { lat: null, lng: null, source: "approximate", found: false, attempts };
  }

  // Attempt 1: area/address + city (bounded within 40 km of city centre)
  const areaQuery = `${addressLine.trim()}, ${cityNorm.canonical}, India`;
  const attempt1 = await queryNominatim(
    "area+city",
    areaQuery,
    cityNorm.canonical,
    cityNorm.lat,
    cityNorm.lng
  );
  attempts.push({
    step: attempt1.step,
    query: attempt1.query,
    url: attempt1.url,
    status: attempt1.status,
    resultCount: attempt1.resultCount,
    accepted: attempt1.accepted,
    reason: attempt1.reason,
    topResult: attempt1.topResult,
  });

  if (attempt1.accepted && attempt1.lat !== undefined && attempt1.lng !== undefined) {
    return {
      lat: attempt1.lat,
      lng: attempt1.lng,
      source: "nominatim",
      found: true,
      displayName: attempt1.displayName,
      distanceKm: attempt1.topResult?.distanceKm ?? null,
      attempts,
    };
  }

  // Attempt 2: pincode + city (if a 6-digit pincode is present)
  const pincode = extractIndianPincode(addressLine);
  if (pincode) {
    const pinQuery = `${pincode}, ${cityNorm.canonical}, India`;
    const attempt2 = await queryNominatim(
      "pincode+city",
      pinQuery,
      cityNorm.canonical,
      cityNorm.lat,
      cityNorm.lng
    );
    attempts.push({
      step: attempt2.step,
      query: attempt2.query,
      url: attempt2.url,
      status: attempt2.status,
      resultCount: attempt2.resultCount,
      accepted: attempt2.accepted,
      reason: attempt2.reason,
      topResult: attempt2.topResult,
    });

    if (attempt2.accepted && attempt2.lat !== undefined && attempt2.lng !== undefined) {
      return {
        lat: attempt2.lat,
        lng: attempt2.lng,
        source: "nominatim",
        found: true,
        displayName: attempt2.displayName,
        distanceKm: attempt2.topResult?.distanceKm ?? null,
        attempts,
      };
    }
  }

  return {
    lat: null,
    lng: null,
    source: "approximate",
    found: false,
    attempts,
  };
}

/**
 * Searches the other supported cities (excluding the selected city) when an
 * area wasn't found inside the selected city. Returns the first matching city
 * within 40 km of that city's centre, or null if found nowhere.
 */
export async function findAreaInOtherCities(
  addressLine: string,
  excludedCity: string
): Promise<{
  city: string;
  lat: number;
  lng: number;
  displayName?: string;
  distanceKm: number | null;
} | null> {
  const excludedCanonical = normalizeCity(excludedCity).canonical;
  const trimmed = addressLine.trim();
  if (!trimmed) return null;

  for (const candidateCity of Object.keys(CITY_PINCODE_PREFIXES)) {
    if (candidateCity === excludedCanonical) continue;
    const cityNorm = normalizeCity(candidateCity);
    const result = await queryNominatim(
      "area+city",
      `${trimmed}, ${cityNorm.canonical}, India`,
      cityNorm.canonical,
      cityNorm.lat,
      cityNorm.lng
    );
    if (result.accepted && result.lat !== undefined && result.lng !== undefined) {
      return {
        city: cityNorm.canonical,
        lat: result.lat,
        lng: result.lng,
        displayName: result.displayName,
        distanceKm: result.topResult?.distanceKm ?? null,
      };
    }
  }

  return null;
}
