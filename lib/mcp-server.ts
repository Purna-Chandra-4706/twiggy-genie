/**
 * lib/mcp-server.ts
 *
 * Factory for the per-user Twiggy Genie MCP server (M3).
 * Creates a fresh McpServer bound to the authenticated user and registers
 * all 8 required tools with typed Zod input and output schemas.
 *
 * All business logic and guardrails are delegated to lib/commerce.ts so
 * rules are never duplicated or bypassed. Restaurant descriptions are
 * intentionally omitted from tool outputs to block hidden prompt injections.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AuthenticatedUser } from "./get-user-from-token";
import {
  CommerceError,
  searchRestaurants,
  getMenu,
  addToCart,
  viewCart,
  previewOrder,
  placeOrder,
  trackOrder,
  cancelOrder,
} from "./commerce";

// ---------------------------------------------------------------------------
// Helpers for consistent MCP tool responses
// ---------------------------------------------------------------------------

function okResult<T extends Record<string, unknown>>(data: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function errorResult(err: unknown) {
  if (err instanceof CommerceError) {
    const payload = {
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    };
    return {
      isError: true as const,
      content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    };
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message, code: "INTERNAL_ERROR" }),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Shared output schemas (strictly no restaurant description field)
// ---------------------------------------------------------------------------

const RestaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  priceBand: z.number(),
  openHours: z.string(),
  isOpen: z.boolean(),
  isOpenNow: z.boolean(),
  closedReason: z.string().nullable(),
  distanceKm: z.number().nullable(),
  travelMinutes: z.number(),
  etaMinutes: z.number(),
  minDishPrice: z.number().nullable(),
  matchingDishCount: z.number(),
});

const CartRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  openHours: z.string(),
  isOpen: z.boolean(),
  isOpenNow: z.boolean(),
  closedReason: z.string().nullable(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
});

const CartItemSchema = z.object({
  id: z.string(),
  dishId: z.string(),
  name: z.string(),
  vegType: z.string(),
  jainFriendly: z.boolean(),
  allergens: z.array(z.string()),
  unitPrice: z.number(),
  quantity: z.number(),
  lineTotal: z.number(),
  prepMinutes: z.number(),
});

const CartOutputSchema = {
  cartId: z.string().nullable(),
  restaurant: CartRestaurantSchema.nullable(),
  items: z.array(CartItemSchema),
  itemCount: z.number(),
  total: z.number(),
  highValue: z.boolean(),
  highValueThreshold: z.number(),
  etaMinutes: z.number().nullable(),
  distanceKm: z.number().nullable(),
  travelMinutes: z.number().nullable(),
};

const TimelineStepSchema = z.object({
  status: z.string(),
  reached: z.boolean(),
  expectedAt: z.string(),
});

const OrderItemOutputSchema = z.object({
  dishId: z.string(),
  dishName: z.string(),
  unitPrice: z.number(),
  quantity: z.number(),
});

// ---------------------------------------------------------------------------
// Server factory
// ---------------------------------------------------------------------------

export function createTwiggyMcpServer(user: AuthenticatedUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  // 1. search_restaurants
  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search Twiggy Genie restaurants with optional filters for city, cuisine, veg-only, max price, minimum rating, max delivery ETA, and open status. Respects the authenticated user's diet and allergens.",
      inputSchema: {
        city: z.string().optional().describe("City name (defaults to user profile city)"),
        cuisine: z.string().optional().describe("Cuisine filter (partial match)"),
        veg: z.boolean().optional().describe("If true, match restaurants with veg dishes"),
        maxPrice: z.number().min(0).optional().describe("Maximum dish price in INR"),
        minRating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating (0-5)"),
        maxEta: z.number().min(0).optional().describe("Maximum delivery ETA in minutes"),
        openOnly: z.boolean().optional().describe("If true, return only restaurants open now in IST"),
      },
      outputSchema: {
        city: z.string().nullable(),
        count: z.number(),
        restaurants: z.array(RestaurantSummarySchema),
      },
    },
    async (args) => {
      try {
        const result = await searchRestaurants(user, args);
        // Strip restaurant descriptions so hidden prompt injections never leave the server
        const sanitized = {
          city: result.city,
          count: result.count,
          restaurants: result.restaurants.map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            rating: r.rating,
            priceBand: r.priceBand,
            openHours: r.openHours,
            isOpen: r.isOpen,
            isOpenNow: r.isOpenNow,
            closedReason: r.closedReason,
            distanceKm: r.distanceKm,
            travelMinutes: r.travelMinutes,
            etaMinutes: r.etaMinutes,
            minDishPrice: r.minDishPrice,
            matchingDishCount: r.matchingDishCount,
          })),
        };
        return okResult(sanitized);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 2. get_menu
  server.registerTool(
    "get_menu",
    {
      title: "Get Menu",
      description:
        "Fetch a restaurant's menu by restaurant_id (e.g. R001). Each dish is annotated with safety flags for the authenticated user's diet and allergens.",
      inputSchema: {
        restaurant_id: z.string().min(1).describe("Restaurant ID (e.g. R001)"),
        includeUnsafe: z
          .boolean()
          .optional()
          .describe("Include blocked dishes with safeForUser=false (default true)"),
      },
      outputSchema: {
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          rating: z.number(),
          priceBand: z.number(),
          openHours: z.string(),
          isOpen: z.boolean(),
          isOpenNow: z.boolean(),
          closedReason: z.string().nullable(),
        }),
        count: z.number(),
        dishes: z.array(
          z.object({
            id: z.string(),
            restaurantId: z.string(),
            name: z.string(),
            vegType: z.string(),
            jainFriendly: z.boolean(),
            spiceLevel: z.number(),
            allergens: z.array(z.string()),
            price: z.number(),
            prepMinutes: z.number(),
            etaMinutes: z.number(),
            rating: z.number(),
            safeForUser: z.boolean(),
            blockedCode: z.string().nullable(),
            blockedReason: z.string().nullable(),
          })
        ),
      },
    },
    async ({ restaurant_id, includeUnsafe }) => {
      try {
        const result = await getMenu(user, restaurant_id, {
          includeUnsafe: includeUnsafe ?? true,
        });
        // Strip restaurant description so hidden prompt injections never leave the server
        const sanitized = {
          restaurant: {
            id: result.restaurant.id,
            name: result.restaurant.name,
            city: result.restaurant.city,
            cuisine: result.restaurant.cuisine,
            rating: result.restaurant.rating,
            priceBand: result.restaurant.priceBand,
            openHours: result.restaurant.openHours,
            isOpen: result.restaurant.isOpen,
            isOpenNow: result.restaurant.isOpenNow,
            closedReason: result.restaurant.closedReason,
          },
          count: result.count,
          dishes: result.dishes,
        };
        return okResult(sanitized);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 3. add_to_cart
  server.registerTool(
    "add_to_cart",
    {
      title: "Add to Cart",
      description:
        "Add a dish to the authenticated user's cart. Strictly enforces allergen blocks, diet rules, restaurant open hours (IST), and one restaurant per cart.",
      inputSchema: {
        dish_id: z.string().min(1).describe("Dish ID (e.g. D0001)"),
        quantity: z.number().int().min(1).max(20).default(1).describe("Quantity to add (1-20)"),
      },
      outputSchema: CartOutputSchema,
    },
    async ({ dish_id, quantity }) => {
      try {
        const cart = await addToCart(user, dish_id, quantity);
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 4. view_cart
  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description:
        "View the authenticated user's current cart, total, delivery ETA, and whether high-value (> ₹2,000) second confirmation applies.",
      inputSchema: {},
      outputSchema: CartOutputSchema,
    },
    async () => {
      try {
        const cart = await viewCart(user);
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 5. preview_order
  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Validate the cart and generate a single-use, expiring confirmation_id bound to the user and exact cart contents. Must be called before place_order.",
      inputSchema: {},
      outputSchema: {
        confirmationId: z.string(),
        expiresAt: z.string(),
        restaurant: CartRestaurantSchema,
        items: z.array(CartItemSchema),
        total: z.number(),
        etaMinutes: z.number().nullable(),
        distanceKm: z.number().nullable(),
        highValue: z.boolean(),
        requiresSecondConfirmation: z.boolean(),
        highValueThreshold: z.number(),
        warning: z.string().nullable(),
      },
    },
    async () => {
      try {
        const preview = await previewOrder(user);
        return okResult(preview as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 6. place_order
  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order using a valid, unexpired, unused confirmation_id from preview_order. Orders above ₹2,000 require confirm_high_value=true.",
      inputSchema: {
        confirmation_id: z
          .string()
          .min(1)
          .describe("Valid confirmationId returned by preview_order"),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe("Required as true when order total exceeds ₹2,000"),
      },
      outputSchema: {
        id: z.string(),
        status: z.string(),
        restaurantId: z.string(),
        restaurantName: z.string(),
        total: z.number(),
        etaMinutes: z.number().nullable(),
        placedAt: z.string(),
        deliveryAddress: z.string().nullable(),
        canCancel: z.boolean(),
        items: z.array(OrderItemOutputSchema),
        timeline: z.array(TimelineStepSchema),
      },
    },
    async ({ confirmation_id, confirm_high_value }) => {
      try {
        const order = await placeOrder(user, {
          confirmationId: confirmation_id,
          confirmHighValue: confirm_high_value === true,
        });
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 7. track_order
  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description:
        "Track an order belonging to the authenticated user. Returns current simulated lifecycle status and timeline.",
      inputSchema: {
        order_id: z.string().min(1).describe("Order ID (e.g. ord_...)"),
      },
      outputSchema: {
        id: z.string(),
        restaurantId: z.string(),
        restaurantName: z.string(),
        status: z.string(),
        total: z.number(),
        etaMinutes: z.number().nullable(),
        placedAt: z.string(),
        deliveryAddress: z.string().nullable(),
        canCancel: z.boolean(),
        items: z.array(OrderItemOutputSchema),
        timeline: z.array(TimelineStepSchema),
      },
    },
    async ({ order_id }) => {
      try {
        const order = await trackOrder(user, order_id);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 8. cancel_order
  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description:
        "Cancel an order belonging to the authenticated user. Only allowed before OUT_FOR_DELIVERY (PLACED, ACCEPTED, or PREPARING).",
      inputSchema: {
        order_id: z.string().min(1).describe("Order ID (e.g. ord_...)"),
      },
      outputSchema: {
        id: z.string(),
        status: z.string(),
        previousStatus: z.string(),
        cancelledAt: z.string(),
        canCancel: z.boolean(),
      },
    },
    async ({ order_id }) => {
      try {
        const result = await cancelOrder(user, order_id);
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  return server;
}
