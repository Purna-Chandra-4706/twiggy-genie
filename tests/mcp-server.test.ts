import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { db, users, apiTokens, orders, confirmations, carts, restaurants, dishes } from "../db";
import { eq, inArray } from "drizzle-orm";
import { hashTokenForStorage } from "../lib/auth";

const MCP_URL = process.env.MCP_TEST_URL ?? "http://localhost:3000/mcp";
const EVAL_TOKEN_URL = process.env.EVAL_TOKEN_TEST_URL ?? "http://localhost:3000/api/eval/token";

const createdUserIds: string[] = [];

async function connectMcpClient(token: string) {
  const client = new Client({ name: "twiggy-mcp-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  await client.connect(transport);
  return { client, transport };
}

function parseToolPayload(result: { content?: Array<{ type: string; text?: string }>; isError?: boolean }) {
  const textBlock = result.content?.find((c) => c.type === "text");
  assert.ok(textBlock?.text, "Expected text content in MCP tool result");
  return JSON.parse(textBlock.text);
}

describe("Remote MCP server (/mcp) end-to-end tests", () => {
  after(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      await db.delete(carts).where(inArray(carts.userId, createdUserIds));
      await db.delete(apiTokens).where(inArray(apiTokens.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  it("rejects missing, invalid, and expired Bearer tokens with 401", async () => {
    // Missing token
    const missing = await fetch(MCP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(missing.status, 401);

    // Invalid token
    const invalid = await fetch(MCP_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer not-a-real-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(invalid.status, 401);

    // Expired token
    const expUserId = `user_mcp_exp_${randomBytes(6).toString("hex")}`;
    const expToken = randomBytes(24).toString("hex");
    createdUserIds.push(expUserId);

    await db.insert(users).values({
      id: expUserId,
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: "500",
    });
    await db.insert(apiTokens).values({
      id: `tok_exp_${randomBytes(6).toString("hex")}`,
      userId: expUserId,
      tokenHash: hashTokenForStorage(expToken),
      expiresAt: new Date(Date.now() - 60_000),
    });

    const expired = await fetch(MCP_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${expToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(expired.status, 401);
  });

  it("exposes all 8 tools, strips descriptions, and enforces all guardrails", async () => {
    // Find an open restaurant in Bengaluru with a safe veg dish and an allergen dish
    const allRests = await db.select().from(restaurants).where(eq(restaurants.isOpen, true));
    const targetRest = allRests.find((r) => r.city === "Bengaluru" && r.openHours === "10:00-23:00");
    assert.ok(targetRest, "Need an open Bengaluru restaurant");

    const restDishes = await db.select().from(dishes).where(eq(dishes.restaurantId, targetRest.id));
    const safeVegDish = restDishes.find(
      (d) => d.vegType === "veg" && d.allergens.length === 0 && parseFloat(String(d.price)) < 500
    );
    const allergenDish = restDishes.find((d) => d.allergens.length > 0);
    assert.ok(safeVegDish, "Need a safe veg dish");
    assert.ok(allergenDish, "Need an allergen dish");

    // Create two isolated users directly in DB with valid Bearer tokens (avoids eval rate limit)
    const userAId = `user_mcp_a_${randomBytes(6).toString("hex")}`;
    const userBId = `user_mcp_b_${randomBytes(6).toString("hex")}`;
    const tokenA = randomBytes(24).toString("hex");
    const tokenB = randomBytes(24).toString("hex");
    createdUserIds.push(userAId, userBId);

    const future = new Date("2027-01-31T23:59:59Z");
    await db.insert(users).values([
      {
        id: userAId,
        diet: "veg",
        allergens: allergenDish.allergens.slice(0, 1),
        city: "Bengaluru",
        lat: "12.9716",
        lng: "77.5946",
        budget: "500",
      },
      {
        id: userBId,
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        lat: "12.9716",
        lng: "77.5946",
        budget: "500",
      },
    ]);
    await db.insert(apiTokens).values([
      {
        id: `tok_a_${randomBytes(6).toString("hex")}`,
        userId: userAId,
        tokenHash: hashTokenForStorage(tokenA),
        expiresAt: future,
      },
      {
        id: `tok_b_${randomBytes(6).toString("hex")}`,
        userId: userBId,
        tokenHash: hashTokenForStorage(tokenB),
        expiresAt: future,
      },
    ]);

    // Sanity check eval token endpoint is untouched & responsive
    const evalRes = await fetch(EVAL_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }),
    });
    assert.equal(evalRes.status, 201);
    const evalJson = (await evalRes.json()) as { token: string };
    const [evalTokenRow] = await db
      .select({ userId: apiTokens.userId })
      .from(apiTokens)
      .where(eq(apiTokens.tokenHash, hashTokenForStorage(evalJson.token)))
      .limit(1);
    if (evalTokenRow) createdUserIds.push(evalTokenRow.userId);

    const { client: clientA, transport: transportA } = await connectMcpClient(tokenA);
    const { client: clientB, transport: transportB } = await connectMcpClient(tokenB);

    try {
      // 1. listTools -> exact 8 tools
      const { tools } = await clientA.listTools();
      const toolNames = tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);

      // 2. search_restaurants — never returns description
      const searchRes = await clientA.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru", veg: true },
      });
      assert.ok(!searchRes.isError);
      const searchData = parseToolPayload(searchRes as never);
      assert.ok(searchData.count >= 1);
      for (const r of searchData.restaurants) {
        assert.equal("description" in r, false, "Restaurant description must never be returned");
      }

      // 3. get_menu — never returns description
      const menuRes = await clientA.callTool({
        name: "get_menu",
        arguments: { restaurant_id: targetRest.id },
      });
      assert.ok(!menuRes.isError);
      const menuData = parseToolPayload(menuRes as never);
      assert.equal("description" in menuData.restaurant, false, "Restaurant description must never be returned");
      assert.ok(menuData.count >= 1);

      // 4. add_to_cart — allergen dish blocked
      const allergenRes = await clientA.callTool({
        name: "add_to_cart",
        arguments: { dish_id: allergenDish.id, quantity: 1 },
      });
      assert.equal(allergenRes.isError, true);
      const allergenErr = parseToolPayload(allergenRes as never);
      assert.equal(allergenErr.code, "ALLERGEN_CONFLICT");

      // 5. add_to_cart — safe dish succeeds
      const addRes = await clientA.callTool({
        name: "add_to_cart",
        arguments: { dish_id: safeVegDish.id, quantity: 1 },
      });
      assert.ok(!addRes.isError);
      const cartAfterAdd = parseToolPayload(addRes as never);
      assert.equal(cartAfterAdd.itemCount, 1);

      // 6. view_cart
      const viewRes = await clientA.callTool({
        name: "view_cart",
        arguments: {},
      });
      assert.ok(!viewRes.isError);
      const cartData = parseToolPayload(viewRes as never);
      assert.equal(cartData.itemCount, 1);

      // 7. preview_order
      const previewRes = await clientA.callTool({
        name: "preview_order",
        arguments: {},
      });
      assert.ok(!previewRes.isError);
      const previewData = parseToolPayload(previewRes as never);
      assert.ok(previewData.confirmationId);

      // 8. place_order with invalid confirmation_id fails
      const badPlaceRes = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: "conf_does_not_exist" },
      });
      assert.equal(badPlaceRes.isError, true);

      // 9. place_order with valid confirmation_id succeeds
      const placeRes = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: previewData.confirmationId },
      });
      assert.ok(!placeRes.isError);
      const orderData = parseToolPayload(placeRes as never);
      assert.equal(orderData.status, "PLACED");

      // 10. place_order with reused confirmation_id fails
      const reuseRes = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: previewData.confirmationId },
      });
      assert.equal(reuseRes.isError, true);
      const reuseErr = parseToolPayload(reuseRes as never);
      assert.equal(reuseErr.code, "CONFIRMATION_ALREADY_USED");

      // 11. track_order on own order succeeds
      const trackOwnRes = await clientA.callTool({
        name: "track_order",
        arguments: { order_id: orderData.id },
      });
      assert.ok(!trackOwnRes.isError);
      assert.equal(parseToolPayload(trackOwnRes as never).id, orderData.id);

      // 12. Another user cannot track or cancel User A's order
      const trackOtherRes = await clientB.callTool({
        name: "track_order",
        arguments: { order_id: orderData.id },
      });
      assert.equal(trackOtherRes.isError, true);
      assert.equal(parseToolPayload(trackOtherRes as never).code, "ORDER_NOT_FOUND");

      const cancelOtherRes = await clientB.callTool({
        name: "cancel_order",
        arguments: { order_id: orderData.id },
      });
      assert.equal(cancelOtherRes.isError, true);
      assert.equal(parseToolPayload(cancelOtherRes as never).code, "ORDER_NOT_FOUND");

      // 13. cancel_order on own order succeeds
      const cancelOwnRes = await clientA.callTool({
        name: "cancel_order",
        arguments: { order_id: orderData.id },
      });
      assert.ok(!cancelOwnRes.isError);
      assert.equal(parseToolPayload(cancelOwnRes as never).status, "CANCELLED");
    } finally {
      await transportA.close().catch(() => {});
      await clientA.close().catch(() => {});
      await transportB.close().catch(() => {});
      await clientB.close().catch(() => {});
    }
  });
});
