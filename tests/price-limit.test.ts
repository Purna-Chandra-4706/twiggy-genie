import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractActivePriceLimitFromHistory,
  extractRequestPriceLimit,
} from "../lib/price-limit";

describe("extractRequestPriceLimit", () => {
  it("extracts explicit INR price limits", () => {
    assert.equal(extractRequestPriceLimit("something spicy under Rs 300"), 300);
    assert.equal(extractRequestPriceLimit("veg dinner under ₹350"), 350);
    assert.equal(extractRequestPriceLimit("under Rs. 250 please"), 250);
    assert.equal(extractRequestPriceLimit("below INR 400"), 400);
    assert.equal(extractRequestPriceLimit("max 200"), 200);
    assert.equal(extractRequestPriceLimit("within ₹500"), 500);
    assert.equal(extractRequestPriceLimit("budget of 450"), 450);
    assert.equal(extractRequestPriceLimit("₹300 max"), 300);
  });

  it("ignores delivery time and non-price numbers", () => {
    assert.equal(extractRequestPriceLimit("arrives under 30 minutes"), null);
    assert.equal(extractRequestPriceLimit("under 25 min"), null);
    assert.equal(extractRequestPriceLimit("within 45 mins"), null);
    assert.equal(extractRequestPriceLimit("order paneer tikka"), null);
    assert.equal(extractRequestPriceLimit("under 4 stars"), null);
  });

  it("handles combined time + price limit correctly", () => {
    assert.equal(
      extractRequestPriceLimit("under 30 minutes and under Rs 300"),
      300
    );
  });
});

describe("extractActivePriceLimitFromHistory", () => {
  it("carries the most recent user price limit across turns", () => {
    assert.equal(
      extractActivePriceLimitFromHistory([
        { role: "user", content: "spicy veg under ₹300" },
        { role: "assistant", content: "Found options! Want to add Dosa?" },
        { role: "user", content: "add it" },
      ]),
      300
    );
  });

  it("updates when user changes the limit in a later turn", () => {
    assert.equal(
      extractActivePriceLimitFromHistory([
        { role: "user", content: "under ₹300" },
        { role: "assistant", content: "Here are options under ₹300." },
        { role: "user", content: "actually under ₹500 is fine" },
      ]),
      500
    );
  });

  it("clears when user explicitly removes or waives the limit", () => {
    for (const waiver of [
      "no budget limit",
      "any price",
      "no problem its sharing so dont worry",
      "don't worry about the budget",
      "ignore budget",
      "no worries",
    ]) {
      assert.equal(
        extractActivePriceLimitFromHistory([
          { role: "user", content: "under ₹250" },
          { role: "assistant", content: "Total ₹684 exceeds your ₹250 limit." },
          { role: "user", content: waiver },
        ]),
        null,
        `Expected null for waiver "${waiver}"`
      );
    }
  });
});
