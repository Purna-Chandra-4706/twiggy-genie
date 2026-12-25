import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectAllergensInHistory,
  detectAllergensInText,
} from "../lib/allergen-detection";

describe("detectAllergensInText", () => {
  it("detects direct allergen negations like 'no peanuts'", () => {
    assert.deepEqual([...detectAllergensInText("no peanuts please")], ["peanut"]);
    assert.deepEqual(
      [...detectAllergensInText("without dairy or soy")].sort(),
      ["dairy", "soy"]
    );
    assert.deepEqual([...detectAllergensInText("gluten-free pasta")], ["gluten"]);
    assert.deepEqual([...detectAllergensInText("avoid shellfish")], ["shellfish"]);
  });

  it("detects explicit allergy / intolerance phrases", () => {
    assert.deepEqual(
      [...detectAllergensInText("I am allergic to cashews")],
      ["tree_nut"]
    );
    assert.deepEqual(
      [...detectAllergensInText("I have a peanut allergy")],
      ["peanut"]
    );
    assert.deepEqual(
      [...detectAllergensInText("I'm lactose intolerant")],
      ["dairy"]
    );
    assert.deepEqual(
      [...detectAllergensInText("I can't eat prawns or eggs")].sort(),
      ["egg", "shellfish"]
    );
  });

  it("does NOT false-positive on 'no problem', 'no onions', or casual mentions", () => {
    assert.deepEqual([...detectAllergensInText("no problem")], []);
    assert.deepEqual([...detectAllergensInText("no onions please")], []);
    assert.deepEqual([...detectAllergensInText("no problem, I love dairy")], []);
    assert.deepEqual([...detectAllergensInText("no wait, butter chicken")], []);
    assert.deepEqual([...detectAllergensInText("I want prawn curry")], []);
  });

  it("detects Hinglish allergen terms like mungfali", () => {
    assert.deepEqual([...detectAllergensInText("bina mungfali please")], ["peanut"]);
    assert.deepEqual([...detectAllergensInText("mungfali nahi chahiye")], ["peanut"]);
    assert.deepEqual([...detectAllergensInText("mujhe moongfali se allergy hai")], ["peanut"]);
    assert.deepEqual([...detectAllergensInText("bina kaju aur doodh")], ["dairy", "tree_nut"]);
    assert.deepEqual([...detectAllergensInText("jhinga nahi")], ["shellfish"]);
  });

  it("scans only user messages in conversation history", () => {
    const result = detectAllergensInHistory([
      { role: "assistant", content: "This dish has no peanuts." },
      { role: "user", content: "no problem, order biryani" },
      { role: "user", content: "also no shellfish" },
    ]);
    assert.deepEqual(result, ["shellfish"]);
  });
});
