"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface AuthDrawerProps {
  open: boolean;
  initialMode?: "login" | "signup";
  onClose: () => void;
  onAuthSuccess: () => void;
}

function EyeIcon({ open }: { open: boolean }) {
  return open ? (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  );
}

export default function AuthDrawer({
  open,
  initialMode = "login",
  onClose,
  onAuthSuccess,
}: AuthDrawerProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError("");
      setMessage("");
      setShowPassword(false);
      setShowConfirm(false);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  function switchMode(nextMode: "login" | "signup") {
    setMode(nextMode);
    setError("");
    setMessage("");
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirm(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);

    try {
      if (mode === "signup") {
        if (password !== confirmPassword) {
          setError("Passwords do not match");
          return;
        }

        const res = await fetch("/api/auth/signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });

        if (!res.ok) {
          const data = await res.json();
          setError(data.error || "Signup failed");
          return;
        }

        // Auto-login after signup
        const loginRes = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });

        if (!loginRes.ok) {
          setMode("login");
          setPassword("");
          setConfirmPassword("");
          setMessage("Account created. Please log in.");
          return;
        }

        onAuthSuccess();
        onClose();
        router.push("/setup");
        return;
      }

      // Login
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Invalid email or password");
        return;
      }

      // Check profile completeness
      const completeRes = await fetch("/api/profile/complete", { cache: "no-store" });
      if (completeRes.ok) {
        const { complete } = await completeRes.json();
        onAuthSuccess();
        onClose();
        if (!complete) {
          router.push("/setup");
        }
        // If complete, let caller handle navigation (onAuthSuccess)
        return;
      }

      onAuthSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className={`fixed inset-0 z-50 transition-opacity duration-300 ${
        open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
      }`}
      aria-hidden={!open}
    >
      {/* Dimmed backdrop */}
      <div
        className="absolute inset-0 bg-neutral-950/60"
        onClick={onClose}
      />

      {/* Right slide-over drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={mode === "login" ? "Login" : "Sign up"}
        className={`absolute right-0 top-0 h-full w-full max-w-[460px] bg-white shadow-2xl overflow-y-auto transition-transform duration-300 ease-out ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="px-8 sm:px-10 py-8 flex flex-col min-h-full">
          {/* Close button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 -ml-2 mb-6 rounded-full text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 flex items-center justify-center transition cursor-pointer"
          >
            <svg
              className="w-6 h-6"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>

          {/* Header */}
          <div className="flex items-start justify-between gap-4 mb-8">
            <div>
              <h2 className="text-3xl font-bold text-neutral-950 tracking-tight">
                {mode === "login" ? "Login" : "Sign up"}
              </h2>
              <p className="text-sm text-neutral-700 mt-2">
                or{" "}
                <button
                  type="button"
                  onClick={() =>
                    switchMode(mode === "login" ? "signup" : "login")
                  }
                  className="text-[#F25C05] font-semibold hover:underline cursor-pointer"
                >
                  {mode === "login"
                    ? "create an account"
                    : "login to your account"}
                </button>
              </p>
              <div className="w-8 h-0.5 bg-neutral-950 mt-5" />
            </div>

            <div className="w-20 h-20 rounded-full bg-orange-50 flex items-center justify-center shrink-0">
              <svg
                className="w-10 h-10 text-[#F25C05]"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 2c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7Z" />
                <circle cx="18.5" cy="18.5" r="2" />
              </svg>
            </div>
          </div>

          {message && (
            <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-xl mb-4 text-sm">
              {message}
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl mb-4 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="drawer-email"
                className="block text-sm font-medium text-neutral-800 mb-1"
              >
                Email
              </label>
              <input
                id="drawer-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-none focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                placeholder="you@example.com"
                required
              />
            </div>

            <div>
              <label
                htmlFor="drawer-password"
                className="block text-sm font-medium text-neutral-800 mb-1"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="drawer-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-4 py-3 pr-11 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-none focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                  placeholder="••••••••"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-neutral-800 transition cursor-pointer"
                >
                  <EyeIcon open={showPassword} />
                </button>
              </div>
            </div>

            {mode === "signup" && (
              <div>
                <label
                  htmlFor="drawer-confirm-password"
                  className="block text-sm font-medium text-neutral-800 mb-1"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="drawer-confirm-password"
                    type={showConfirm ? "text" : "password"}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-4 py-3 pr-11 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-none focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                    placeholder="••••••••"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-neutral-800 transition cursor-pointer"
                  >
                    <EyeIcon open={showConfirm} />
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#F25C05] hover:bg-[#D95004] disabled:bg-orange-300 text-white font-bold uppercase tracking-wide py-3.5 rounded-none transition cursor-pointer disabled:cursor-not-allowed mt-2"
            >
              {loading
                ? mode === "login"
                  ? "Logging in..."
                  : "Creating..."
                : mode === "login"
                ? "Login"
                : "Sign up"}
            </button>
          </form>

          <p className="text-xs text-neutral-500 mt-4 leading-relaxed">
            By continuing, you agree to Twiggy Genie&apos;s privacy and account
            terms.
          </p>
        </div>
      </aside>
    </div>
  );
}
