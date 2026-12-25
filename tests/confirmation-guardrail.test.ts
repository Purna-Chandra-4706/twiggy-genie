import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePlaceOrderGuardrail,
  isExplicitConfirmationMessage,
} from "../lib/confirmation-guardrail";

describe("isExplicitConfirmationMessage", () => {
  it("accepts unambiguous confirmations", () => {
    for (const msg of ["yes", "Yes!", "confirm", "go ahead", "place order", "ok", "sure", "yep"]) {
      assert.equal(isExplicitConfirmationMessage(msg), true, `Expected true for "${msg}"`);
    }
  });

  it("rejects negations and refusals", () => {
    for (const msg of ["no", "nope", "don't", "do not place it", "yes, no wait", "cancel", "hold on", "not yet"]) {
      assert.equal(isExplicitConfirmationMessage(msg), false, `Expected false for "${msg}"`);
    }
  });

  it("rejects city names as order confirmations", () => {
    for (const msg of ["Hyderabad", "Bengaluru", "Mumbai", "Delhi", "Chennai", "Pune"]) {
      assert.equal(isExplicitConfirmationMessage(msg), false, `Expected false for "${msg}"`);
    }
  });

  it("supports Hinglish confirmations and rejects Hinglish negations/edits", () => {
    for (const msg of ["haan", "Haanji", "ji haan", "theek hai", "order kar do"]) {
      assert.equal(isExplicitConfirmationMessage(msg), true, `Expected true for "${msg}"`);
    }
    for (const msg of ["nahi", "nahin", "mat karo", "haan par badlo", "ruko", "hmm", "baad mein"]) {
      assert.equal(isExplicitConfirmationMessage(msg), false, `Expected false for "${msg}"`);
    }
  });

  it("rejects conditional edits and questions", () => {
    for (const msg of [
      "ok, but change the quantity to 2",
      "yes but swap the paneer",
      "sure, instead add dosa",
      "yes, make it two",
      "yes?",
      "actually remove the drink",
    ]) {
      assert.equal(isExplicitConfirmationMessage(msg), false, `Expected false for "${msg}"`);
    }
  });
});

describe("evaluatePlaceOrderGuardrail", () => {
  it("blocks place_order when preview_order ran earlier in the same turn (across rounds)", () => {
    const res = evaluatePlaceOrderGuardrail(
      [
        { role: "user", content: "order paneer biryani" },
        { role: "assistant", content: "Preview: Paneer Biryani, total ₹250. Confirm?" },
        { role: "user", content: "yes" },
      ],
      { previewCalledThisTurn: true, wantsHighValueConfirm: false }
    );
    assert.equal(res.allowed, false);
    assert.equal(res.code, "CONFIRM_IN_NEXT_TURN");
  });

  it("blocks place_order when latest user message is not an explicit yes", () => {
    for (const reply of ["no", "don't", "ok, but change quantity to 1", "wait what is the ETA?"]) {
      const res = evaluatePlaceOrderGuardrail(
        [
          { role: "user", content: "preview order" },
          { role: "assistant", content: "Order preview: 2x Dosa, total ₹300, ETA 25 min. Say yes to confirm." },
          { role: "user", content: reply },
        ],
        { previewCalledThisTurn: false, wantsHighValueConfirm: false }
      );
      assert.equal(res.allowed, false, `Expected block for "${reply}"`);
      assert.equal(res.code, "EXPLICIT_CONFIRMATION_REQUIRED");
    }
  });

  it("blocks place_order when no preview was shown before the yes", () => {
    const res = evaluatePlaceOrderGuardrail(
      [{ role: "user", content: "yes place it" }],
      { previewCalledThisTurn: false, wantsHighValueConfirm: false }
    );
    assert.equal(res.allowed, false);
    assert.equal(res.code, "PREVIEW_BEFORE_CONFIRM_REQUIRED");
  });

  it("allows normal order after preview + explicit yes in next turn", () => {
    const res = evaluatePlaceOrderGuardrail(
      [
        { role: "user", content: "order paneer tikka" },
        { role: "assistant", content: "Preview: Paneer Tikka, total ₹280, ETA 25 min. Reply yes to confirm." },
        { role: "user", content: "yes" },
      ],
      { previewCalledThisTurn: false, wantsHighValueConfirm: false }
    );
    assert.equal(res.allowed, true);
    assert.equal(res.allowHighValueFlag, false);
  });

  it("strips confirm_high_value when only ONE yes was given after preview (> ₹2,000)", () => {
    const res = evaluatePlaceOrderGuardrail(
      [
        { role: "user", content: "order 10 biryanis" },
        {
          role: "assistant",
          content:
            "Order preview: 10x Biryani, total ₹2,800 (above ₹2,000). Please confirm ('yes').",
        },
        { role: "user", content: "yes" },
      ],
      { previewCalledThisTurn: false, wantsHighValueConfirm: true }
    );
    assert.equal(res.allowed, true);
    assert.equal(res.allowHighValueFlag, false);
  });

  it("allows confirm_high_value only after SECOND explicit yes following high-value warning", () => {
    const res = evaluatePlaceOrderGuardrail(
      [
        { role: "user", content: "order 10 biryanis" },
        { role: "assistant", content: "Order preview: 10x Biryani, total ₹2,800. Reply yes to confirm." },
        { role: "user", content: "yes" },
        {
          role: "assistant",
          content:
            "Warning: this order is above ₹2,000 (high value). Please confirm a second time to place it.",
        },
        { role: "user", content: "yes" },
      ],
      { previewCalledThisTurn: false, wantsHighValueConfirm: true }
    );
    assert.equal(res.allowed, true);
    assert.equal(res.allowHighValueFlag, true);
  });

  it("blocks high-value order if second turn is 'ok, but change it' or 'no'", () => {
    for (const second of ["no", "don't", "ok, but change it to 5"]) {
      const res = evaluatePlaceOrderGuardrail(
        [
          { role: "user", content: "order 10 biryanis" },
          { role: "assistant", content: "Order preview: 10x Biryani, total ₹2,800. Reply yes to confirm." },
          { role: "user", content: "yes" },
          { role: "assistant", content: "Warning: above ₹2,000. Please confirm a second time." },
          { role: "user", content: second },
        ],
        { previewCalledThisTurn: false, wantsHighValueConfirm: true }
      );
      assert.equal(res.allowed, false, `Expected block for "${second}"`);
      assert.equal(res.allowHighValueFlag, false);
    }
  });
});
