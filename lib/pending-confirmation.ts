/**
 * lib/pending-confirmation.ts
 *
 * Deterministic server-side confirmation handler for Genie chat.
 *
 * Why this exists:
 *   Gemini only receives plain-text conversation history across HTTP turns, so
 *   it never retained the `confirmationId` returned by `preview_order`. When a
 *   user replied "yes", Gemini called `preview_order` again instead of
 *   `place_order`.
 *
 * How it works:
 *   1. `confirmations` in Postgres stores the pending confirmationId bound to
 *      the authenticated user, exact cartHash, total, highValue flag, and expiry.
 *   2. On each chat turn, BEFORE calling Gemini, if the latest user message is
 *      an unambiguous "yes" immediately following a preview or high-value
 *      warning, the server handles it directly:
 *        - Expired or cart changed → generates & returns a new preview + reason.
 *        - Above ₹2,000, first "yes" → returns high-value warning (no order).
 *        - Above ₹2,000, second "yes" → places order once with confirmHighValue.
 *        - Normal order → places order once via placeOrder().
 *        - Already used / second "yes" after success → never creates another order.
 *        - "no" or change request → does NOT run (returns handled: false).
 */

import { and, desc, eq, isNull } from "drizzle-orm";
import { db, confirmations } from "@/db";
import type { AuthenticatedUser } from "./get-user-from-token";
import {
  CommerceError,
  placeOrder,
  previewOrder,
  viewCart,
} from "./commerce";
import { computeCartHash } from "./commerce-rules";
import {
  evaluatePlaceOrderGuardrail,
  isExplicitConfirmationMessage,
  type GuardrailMessage,
} from "./confirmation-guardrail";

export interface DirectConfirmToolEntry {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  error?: string;
}

export type DirectConfirmResult =
  | { handled: false }
  | {
      handled: true;
      reply: string;
      toolCalls: DirectConfirmToolEntry[];
      preview?: unknown;
      cart?: unknown;
      order?: unknown;
    };

