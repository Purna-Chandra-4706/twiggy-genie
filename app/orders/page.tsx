"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import ProfileMenu from "../components/ProfileMenu";

interface OrderSummary {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: string;
  total: number;
  etaMinutes: number | null;
  placedAt: string;
  canCancel: boolean;
}

const STATUS_BADGE: Record<string, string> = {
  PLACED: "bg-orange-50 text-[#D95004]",
  ACCEPTED: "bg-blue-50 text-blue-700",
  PREPARING: "bg-amber-50 text-amber-800",
  OUT_FOR_DELIVERY: "bg-indigo-50 text-indigo-700",
  DELIVERED: "bg-green-50 text-green-700",
  CANCELLED: "bg-neutral-100 text-neutral-600",
};

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/orders", { cache: "no-store" });
      if (res.status === 401) {
        router.push("/auth/login");
        return;
      }
      if (!res.ok) {
        setError("Failed to load order history.");
        return;
      }
      const data = await res.json();
      setOrders(data.orders || []);
    } catch {
      setError("Failed to load order history.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  async function handleCancel(orderId: string) {
    setError("");
    setCancellingId(orderId);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not cancel order.");
        return;
      }
      await loadOrders();
    } catch {
      setError("Could not cancel order.");
    } finally {
      setCancellingId(null);
    }
  }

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

      <main className="flex-1 max-w-4xl w-full mx-auto px-5 sm:px-8 py-10">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-3xl font-bold text-neutral-950">Order History</h1>
          <Link
            href="/chat"
            className="text-sm font-semibold text-[#F25C05] hover:underline"
          >
            Order with Genie →
          </Link>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl mb-4 text-sm">
            {error}
          </div>
        )}

        {loading ? (
          <p className="text-neutral-600 text-sm">Loading orders...</p>
        ) : orders.length === 0 ? (
          <div className="bg-white rounded-2xl border border-neutral-200 p-10 text-center shadow-sm">
            <p className="text-neutral-600 mb-4">You haven&apos;t placed any orders yet.</p>
            <Link
              href="/"
              className="inline-block px-6 py-2.5 rounded-xl bg-[#F25C05] hover:bg-[#D95004] text-white text-sm font-semibold transition"
            >
              Start ordering
            </Link>
          </div>
        ) : (
          <ul className="space-y-4">
            {orders.map((order) => (
              <li
                key={order.id}
                className="bg-white rounded-2xl border border-neutral-200 p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2.5 mb-1">
                    <h2 className="text-lg font-bold text-neutral-950">
                      {order.restaurantName}
                    </h2>
                    <span
                      className={`text-[11px] font-bold uppercase tracking-wide px-2.5 py-0.5 rounded-full ${
                        STATUS_BADGE[order.status] ?? "bg-neutral-100 text-neutral-700"
                      }`}
                    >
                      {order.status.replaceAll("_", " ")}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500">
                    {order.id} · {new Date(order.placedAt).toLocaleString()}
                    {order.etaMinutes ? ` · ~${order.etaMinutes} min ETA` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-base font-extrabold text-neutral-950">
                    ₹{order.total}
                  </span>
                  {order.canCancel && (
                    <button
                      type="button"
                      disabled={cancellingId === order.id}
                      onClick={() => handleCancel(order.id)}
                      className="px-4 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    >
                      {cancellingId === order.id ? "Cancelling..." : "Cancel"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
