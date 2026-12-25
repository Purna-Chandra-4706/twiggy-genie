"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import ProfileMenu from "../components/ProfileMenu";
import OrderTrackingCard from "../components/OrderTrackingCard";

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

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/orders", { cache: "no-store" });
      if (res.status === 401) {
        router.push("/auth/login");
        return;
      }
      if (!res.ok) {
        setError("Failed to load orders.");
        return;
      }
      const data = await res.json();
      setOrders(Array.isArray(data.orders) ? data.orders : []);
    } catch {
      setError("Failed to load orders.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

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
          <h1 className="text-3xl font-bold text-neutral-950">My Orders</h1>
          <Link
            href="/chat"
            className="text-sm font-semibold text-[#F25C05] hover:underline"
          >
            Order with Genie →
          </Link>
        </div>

        {error && (
          <div className="mb-4 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
            {error}
          </div>
        )}

        {loading ? (
          <p className="text-sm text-neutral-600">Loading orders...</p>
        ) : orders.length === 0 ? (
          <div className="bg-white rounded-2xl border border-neutral-200 p-10 text-center shadow-sm">
            <p className="text-neutral-700 font-semibold mb-2">No orders yet</p>
            <p className="text-neutral-500 text-sm mb-6">
              Place your first order with Genie to track it live here.
            </p>
            <Link
              href="/chat"
              className="inline-block px-6 py-2.5 rounded-xl bg-[#F25C05] hover:bg-[#D95004] text-white text-sm font-semibold transition"
            >
              Start chatting
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {orders.map((order) => (
              <OrderTrackingCard key={order.id} orderId={order.id} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
