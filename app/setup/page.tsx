"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGEN_OPTIONS = [
  { value: "dairy", label: "Dairy" },
  { value: "egg", label: "Egg" },
  { value: "gluten", label: "Gluten" },
  { value: "peanut", label: "Peanut" },
  { value: "shellfish", label: "Shellfish" },
  { value: "soy", label: "Soy" },
  { value: "tree_nut", label: "Tree Nut" },
];

function SetupContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const from = searchParams.get("from");

  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState("");
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([]);
  const [noAllergies, setNoAllergies] = useState(false);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    // If user is not authenticated, redirect to login
    fetch("/api/profile", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) {
          router.push("/auth/login");
          return;
        }
        setAuthChecked(true);
      })
      .catch(() => router.push("/auth/login"));
  }, [router]);

  function toggleAllergen(value: string) {
    setNoAllergies(false);
    setSelectedAllergens((prev) =>
      prev.includes(value) ? prev.filter((a) => a !== value) : [...prev, value]
    );
  }

  function handleNoAllergies() {
    setNoAllergies(true);
    setSelectedAllergens([]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!city) {
      setError("Please select your city.");
      return;
    }
    if (!diet) {
      setError("Please select your diet preference.");
      return;
    }
    if (!address.trim() || address.trim().length < 10) {
      setError("Please enter a delivery address (at least 10 characters).");
      return;
    }
    if (budget <= 0) {
      setError("Budget must be greater than 0.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city,
          address: address.trim(),
          diet,
          allergens: selectedAllergens,
          budget,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Could not save profile.");
        return;
      }

      // Redirect after setup
      if (from === "chat") {
        router.push("/chat");
      } else if (from === "profile") {
        router.push("/profile");
      } else {
        router.push("/chat");
      }
    } catch {
      setError("Could not save profile. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 text-neutral-600">
        Loading...
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 text-neutral-900">
      <header className="w-full bg-[#F25C05]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-20 flex items-center justify-between">
          <Link href="/" className="text-white text-2xl font-extrabold tracking-tight">
            Twiggy Genie
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-8 w-full max-w-lg">
          <div className="mb-6">
            <h1 className="text-3xl font-bold text-neutral-950 mb-1">Set up your profile</h1>
            <p className="text-sm text-neutral-600">
              We need a few details to protect your diet and allergens every time you order.
            </p>
          </div>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl mb-4 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* City */}
            <div>
              <label className="block text-sm font-semibold text-neutral-800 mb-2">
                City <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                {CITIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCity(c)}
                    className={`px-3 py-2.5 rounded-xl border text-sm font-medium transition cursor-pointer ${
                      city === c
                        ? "border-[#F25C05] bg-orange-50 text-[#D95004] font-semibold"
                        : "border-neutral-300 text-neutral-700 hover:border-neutral-400 hover:bg-neutral-50"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {/* Address */}
            <div>
              <label className="block text-sm font-semibold text-neutral-800 mb-1">
                Delivery Address <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="House/flat, street, area, 6-digit pincode"
                className="w-full px-4 py-2.5 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05] text-sm"
                required
              />
              <p className="text-xs text-neutral-500 mt-1">Minimum 10 characters</p>
            </div>

            {/* Diet */}
            <div>
              <label className="block text-sm font-semibold text-neutral-800 mb-2">
                Diet Preference <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: "veg", label: "Vegetarian" },
                  { value: "jain", label: "Jain" },
                  { value: "eggetarian", label: "Eggetarian" },
                  { value: "nonveg", label: "Non-Veg" },
                ].map((d) => (
                  <label
                    key={d.value}
                    className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border cursor-pointer transition ${
                      diet === d.value
                        ? "border-[#F25C05] bg-orange-50"
                        : "border-neutral-300 hover:border-neutral-400"
                    }`}
                  >
                    <input
                      type="radio"
                      name="diet"
                      value={d.value}
                      checked={diet === d.value}
                      onChange={() => setDiet(d.value)}
                      className="accent-[#F25C05]"
                    />
                    <span className="text-sm font-medium text-neutral-800">{d.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Allergens */}
            <div>
              <label className="block text-sm font-semibold text-neutral-800 mb-2">
                Allergens
              </label>
              <div className="flex flex-wrap gap-2">
                {ALLERGEN_OPTIONS.map((a) => {
                  const selected = selectedAllergens.includes(a.value);
                  return (
                    <button
                      key={a.value}
                      type="button"
                      onClick={() => toggleAllergen(a.value)}
                      className={`px-3 py-1.5 rounded-full border text-sm font-medium transition cursor-pointer ${
                        selected
                          ? "border-[#F25C05] bg-orange-50 text-[#D95004]"
                          : "border-neutral-300 text-neutral-700 hover:border-neutral-400"
                      }`}
                    >
                      {a.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleNoAllergies}
                  className={`px-3 py-1.5 rounded-full border text-sm font-medium transition cursor-pointer ${
                    noAllergies
                      ? "border-green-600 bg-green-50 text-green-700"
                      : "border-neutral-300 text-neutral-700 hover:border-neutral-400"
                  }`}
                >
                  No allergies
                </button>
              </div>
            </div>

            {/* Budget */}
            <div>
              <label className="block text-sm font-semibold text-neutral-800 mb-1">
                Default Budget (₹)
              </label>
              <input
                type="number"
                value={budget}
                onChange={(e) => setBudget(Math.max(1, parseFloat(e.target.value) || 1))}
                min={1}
                className="w-full px-4 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05] text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#F25C05] hover:bg-[#D95004] disabled:bg-orange-300 text-white font-bold py-3 rounded-xl transition cursor-pointer disabled:cursor-not-allowed mt-2"
            >
              {loading ? "Saving..." : "Save & Continue"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}

export default function SetupPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 text-neutral-600">
          Loading...
        </div>
      }
    >
      <SetupContent />
    </Suspense>
  );
}
