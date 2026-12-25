import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getIstHour, getTimeOfDaySuggestions } from "../lib/time-suggestions";

describe("time-suggestions (IST)", () => {
  it("maps UTC timestamps accurately to IST hours and meal periods", () => {
    // 02:30 UTC = 08:00 IST -> morning
    assert.equal(getIstHour(new Date("2026-12-26T02:30:00Z")), 8);
    assert.equal(getTimeOfDaySuggestions(new Date("2026-12-26T02:30:00Z")).period, "morning");

    // 07:30 UTC = 13:00 IST -> lunch
    assert.equal(getIstHour(new Date("2026-12-26T07:30:00Z")), 13);
    assert.equal(getTimeOfDaySuggestions(new Date("2026-12-26T07:30:00Z")).period, "lunch");

    // 11:30 UTC = 17:00 IST -> evening
    assert.equal(getIstHour(new Date("2026-12-26T11:30:00Z")), 17);
    assert.equal(getTimeOfDaySuggestions(new Date("2026-12-26T11:30:00Z")).period, "evening");

    // 15:30 UTC = 21:00 IST -> dinner
    assert.equal(getIstHour(new Date("2026-12-26T15:30:00Z")), 21);
    assert.equal(getTimeOfDaySuggestions(new Date("2026-12-26T15:30:00Z")).period, "dinner");
  });

  it("always returns 4 non-empty chips", () => {
    for (const hour of [0, 7, 13, 17, 21]) {
      const date = new Date(Date.UTC(2026, 11, 26, hour, 0));
      const res = getTimeOfDaySuggestions(date);
      assert.equal(res.chips.length, 4);
      res.chips.forEach((c) => assert.ok(c.trim().length > 0));
    }
  });
});
