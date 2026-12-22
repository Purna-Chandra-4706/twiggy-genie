"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import AuthDrawer from "./components/AuthDrawer";

const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
];

type AuthState = "loading" | "signed-in" | "signed-out";

export default function Home() {
  const router = useRouter();
  const [authState, setAuthState] = useState<AuthState>("loading");
  const [city, setCity] = useState("Bengaluru");
  const [craving, setCraving] = useState("");
  const [showChatMessage, setShowChatMessage] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const checkSession = useCallback(async () => {
    try {
      const res = await fetch("/api/profile", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setAuthState("signed-in");
        if (data.city && CITIES.includes(data.city)) {
          setCity(data.city);
        }
        return true;
      }
      setAuthState("signed-out");
      return false;
    } catch {
      setAuthState("signed-out");
      return false;
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthState("signed-out");
    setShowChatMessage(false);
    router.refresh();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    let currentState = authState;
    if (currentState === "loading") {
      try {
        const res = await fetch("/api/profile", { cache: "no-store" });
        currentState = res.ok ? "signed-in" : "signed-out";
        setAuthState(currentState);
      } catch {
        currentState = "signed-out";
        setAuthState("signed-out");
      }
    }

    if (currentState !== "signed-in") {
      setDrawerOpen(true);
      return;
    }

    setShowChatMessage(true);
  }

  return (
    <div className="min-h-screen flex flex-col bg-white text-neutral-900">
      {/* Full-width orange hero section */}
      <section className="relative w-full bg-[#F25C05] overflow-hidden">
        {/* Left decorative food image (desktop) */}
        <img
          src="/hero-food-left.jpg"
          alt=""
          aria-hidden="true"
          className="hidden lg:block pointer-events-none select-none absolute left-0 top-1/2 -translate-y-1/2 w-[300px] xl:w-[360px] max-w-[26vw] h-auto object-cover"
          style={{
            WebkitMaskImage:
              "linear-gradient(to right, black 62%, transparent 100%), linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)",
            WebkitMaskComposite: "source-in",
            maskImage:
              "linear-gradient(to right, black 62%, transparent 100%), linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)",
            maskComposite: "intersect",
          }}
        />

        {/* Right decorative food image (desktop) */}
        <img
          src="/hero-food-right.jpg"
          alt=""
          aria-hidden="true"
          className="hidden lg:block pointer-events-none select-none absolute right-0 top-1/2 -translate-y-1/2 w-[300px] xl:w-[360px] max-w-[26vw] h-auto object-cover"
          style={{
            WebkitMaskImage:
              "linear-gradient(to left, black 62%, transparent 100%), linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)",
            WebkitMaskComposite: "source-in",
            maskImage:
              "linear-gradient(to left, black 62%, transparent 100%), linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)",
            maskComposite: "intersect",
          }}
        />

        <div className="relative z-10">
          <header className="max-w-6xl mx-auto px-5 sm:px-8 h-20 sm:h-24 flex items-center justify-between">
            <Link
              href="/"
              className="inline-flex items-center gap-3 text-white group"
            >
              <span className="w-10 h-10 rounded-xl bg-white flex items-center justify-center shadow-sm">
                <svg
                  className="w-6 h-6 text-[#F25C05]"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M12 2c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7Z" />
                  <circle cx="18.5" cy="18.5" r="2" />
                </svg>
              </span>
              <span className="text-2xl font-extrabold tracking-tight">
                Twiggy Genie
              </span>
            </Link>

            <nav className="flex items-center gap-3">
              {authState === "signed-in" ? (
                <>
                  <Link
                    href="/profile"
                    className="px-5 py-2.5 rounded-xl border border-white/80 hover:bg-white/15 text-white text-sm font-semibold transition"
                  >
                    Profile
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="px-6 py-2.5 rounded-xl bg-neutral-950 hover:bg-neutral-800 text-white text-sm font-semibold transition cursor-pointer"
                  >
                    Log out
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="px-6 py-2.5 rounded-xl bg-neutral-950 hover:bg-neutral-800 text-white text-sm font-semibold transition cursor-pointer"
                >
                  Sign in
                </button>
              )}
            </nav>
          </header>

          <div className="max-w-4xl mx-auto px-5 sm:px-8 pt-10 pb-12 sm:pt-14 sm:pb-14 text-center">
            <h1 className="text-4xl sm:text-5xl md:text-[54px] font-extrabold text-white tracking-tight leading-[1.1] mb-9">
              Tell us what you&apos;re
              <br className="hidden sm:block" /> craving.
            </h1>

            <form
              onSubmit={handleSubmit}
              className="flex flex-col sm:flex-row gap-3.5 max-w-3xl mx-auto"
            >
              {/* City dropdown box */}
              <div className="bg-white rounded-2xl shadow-sm sm:w-56 shrink-0 flex items-center px-4 h-14">
                <label htmlFor="city-select" className="sr-only">
                  City
                </label>
                <svg
                  className="w-5 h-5 text-[#F25C05] shrink-0 mr-2.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
                <select
                  id="city-select"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full h-full bg-transparent text-neutral-900 font-semibold text-sm sm:text-base focus:outline-none cursor-pointer"
                >
                  {CITIES.map((cityName) => (
                    <option
                      key={cityName}
                      value={cityName}
                      className="text-neutral-900 bg-white"
                    >
                      {cityName}
                    </option>
                  ))}
                </select>
              </div>

              {/* Craving request box */}
              <div className="bg-white rounded-2xl shadow-sm flex-1 flex items-center pl-5 pr-2 h-14">
                <label htmlFor="craving-input" className="sr-only">
                  What are you craving?
                </label>
                <input
                  id="craving-input"
                  type="text"
                  value={craving}
                  onChange={(e) => {
                    setCraving(e.target.value);
                    if (showChatMessage) setShowChatMessage(false);
                  }}
                  placeholder="Spicy veg under ₹300"
                  className="w-full h-full bg-transparent text-neutral-900 placeholder:text-neutral-500 text-sm sm:text-base font-medium focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Submit craving"
                  className="ml-2 w-10 h-10 rounded-xl hover:bg-neutral-100 text-neutral-600 hover:text-neutral-950 flex items-center justify-center shrink-0 transition cursor-pointer"
                >
                  <svg
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                </button>
              </div>
            </form>

            {showChatMessage && authState === "signed-in" && (
              <div
                role="status"
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-neutral-950 text-white text-sm font-semibold shadow-sm"
              >
                Chat coming soon
              </div>
            )}
          </div>

          {/* Three white feature cards inside the orange hero */}
          <div className="max-w-5xl mx-auto px-5 sm:px-8 pb-14 sm:pb-16">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Card 1: Diet protection */}
              <button
                type="button"
                onClick={() => {
                  if (authState === "signed-in") {
                    router.push("/profile");
                  } else {
                    setDrawerOpen(true);
                  }
                }}
                className="text-left bg-white rounded-3xl p-6 sm:p-7 flex flex-col justify-between min-h-[210px] shadow-md hover:-translate-y-0.5 transition group cursor-pointer"
              >
                <div>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-neutral-800 tracking-tight uppercase">
                    Diet Filter
                  </h2>
                  <p className="text-sm font-semibold text-neutral-500 mt-1 uppercase tracking-wide">
                    Veg, Jain, Egg &amp; Non-Veg
                  </p>
                  <span className="inline-block mt-3 text-[11px] font-bold uppercase tracking-wider text-[#F25C05] bg-orange-50 px-3 py-1 rounded-full">
                    Filtering coming soon
                  </span>
                </div>
                <div className="mt-6 flex items-center justify-between">
                  <span className="w-10 h-10 rounded-full bg-[#F25C05] text-white flex items-center justify-center group-hover:bg-[#D95004] transition">
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 12h14" />
                      <path d="m12 5 7 7-7 7" />
                    </svg>
                  </span>
                  <span className="w-14 h-14 rounded-2xl bg-green-50 text-green-600 flex items-center justify-center">
                    <svg
                      className="w-7 h-7"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
                      <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
                    </svg>
                  </span>
                </div>
              </button>

              {/* Card 2: Allergy protection */}
              <button
                type="button"
                onClick={() => {
                  if (authState === "signed-in") {
                    router.push("/profile");
                  } else {
                    setDrawerOpen(true);
                  }
                }}
                className="text-left bg-white rounded-3xl p-6 sm:p-7 flex flex-col justify-between min-h-[210px] shadow-md hover:-translate-y-0.5 transition group cursor-pointer"
              >
                <div>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-neutral-800 tracking-tight uppercase">
                    Allergy Guard
                  </h2>
                  <p className="text-sm font-semibold text-neutral-500 mt-1 uppercase tracking-wide">
                    Block Unsafe Ingredients
                  </p>
                  <span className="inline-block mt-3 text-[11px] font-bold uppercase tracking-wider text-[#F25C05] bg-orange-50 px-3 py-1 rounded-full">
                    Filtering coming soon
                  </span>
                </div>
                <div className="mt-6 flex items-center justify-between">
                  <span className="w-10 h-10 rounded-full bg-[#F25C05] text-white flex items-center justify-center group-hover:bg-[#D95004] transition">
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 12h14" />
                      <path d="m12 5 7 7-7 7" />
                    </svg>
                  </span>
                  <span className="w-14 h-14 rounded-2xl bg-orange-50 text-[#F25C05] flex items-center justify-center">
                    <svg
                      className="w-7 h-7"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                  </span>
                </div>
              </button>

              {/* Card 3: Confirm before order */}
              <div className="bg-white rounded-3xl p-6 sm:p-7 flex flex-col justify-between min-h-[210px] shadow-md">
                <div>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-neutral-800 tracking-tight uppercase">
                    Confirm First
                  </h2>
                  <p className="text-sm font-semibold text-neutral-500 mt-1 uppercase tracking-wide">
                    Review Before Ordering
                  </p>
                  <span className="inline-block mt-3 text-[11px] font-bold uppercase tracking-wider text-neutral-600 bg-neutral-100 px-3 py-1 rounded-full">
                    Coming soon
                  </span>
                </div>
                <div className="mt-6 flex items-center justify-between">
                  <span className="w-10 h-10 rounded-full bg-neutral-200 text-neutral-500 flex items-center justify-center">
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 12h14" />
                      <path d="m12 5 7 7-7 7" />
                    </svg>
                  </span>
                  <span className="w-14 h-14 rounded-2xl bg-neutral-100 text-neutral-700 flex items-center justify-center">
                    <svg
                      className="w-7 h-7"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect width="16" height="20" x="4" y="2" rx="2" />
                      <path d="m9 12 2 2 4-4" />
                      <path d="M8 6h8" />
                    </svg>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* White protection summary section */}
      <main className="flex-1 w-full bg-white">
        <section className="max-w-4xl mx-auto px-5 sm:px-8 py-14 sm:py-16">
          <ul className="divide-y divide-neutral-200">
            <li className="py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-base text-neutral-800">
                <strong className="font-semibold text-neutral-950">
                  Diet protection:
                </strong>{" "}
                Save your veg, Jain, eggetarian, or non-veg preference in your profile.
              </p>
              <span className="inline-block w-fit text-xs font-semibold uppercase tracking-wide text-[#F25C05] bg-orange-50 px-3 py-1 rounded-full shrink-0">
                Filtering coming soon
              </span>
            </li>

            <li className="py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-base text-neutral-800">
                <strong className="font-semibold text-neutral-950">
                  Allergy protection:
                </strong>{" "}
                Store allergens like peanut, dairy, or gluten in your profile.
              </p>
              <span className="inline-block w-fit text-xs font-semibold uppercase tracking-wide text-[#F25C05] bg-orange-50 px-3 py-1 rounded-full shrink-0">
                Filtering coming soon
              </span>
            </li>

            <li className="py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-base text-neutral-800">
                <strong className="font-semibold text-neutral-950">
                  Confirm before order:
                </strong>{" "}
                Review every item and total before any order is placed.
              </p>
              <span className="inline-block w-fit text-xs font-semibold uppercase tracking-wide text-neutral-600 bg-neutral-100 px-3 py-1 rounded-full shrink-0">
                Coming soon
              </span>
            </li>
          </ul>
        </section>
      </main>

      <AuthDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onAuthSuccess={() => {
          checkSession();
          router.refresh();
        }}
      />
    </div>
  );
}
