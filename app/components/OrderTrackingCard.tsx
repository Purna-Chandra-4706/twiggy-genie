"use client";

import { useCallback, useEffect, useState } from "react";

export interface TrackedOrderItem {
  dishId?: string;
  name: string;
  quantity: number;
  lineTotal: number;
}

export interface TrackedOrder {
  id: string;
  restaurantName: string;
  status: string;
  total: number;
  etaMinutes: number | null;
  placedAt: string;
  canCancel: boolean;
  items: TrackedOrderItem[];
}

const STEPS = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { key: "DELIVERED", label: "Delivered" },
] as const;

const TERMINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);
const CANCELLABLE_STATUSES = new Set(["PLACED", "ACCEPTED", "PREPARING"]);

interface Props {
  orderId: string;
  initialOrder?: TrackedOrder | null;
  onOrderUpdated?: (order: TrackedOrder) => void;
}

export default function OrderTrackingCard({
  orderId,
  initialOrder = null,
  onOrderUpdated,
}: Props) {
  const [order, setOrder] = useState<TrackedOrder | null>(initialOrder);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  const fetchOrder = useCallback(async () => {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      const mapped: TrackedOrder = {
        id: data.id,
        restaurantName: data.restaurant?.name || data.restaurantName || "Restaurant",
        status: data.status,
        total: Number(data.total ?? 0),
        etaMinutes: data.etaMinutes ?? null,
        placedAt: data.placedAt,
        canCancel:
          typeof data.canCancel === "boolean"
            ? data.canCancel
            : CANCELLABLE_STATUSES.has(data.status),
        items: Array.isArray(data.items)
          ? data.items.map((it: Record<string, unknown>) => ({
              dishId: it.dishId ? String(it.dishId) : undefined,
              name: String(it.name ?? it.dishName ?? "Item"),
              quantity: Number(it.quantity ?? 1),
              lineTotal: Number(it.lineTotal ?? Number(it.unitPrice ?? 0) * Number(it.quantity ?? 1)),
            }))
          : [],
      };
      setOrder(mapped);
      onOrderUpdated?.(mapped);
      return mapped;
    } catch {
      return null;
    }
  }, [orderId, onOrderUpdated]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setInterval> | null = null;

    async function start() {
      const latest = await fetchOrder();
      if (!active) return;
      if (latest && TERMINAL_STATUSES.has(latest.status)) return;

      timer = setInterval(async () => {
        if (!active) return;
        const next = await fetchOrder();
        if (next && TERMINAL_STATUSES.has(next.status) && timer) {
          clearInterval(timer);
          timer = null;
        }
      }, 5000);
    }

    start();
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [fetchOrder]);

  async function handleCancel() {
    setError("");
    setCancelling(true);
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderId)}/cancel`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not cancel order.");
        return;
      }
      await fetchOrder();
    } catch {
      setError("Could not cancel order.");
    } finally {
      setCancelling(false);
    }
  }

  if (!order) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 text-xs text-neutral-500">
        Loading order status...
      </div>
    );
  }

  const isCancelled = order.status === "CANCELLED";
  const currentIdx = STEPS.findIndex((s) => s.key === order.status);
  const canCancel = CANCELLABLE_STATUSES.has(order.status) && order.canCancel;
  const progressPercent =
    isCancelled || currentIdx < 0 ? 0 : (currentIdx / (STEPS.length - 1)) * 100;

  return (
    <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white shadow-sm p-4 space-y-3 text-left">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wide text-[#F25C05]">
            Live Order Tracking
          </p>
          <p className="text-sm font-extrabold text-neutral-950 truncate">
            {order.restaurantName}
          </p>
          <p className="text-[11px] text-neutral-500 font-mono truncate">
            {order.id}
          </p>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
            isCancelled
              ? "bg-neutral-100 text-neutral-600"
              : order.status === "DELIVERED"
              ? "bg-green-50 text-green-700"
              : "bg-orange-50 text-[#D95004]"
          }`}
        >
          {order.status.replaceAll("_", " ")}
        </span>
      </div>

      {/* 5-step progress bar */}
      {!isCancelled ? (
        <div className="space-y-2 pt-1">
          <div className="relative h-2 rounded-full bg-neutral-200 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                order.status === "DELIVERED" ? "bg-green-600" : "bg-[#F25C05]"
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="grid grid-cols-5 gap-1 text-[10px] leading-tight">
            {STEPS.map((step, idx) => {
              const reached = idx <= currentIdx;
              return (
                <span
                  key={step.key}
                  className={`${
                    idx === 0
                      ? "text-left"
                      : idx === STEPS.length - 1
                      ? "text-right"
                      : "text-center"
                  } ${
                    reached ? "font-bold text-neutral-900" : "text-neutral-400"
                  }`}
                >
                  {step.label}
                </span>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="text-xs text-neutral-600 bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-2">
          This order was cancelled.
        </p>
      )}

      {/* Items */}
      {order.items.length > 0 && (
        <ul className="border-t border-neutral-100 pt-2 space-y-1 text-xs text-neutral-700">
          {order.items.map((item, idx) => (
            <li key={`${item.name}-${idx}`} className="flex justify-between gap-2">
              <span className="truncate">
                {item.quantity}x {item.name}
              </span>
              <span className="font-semibold shrink-0">₹{item.lineTotal}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="border-t border-neutral-100 pt-2 flex items-center justify-between text-xs">
        <span className="font-extrabold text-neutral-950">Total: ₹{order.total}</span>
        {!isCancelled && order.etaMinutes !== null && order.status !== "DELIVERED" && (
          <span className="text-neutral-600">ETA: ~{order.etaMinutes} min</span>
        )}
      </div>

      {error && (
        <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
          {error}
        </p>
      )}

      {canCancel && (
        <button
          type="button"
          disabled={cancelling}
          onClick={handleCancel}
          className="w-full py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
        >
          {cancelling ? "Cancelling..." : "Cancel order"}
        </button>
      )}
    </div>
  );
}
