"use client";

import { useCallback, useEffect, useState } from "react";

export interface SavedAddress {
  id: string;
  label: string;
  addressLine: string;
  city: string;
  lat: number | null;
  lng: number | null;
  locationSource: string;
  isDefault: boolean;
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const LABELS = ["Home", "Work", "Other"] as const;

interface Props {
  selectedAddressId: string | null;
  onSelectAddress: (addr: SavedAddress, meta?: { cartCleared?: boolean; warning?: string | null }) => void;
  fallbackCity?: string | null;
}

export default function DeliveryAddressBar({
  selectedAddressId,
  onSelectAddress,
  fallbackCity,
}: Props) {
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [openPicker, setOpenPicker] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState<(typeof LABELS)[number]>("Home");
  const [addressLine, setAddressLine] = useState("");
  const [city, setCity] = useState(fallbackCity || "Bengaluru");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoMessage, setGeoMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [citySwitchPrompt, setCitySwitchPrompt] = useState<{
    detectedCity: string;
    message: string;
  } | null>(null);

  const loadAddresses = useCallback(async () => {
    try {
      const res = await fetch("/api/addresses", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { addresses?: SavedAddress[] };
      const list = Array.isArray(data.addresses) ? data.addresses : [];
      setAddresses(list);
      if (list.length > 0 && !selectedAddressId) {
        const def = list.find((a) => a.isDefault) ?? list[0];
        onSelectAddress(def);
      }
      if (list.length === 0) {
        setOpenPicker(true);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [selectedAddressId, onSelectAddress]);

  useEffect(() => {
    loadAddresses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected =
    addresses.find((a) => a.id === selectedAddressId) ??
    addresses.find((a) => a.isDefault) ??
    addresses[0] ??
    null;

  function handleUseCurrentLocation() {
    setError("");
    setGeoMessage("");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setCoords(null);
      setGeoMessage("Location unavailable — using city centre (approximate).");
      setShowForm(true);
      return;
    }

    setGeoMessage("Requesting location permission...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setGeoMessage(
          "Current location captured! Add your house/flat details below to save."
        );
        setShowForm(true);
      },
      () => {
        setCoords(null);
        setGeoMessage(
          "Location permission denied — falling back to city centre (approximate). Please enter your house/flat details."
        );
        setShowForm(true);
      },
      { timeout: 6000 }
    );
  }

  function startAdd() {
    setEditingId(null);
    setLabel("Home");
    setAddressLine("");
    setCity(selected?.city || fallbackCity || "Bengaluru");
    setCoords(null);
    setGeoMessage("");
    setError("");
    setShowForm(true);
  }

  function startEdit(addr: SavedAddress) {
    setEditingId(addr.id);
    setLabel(
      LABELS.includes(addr.label as (typeof LABELS)[number])
        ? (addr.label as (typeof LABELS)[number])
        : "Other"
    );
    setAddressLine(addr.addressLine);
    setCity(addr.city);
    setCoords(null);
    setGeoMessage("");
    setError("");
    setShowForm(true);
  }

  async function submitAddress(targetCity: string) {
    setError("");
    setCitySwitchPrompt(null);
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        label,
        addressLine: addressLine.trim(),
        city: targetCity,
        isDefault: true,
      };
      if (coords) {
        payload.lat = coords.lat;
        payload.lng = coords.lng;
      }

      const res = editingId
        ? await fetch(`/api/addresses/${encodeURIComponent(editingId)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/addresses", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

      const data = await res.json();
      if (!res.ok) {
        if (data.code === "CITY_SWITCH_REQUIRED" && data.detectedCity) {
          setCitySwitchPrompt({
            detectedCity: String(data.detectedCity),
            message: String(data.error || `Change city to ${data.detectedCity}?`),
          });
          return;
        }
        // If captured browser GPS coords were outside all 6 served cities,
        // clear them so the user's typed address can be geocoded normally on retry.
        if (data.code === "CITY_NOT_SERVED" && coords) {
          setCoords(null);
          setGeoMessage(
            "Your device's GPS location is outside our 6 served cities, so GPS was cleared. Click Save address again to use the typed address."
          );
        }
        setError(data.error || "Could not save address.");
        return;
      }

      const saved = data.address as SavedAddress;
      await loadAddresses();
      onSelectAddress(saved, {
        cartCleared: Boolean(data.cartCleared),
        warning: data.warning ?? null,
      });
      setShowForm(false);
      setOpenPicker(false);
      setCoords(null);
      setGeoMessage("");
      setCitySwitchPrompt(null);
    } catch {
      setError("Could not save address. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAddress(e: React.FormEvent) {
    e.preventDefault();
    if (addressLine.trim().length < 10) {
      setError("Please enter house/flat and street details (at least 10 characters).");
      return;
    }
    await submitAddress(city);
  }

  async function handleSetDefault(addr: SavedAddress) {
    setError("");
    const res = await fetch(`/api/addresses/${encodeURIComponent(addr.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDefault: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Could not update default address.");
      return;
    }
    await loadAddresses();
    onSelectAddress(data.address as SavedAddress, {
      cartCleared: Boolean(data.cartCleared),
      warning: data.warning ?? null,
    });
    setOpenPicker(false);
  }

  async function handleDelete(addr: SavedAddress) {
    setError("");
    const res = await fetch(`/api/addresses/${encodeURIComponent(addr.id)}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Could not delete address.");
      return;
    }
    const nextRes = await fetch("/api/addresses", { cache: "no-store" });
    if (nextRes.ok) {
      const nextData = (await nextRes.json()) as { addresses?: SavedAddress[] };
      const list = Array.isArray(nextData.addresses) ? nextData.addresses : [];
      setAddresses(list);
      if (list.length > 0 && selectedAddressId === addr.id) {
        const def = list.find((a) => a.isDefault) ?? list[0];
        onSelectAddress(def, {
          cartCleared: Boolean(data.cartCleared),
          warning: data.warning ?? null,
        });
      }
    }
  }

  if (loading) return null;

  return (
    <div className="px-5 py-2.5 border-b border-neutral-200 bg-white text-xs text-neutral-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2">
          <span className="font-bold text-neutral-950 shrink-0">
            Ordering in {selected?.city || fallbackCity || "your city"}:
          </span>
          {selected ? (
            <span className="truncate">
              <strong className="text-neutral-900">{selected.label}</strong> ·{" "}
              {selected.addressLine}
            </span>
          ) : (
            <span className="text-neutral-500">No delivery address selected</span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpenPicker((v) => !v)}
          className="px-2.5 py-1 rounded-lg border border-neutral-300 hover:border-[#F25C05] hover:text-[#F25C05] font-semibold transition cursor-pointer shrink-0"
        >
          {openPicker ? "Close" : selected ? "Change" : "Add address"}
        </button>
      </div>

      {openPicker && (
        <div className="mt-3 pt-3 border-t border-neutral-100 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleUseCurrentLocation}
              className="px-3 py-1.5 rounded-lg bg-[#F25C05] hover:bg-[#D95004] text-white font-semibold transition cursor-pointer"
            >
              Use my current location
            </button>
            <button
              type="button"
              onClick={startAdd}
              className="px-3 py-1.5 rounded-lg border border-neutral-300 hover:bg-neutral-50 text-neutral-800 font-semibold transition cursor-pointer"
            >
              + Add address
            </button>
          </div>

          {geoMessage && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              {geoMessage}
            </p>
          )}

          {error && (
            <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
              {error}
            </p>
          )}

          {citySwitchPrompt && (
            <div className="text-[11px] text-amber-950 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2.5 space-y-2">
              <p className="font-medium">
                {citySwitchPrompt.message} Switching cities will clear your cart.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    const nextCity = citySwitchPrompt.detectedCity;
                    setCity(nextCity);
                    submitAddress(nextCity);
                  }}
                  className="px-3 py-1 rounded-lg bg-[#F25C05] hover:bg-[#D95004] text-white font-semibold cursor-pointer"
                >
                  Yes, switch to {citySwitchPrompt.detectedCity}
                </button>
                <button
                  type="button"
                  onClick={() => setCitySwitchPrompt(null)}
                  className="px-3 py-1 rounded-lg border border-neutral-300 bg-white text-neutral-700 font-semibold cursor-pointer"
                >
                  No, fix address
                </button>
              </div>
            </div>
          )}

          {addresses.length > 0 && !showForm && (
            <ul className="space-y-1.5">
              {addresses.map((addr) => {
                const isSelected = selected?.id === addr.id;
                return (
                  <li
                    key={addr.id}
                    className={`flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border ${
                      isSelected
                        ? "border-[#F25C05] bg-orange-50/40"
                        : "border-neutral-200 bg-neutral-50/60"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSetDefault(addr)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <span className="font-bold text-neutral-950">{addr.label}</span>
                      {addr.isDefault && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-green-100 text-green-800 text-[10px] font-semibold">
                          Default
                        </span>
                      )}
                      {addr.locationSource === "approximate" && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                          approximate
                        </span>
                      )}
                      <p className="text-[11px] text-neutral-600 truncate mt-0.5">
                        {addr.addressLine}, {addr.city}
                      </p>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(addr)}
                        className="px-2 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-medium cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(addr)}
                        className="px-2 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-medium cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {showForm && (
            <form onSubmit={handleSaveAddress} className="space-y-2.5 bg-neutral-50 border border-neutral-200 rounded-xl p-3">
              <div className="flex flex-wrap gap-1.5">
                {LABELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLabel(l)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      label === l
                        ? "border-[#F25C05] bg-orange-50 text-[#D95004]"
                        : "border-neutral-300 bg-white text-neutral-700"
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={addressLine}
                onChange={(e) => {
                  setAddressLine(e.target.value);
                  // If the user types a different address with a pincode, drop stale GPS coords
                  if (coords && /\b[1-8]\d{5}\b/.test(e.target.value)) {
                    setCoords(null);
                    setGeoMessage("");
                  }
                }}
                placeholder={`House/flat, area, and 6-digit ${city} pincode (e.g. Koramangala 560034)`}
                className="w-full px-3 py-2 bg-white border border-neutral-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-[#F25C05]"
                required
              />

              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-neutral-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-[#F25C05]"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              {coords && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-green-800 bg-green-50 border border-green-200 rounded-lg px-2.5 py-1.5">
                  <span>Using current GPS coordinates</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCoords(null);
                      setGeoMessage("");
                    }}
                    className="font-semibold underline cursor-pointer"
                  >
                    Clear GPS
                  </button>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-lg bg-[#F25C05] hover:bg-[#D95004] disabled:bg-orange-300 text-white font-semibold cursor-pointer"
                >
                  {saving ? "Saving..." : editingId ? "Update address" : "Save address"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingId(null);
                    setError("");
                  }}
                  className="px-4 py-1.5 rounded-lg border border-neutral-300 bg-white text-neutral-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