const PREVIEW_OR_WARNING_RE =
  /(order\s+preview|here(?:'s| is)\s+(?:your|an?|the)\s+(?:updated\s+|fresh\s+)?(?:order\s+)?preview|reply\s+\*{0,2}yes\*{0,2}|confirm\s+(?:a\s+)?second\s+time|high[- ]?value|above\s+\*{0,2}₹?\s*2[,.]?000\*{0,2})/i;

const ALREADY_PLACED_RE = /(order\s+placed|order\s+id:\s*`?ord_|`ord_[a-f0-9]+`)/i;

function formatFreshPreviewReply(
  reason: string,
  preview: Awaited<ReturnType<typeof previewOrder>>,
  user: AuthenticatedUser
): string {
  const lines = [
    reason,
    "",
    `Here is your updated order preview from **${preview.restaurant.name}**:`,
    ...preview.items.map(
      (it) => `- ${it.quantity}x ${it.name} — ₹${it.lineTotal}`
    ),
    "",
    `**Total:** ₹${preview.total}${preview.etaMinutes ? ` · **ETA:** ~${preview.etaMinutes} min` : ""}`,
    `**Delivery address:** ${user.address || "not set yet in Profile"} (please double-check it once)`,
  ];

  if (preview.highValue) {
    lines.push(
      "",
      `⚠️ This order is above **₹${preview.highValueThreshold}** (high value). Please reply **yes** to confirm once, and I will ask for a second confirmation before placing it.`
    );
  } else {
    lines.push("", "Reply **yes** to place this order.");
  }

  return lines.join("\n");
}

export async function tryDirectServerConfirmation(
  user: AuthenticatedUser,
  messages: GuardrailMessage[],
  options: { now?: Date } = {}
): Promise<DirectConfirmResult> {
  const now = options.now ?? new Date();
  if (messages.length < 2) return { handled: false };

  const lastMsg = messages[messages.length - 1];
  const prevMsg = messages[messages.length - 2];

  // Must be an explicit "yes" in the LATEST user message.
  // "no", "don't", "ok, but change..." return handled: false and never place an order.
  if (lastMsg.role !== "user" || !isExplicitConfirmationMessage(lastMsg.content)) {
    return { handled: false };
  }

  // Only handle directly when replying to an order preview / high-value warning.
  // Never re-trigger right after an order receipt ("Order placed! ord_...").
  if (
    prevMsg.role !== "assistant" ||
    ALREADY_PLACED_RE.test(prevMsg.content) ||
    !PREVIEW_OR_WARNING_RE.test(prevMsg.content)
  ) {
    return { handled: false };
  }

  // Look up latest unused server-side confirmation bound to this user
  const rows = await db
    .select()
    .from(confirmations)
    .where(and(eq(confirmations.userId, user.id), isNull(confirmations.usedAt)))
    .orderBy(desc(confirmations.createdAt))
    .limit(1);

  const pending = rows[0] ?? null;
  if (!pending) {
    // No unused confirmation (e.g. invalidated by address change or already used).
    // Check if cart still has items; if so, issue a fresh preview and explain why.
    const cart = await viewCart(user, { now });
    if (cart.items.length === 0) {
      return {
        handled: true,
        reply:
          "Your cart is empty (or that order has already been placed), so no new order was created.",
        toolCalls: [],
        cart,
      };
    }

    try {
      const fresh = await previewOrder(user, { now });
      return {
        handled: true,
        reply: formatFreshPreviewReply(
          "Your previous preview is no longer valid (for example, your delivery address changed or the confirmation was already used).",
          fresh,
          user
        ),
        toolCalls: [
          {
            name: "preview_order",
            args: {},
            ok: true,
            summary: `Preview ready: ₹${fresh.total}${fresh.highValue ? " (high value)" : ""}`,
          },
        ],
        preview: fresh,
        cart,
      };
    } catch (err) {
      const msg =
        err instanceof CommerceError ? err.message : "Could not refresh order preview.";
      return {
        handled: true,
        reply: `I couldn't place the order because: ${msg}`,
        toolCalls: [
          {
            name: "preview_order",
            args: {},
            ok: false,
            summary: "Blocked",
            error: msg,
          },
        ],
      };
    }
  }

  // Check if pending confirmation expired
  if (new Date(pending.expiresAt) <= now) {
    try {
      const fresh = await previewOrder(user, { now });
      const cart = await viewCart(user, { now });
      return {
        handled: true,
        reply: formatFreshPreviewReply(
          "Your previous preview expired, so I prepared a fresh preview for you.",
          fresh,
          user
        ),
        toolCalls: [
          {
            name: "preview_order",
            args: {},
            ok: true,
            summary: `Preview ready: ₹${fresh.total}${fresh.highValue ? " (high value)" : ""}`,
          },
        ],
        preview: fresh,
        cart,
      };
    } catch (err) {
      const msg =
        err instanceof CommerceError ? err.message : "Could not refresh order preview.";
      return {
        handled: true,
        reply: `Your previous preview expired and I couldn't refresh it: ${msg}`,
        toolCalls: [
          {
            name: "preview_order",
            args: {},
            ok: false,
            summary: "Blocked",
            error: msg,
          },
        ],
      };
    }
  }

  // Check current cart against pending confirmation's cartHash
  const cart = await viewCart(user, { now });
  if (!cart.restaurant || cart.items.length === 0) {
    return {
      handled: true,
      reply: "Your cart is empty, so no order was placed.",
      toolCalls: [],
      cart,
    };
  }

  const currentHash = computeCartHash(
    cart.restaurant.id,
    cart.items.map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    }))
  );

  if (currentHash !== pending.cartHash) {
    try {
      const fresh = await previewOrder(user, { now });
      return {
        handled: true,
        reply: formatFreshPreviewReply(
          "Your cart changed since the last preview, so I generated an updated preview for you.",
          fresh,
          user
        ),
        toolCalls: [
          {
            name: "preview_order",
            args: {},
            ok: true,
            summary: `Preview ready: ₹${fresh.total}${fresh.highValue ? " (high value)" : ""}`,
          },
        ],
        preview: fresh,
        cart,
      };
    } catch (err) {
      const msg =
        err instanceof CommerceError ? err.message : "Could not refresh order preview.";
      return {
        handled: true,
        reply: `Your cart changed and I couldn't refresh the preview: ${msg}`,
        toolCalls: [
          {
            name: "preview_order",
            args: {},
            ok: false,
            summary: "Blocked",
            error: msg,
          },
        ],
      };
    }
  }

  // High-value order (> ₹2,000): first "yes" shows warning; second "yes" places it
  if (pending.highValue) {
    const check = evaluatePlaceOrderGuardrail(messages, {
      previewCalledThisTurn: false,
      wantsHighValueConfirm: true,
    });
    if (!check.allowHighValueFlag) {
      return {
        handled: true,
        reply: [
          `⚠️ **High-value order confirmation required:** Your total is **₹${cart.total}**, which is above **₹${cart.highValueThreshold}**.`,
          "",
          `Please reply **yes** a second time in a new message to confirm and place this order from **${cart.restaurant.name}**.`,
        ].join("\n"),
        toolCalls: [],
        cart,
      };
    }
  }

  // Valid confirmation, unchanged cart, and (if > ₹2,000) second explicit "yes".
  // Place the order directly on the server WITHOUT calling the model or previewing again.
  try {
    const order = await placeOrder(
      user,
      {
        confirmationId: pending.id,
        confirmHighValue: pending.highValue,
      },
      { now }
    );
    const freshCart = await viewCart(user, { now });

    const reply = [
      `Order placed! Your order is confirmed.`,
      `- **Order ID:** \`${order.id}\``,
      `- **Status:** **${order.status}**`,
      `- **Total:** ₹${order.total}`,
      ...(order.etaMinutes ? [`- **ETA:** ~${order.etaMinutes} min`] : []),
      "",
      `Delivery address: ${user.address || "not set in Profile"} (please double-check it once).`,
    ].join("\n");

    return {
      handled: true,
      reply,
      toolCalls: [
        {
          name: "place_order",
          args: {
            confirmation_id: pending.id,
            ...(pending.highValue ? { confirm_high_value: true } : {}),
          },
          ok: true,
          summary: `Order placed: ${order.id} (${order.status})`,
        },
      ],
      cart: freshCart,
      order,
    };
  } catch (err) {
    const msg =
      err instanceof CommerceError ? err.message : "Could not place order.";
    const code = err instanceof CommerceError ? err.code : "ORDER_ERROR";
    return {
      handled: true,
      reply: `I couldn't place your order: ${msg}`,
      toolCalls: [
        {
          name: "place_order",
          args: { confirmation_id: pending.id },
          ok: false,
          summary: `Blocked (${code})`,
          error: msg,
        },
      ],
    };
  }
}
