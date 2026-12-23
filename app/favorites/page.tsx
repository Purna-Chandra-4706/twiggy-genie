"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import ProfileMenu from "../components/ProfileMenu";

export default function FavoritesPage() {
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 text-neutral-900">
      <header className="w-full bg-[#F25C05]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-20 flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-2.5 text-white">
            <span className="w-9 h-9 rounded-xl bg-white flex items-center justify-center shadow-sm">
              <svg
                className="w-5 h-5 text-[#F25C05]"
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

          <ProfileMenu onLogout={handleLogout} />
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-5 sm:px-8 py-14">
        <div className="bg-white rounded-2xl border border-neutral-200 p-10 text-center shadow-sm">
          <h1 className="text-2xl font-bold text-neutral-950 mb-2">Favorites</h1>
          <p className="text-neutral-600 text-sm mb-6">
            Saving favorite dishes and restaurants is coming soon.
          </p>
          <Link
            href="/"
            className="inline-block px-6 py-2.5 rounded-xl bg-[#F25C05] hover:bg-[#D95004] text-white text-sm font-semibold transition"
          >
            Back to home
          </Link>
        </div>
      </main>
    </div>
  );
}
