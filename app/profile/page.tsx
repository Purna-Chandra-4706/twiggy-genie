"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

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

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [formData, setFormData] = useState({
    address: "",
    city: "",
    diet: "veg",
    allergens: [] as string[],
    budget: 500,
  });

  useEffect(() => {
    fetchProfile();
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  async function handleSave() {
    setError("");
    setSuccess("");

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
      setTimeout(() => setSuccess(""), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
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
          <Link href="/" className="text-white text-2xl font-bold tracking-tight">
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
        <div className="max-w-2xl mx-auto py-8">
          <h1 className="text-3xl font-bold text-neutral-950 mb-6">Your Profile</h1>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl mb-4 text-sm">
              {error}
            </div>
          )}

          {success && (
            <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-xl mb-4 text-sm">
              {success}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 sm:p-8">
            <div className="mb-6">
              <h2 className="text-sm font-medium text-neutral-500 mb-1">Email</h2>
              <p className="text-neutral-900 font-medium">{profile.email || "No email set"}</p>
            </div>

            {editing ? (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-neutral-800 mb-1">
                    Address
                  </label>
                  <input
                    type="text"
                    value={formData.address}
                    onChange={(e) =>
                      setFormData({ ...formData, address: e.target.value })
                    }
                    className="w-full px-4 py-2.5 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                    placeholder="123 Main St"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-neutral-800 mb-1">
                    City
                  </label>
                  <input
                    type="text"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    className="w-full px-4 py-2.5 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                    placeholder="Bengaluru"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-neutral-800 mb-1">
                    Diet
                  </label>
                  <select
                    value={formData.diet}
                    onChange={(e) => setFormData({ ...formData, diet: e.target.value })}
                    className="w-full px-4 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                  >
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-neutral-800 mb-1">
                    Budget (₹)
                  </label>
                  <input
                    type="number"
                    value={formData.budget}
                    onChange={(e) =>
                      setFormData({ ...formData, budget: parseFloat(e.target.value) })
                    }
                    className="w-full px-4 py-2.5 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                    min="0"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-neutral-800 mb-1">
                    Allergens (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={formData.allergens.join(", ")}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        allergens: e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter((s) => s),
                      })
                    }
                    className="w-full px-4 py-2.5 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                    placeholder="peanut, dairy, gluten"
                  />
                  <p className="text-xs text-neutral-500 mt-1">
                    Valid: dairy, egg, gluten, peanut, shellfish, soy, tree_nut
                  </p>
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
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mb-6">
                  <div>
                    <h3 className="text-sm font-medium text-neutral-500 mb-1">Address</h3>
                    <p className="text-neutral-900">{profile.address || "Not set"}</p>
                  </div>
                  <div>
                    <h3 className="text-sm font-medium text-neutral-500 mb-1">City</h3>
                    <p className="text-neutral-900">{profile.city || "Not set"}</p>
                  </div>
                  <div>
                    <h3 className="text-sm font-medium text-neutral-500 mb-1">Diet</h3>
                    <p className="text-neutral-900 capitalize">{profile.diet}</p>
                  </div>
                  <div>
                    <h3 className="text-sm font-medium text-neutral-500 mb-1">Budget</h3>
                    <p className="text-neutral-900">₹{profile.budget}</p>
                  </div>
                </div>

                <div className="mb-6">
                  <h3 className="text-sm font-medium text-neutral-500 mb-1">Allergens</h3>
                  <p className="text-neutral-900">
                    {profile.allergens.length > 0 ? profile.allergens.join(", ") : "None"}
                  </p>
                </div>

                <button
                  onClick={() => setEditing(true)}
                  className="w-full bg-[#F25C05] hover:bg-[#D95004] text-white font-semibold py-2.5 rounded-xl transition cursor-pointer"
                >
                  Edit Profile
                </button>
              </>
            )}
          </div>

          <div className="mt-6 text-center">
            <Link href="/" className="text-[#F25C05] hover:underline font-medium text-sm">
              ← Back to home
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
