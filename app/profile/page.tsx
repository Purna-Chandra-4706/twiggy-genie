"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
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

interface Profile {
  id: string;
  email: string | null;
  address: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  diet: string;
  allergens: string[];
  budget: number;
}

interface Token {
  id: string;
  expiresAt: string;
  createdAt: string;
}

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [cartClearedBanner, setCartClearedBanner] = useState("");

  const [formData, setFormData] = useState({
    address: "",
    city: "",
    diet: "veg",
    allergens: [] as string[],
    budget: 500,
  });

  // Token state
  const [tokens, setTokens] = useState<Token[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [tokenError, setTokenError] = useState("");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenCreating, setTokenCreating] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  useEffect(() => {
    fetchProfile();
    fetchTokens();
  }, []);

  async function fetchProfile() {
    try {
      const res = await fetch("/api/profile");
      if (!res.ok) {
        if (res.status === 401) {
          router.push("/auth/login");
          return;
        }
        setError("Failed to load profile");
        return;
      }
      const data = await res.json();
      setProfile(data);
      setFormData({
        address: data.address || "",
        city: data.city || "",
        diet: data.diet,
        allergens: data.allergens || [],
        budget: data.budget,
      });

      // Check completeness — redirect if incomplete (browser users only)
      const completeRes = await fetch("/api/profile/complete", { cache: "no-store" });
      if (completeRes.ok) {
        const { complete } = await completeRes.json();
        if (!complete) {
          router.push("/setup?from=profile");
          return;
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  }

  async function fetchTokens() {
    setTokensLoading(true);
    setTokenError("");
    try {
      const res = await fetch("/api/tokens");
      if (res.ok) {
        const data = await res.json();
        setTokens(Array.isArray(data) ? data : []);
      }
    } catch {
      // Non-fatal
    } finally {
      setTokensLoading(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  async function handleSave() {
    setError("");
    setSuccess("");
    setCartClearedBanner("");

    // Validate address
    if (formData.address && formData.address.trim().length < 10) {
      setError("Address must be at least 10 characters.");
      return;
    }

    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Update failed");
        return;
      }

      const updated = await res.json();
      setProfile(updated);
      setEditing(false);
      setSuccess("Profile updated successfully");
      if (updated.cartCleared) {
        setCartClearedBanner(
          updated.cartClearedReason ||
            "Some cart items were removed because they conflict with your updated diet or allergens."
        );
      }
      setTimeout(() => setSuccess(""), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  }

  async function handleCreateToken() {
    if (!profile) return;
    setTokenCreating(true);
    setTokenError("");
    setNewToken(null);
    try {
      const res = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: profile.diet,
          allergens: profile.allergens,
          city: profile.city || "Bengaluru",
          budget: profile.budget,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        setTokenError(data.error || "Could not create token");
        return;
      }
      const data = await res.json();
      setNewToken(data.token);
      await fetchTokens();
    } catch {
      setTokenError("Could not create token. Please try again.");
    } finally {
      setTokenCreating(false);
    }
  }

  async function handleRevokeToken(tokenId: string) {
    setRevoking(tokenId);
    setTokenError("");
    try {
      const res = await fetch(`/api/tokens/${encodeURIComponent(tokenId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json();
        setTokenError(data.error || "Could not revoke token");
        return;
      }
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
      if (newToken) setNewToken(null);
    } catch {
      setTokenError("Could not revoke token.");
    } finally {
      setRevoking(null);
    }
  }

  function toggleAllergen(value: string) {
    setFormData((prev) => ({
      ...prev,
      allergens: prev.allergens.includes(value)
        ? prev.allergens.filter((a) => a !== value)
        : [...prev.allergens, value],
    }));
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-neutral-50 text-neutral-700">
        Loading...
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-neutral-50 text-neutral-900">
        <div className="text-center">
          <p className="mb-4">Not authenticated</p>
          <Link
            href="/auth/login"
            className="inline-block px-5 py-2.5 rounded-xl bg-neutral-950 hover:bg-neutral-800 text-white text-sm font-semibold transition"
          >
            Sign in
          </Link>
        </div>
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
          <button
            onClick={handleLogout}
            className="px-5 py-2.5 rounded-xl bg-neutral-950 hover:bg-neutral-800 text-white text-sm font-semibold transition cursor-pointer"
          >
            Log out
          </button>
        </div>
      </header>

      <main className="flex-1 p-4 sm:p-6">
        <div className="max-w-2xl mx-auto py-8 space-y-6">
          <h1 className="text-3xl font-bold text-neutral-950">Your Profile</h1>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm">
              {error}
            </div>
          )}

          {success && (
            <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-xl text-sm">
              {success}
            </div>
          )}

          {cartClearedBanner && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 rounded-xl text-sm flex items-start justify-between gap-3">
              <span>⚠️ {cartClearedBanner}</span>
              <button
                type="button"
                onClick={() => setCartClearedBanner("")}
                className="text-amber-700 hover:text-amber-950 shrink-0 font-bold cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

          {/* Profile card */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 sm:p-8">
            {/* Email */}
            <div className="mb-5 pb-5 border-b border-neutral-100">
              <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">Email</p>
              <p className="text-neutral-900 font-medium">{profile.email || "No email set"}</p>
            </div>

            {!editing ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mb-5">
                  <div>
                    <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">City</p>
                    <p className="text-neutral-900">{profile.city || "Not set"}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">Diet</p>
                    <p className="text-neutral-900 capitalize">{profile.diet}</p>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">
                      Delivery Address
                    </p>
                    <p className="text-neutral-900">{profile.address || "Not set"}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">Budget</p>
                    <p className="text-neutral-900">₹{profile.budget}</p>
                  </div>
                </div>

                {/* Allergens chips */}
                <div className="mb-6">
                  <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-2">Allergens</p>
                  {profile.allergens.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {profile.allergens.map((a) => (
                        <span
                          key={a}
                          className="px-3 py-1 rounded-full bg-orange-100 text-[#D95004] text-sm font-medium"
                        >
                          {a}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-sm text-neutral-500">None saved</span>
                  )}
                </div>

                <button
                  onClick={() => setEditing(true)}
                  className="w-full bg-[#F25C05] hover:bg-[#D95004] text-white font-semibold py-2.5 rounded-xl transition cursor-pointer"
                >
                  Edit Profile
                </button>
              </>
            ) : (
              <div className="space-y-5">
                {/* City */}
                <div>
                  <label className="block text-sm font-semibold text-neutral-800 mb-2">City</label>
                  <div className="grid grid-cols-3 gap-2">
                    {CITIES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setFormData({ ...formData, city: c })}
                        className={`px-3 py-2 rounded-xl border text-sm font-medium transition cursor-pointer ${
                          formData.city === c
                            ? "border-[#F25C05] bg-orange-50 text-[#D95004]"
                            : "border-neutral-300 text-neutral-700 hover:border-neutral-400"
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Address */}
                <div>
                  <label className="block text-sm font-semibold text-neutral-800 mb-1">Address</label>
                  <input
                    type="text"
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    className="w-full px-4 py-2.5 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05] text-sm"
                    placeholder="House/flat, street, area, 6-digit pincode"
                  />
                </div>

                {/* Diet */}
                <div>
                  <label className="block text-sm font-semibold text-neutral-800 mb-2">Diet</label>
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
                          formData.diet === d.value
                            ? "border-[#F25C05] bg-orange-50"
                            : "border-neutral-300 hover:border-neutral-400"
                        }`}
                      >
                        <input
                          type="radio"
                          name="edit-diet"
                          value={d.value}
                          checked={formData.diet === d.value}
                          onChange={() => setFormData({ ...formData, diet: d.value })}
                          className="accent-[#F25C05]"
                        />
                        <span className="text-sm font-medium text-neutral-800">{d.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Allergens */}
                <div>
                  <label className="block text-sm font-semibold text-neutral-800 mb-2">Allergens</label>
                  <div className="flex flex-wrap gap-2">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const selected = formData.allergens.includes(a.value);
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
                  </div>
                </div>

                {/* Budget */}
                <div>
                  <label className="block text-sm font-semibold text-neutral-800 mb-1">Budget (₹)</label>
                  <input
                    type="number"
                    value={formData.budget}
                    onChange={(e) =>
                      setFormData({ ...formData, budget: parseFloat(e.target.value) || 0 })
                    }
                    className="w-full px-4 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05] text-sm"
                    min="0"
                  />
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    onClick={handleSave}
                    className="flex-1 bg-[#F25C05] hover:bg-[#D95004] text-white font-semibold py-2.5 rounded-xl transition cursor-pointer"
                  >
                    Save Changes
                  </button>
                  <button
                    onClick={() => setEditing(false)}
                    className="flex-1 bg-neutral-950 hover:bg-neutral-800 text-white font-semibold py-2.5 rounded-xl transition cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* API Token section */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 sm:p-8">
            <h2 className="text-lg font-bold text-neutral-950 mb-4">API / MCP Token</h2>

            {tokenError && (
              <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded-xl text-sm mb-3">
                {tokenError}
              </div>
            )}

            {newToken && (
              <div className="bg-green-50 border border-green-200 rounded-xl p-4 mb-4">
                <p className="text-xs font-semibold text-green-800 mb-1">New token (copy now — shown once):</p>
                <code className="block break-all text-xs text-green-900 font-mono bg-green-100 p-2 rounded-lg">
                  {newToken}
                </code>
              </div>
            )}

            {tokensLoading ? (
              <p className="text-sm text-neutral-500">Loading tokens...</p>
            ) : tokens.length === 0 ? (
              <p className="text-sm text-neutral-500 mb-4">No active token.</p>
            ) : (
              <ul className="space-y-2 mb-4">
                {tokens.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-neutral-50 border border-neutral-200"
                  >
                    <div className="text-xs text-neutral-700">
                      <p className="font-semibold">Created: {new Date(t.createdAt).toLocaleDateString()}</p>
                      <p className="text-neutral-500">Expires: {new Date(t.expiresAt).toLocaleDateString()}</p>
                    </div>
                    <button
                      type="button"
                      disabled={revoking === t.id}
                      onClick={() => handleRevokeToken(t.id)}
                      className="px-3 py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-100 transition cursor-pointer disabled:opacity-50"
                    >
                      {revoking === t.id ? "Revoking..." : "Revoke"}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <button
              type="button"
              disabled={tokenCreating}
              onClick={handleCreateToken}
              className="w-full bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-400 text-white font-semibold py-2.5 rounded-xl transition cursor-pointer"
            >
              {tokenCreating ? "Creating..." : "Create API Token"}
            </button>
          </div>

          <div className="text-center">
            <Link href="/" className="text-[#F25C05] hover:underline font-medium text-sm">
              ← Back to home
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
