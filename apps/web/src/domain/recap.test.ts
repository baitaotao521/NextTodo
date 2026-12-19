import { expect, test } from "vitest";
import { periodOf } from "./recap";

test("a period has the day in it, from its first day to its last, a number of periods on", () => {
  // 2026-12-15 is a Tuesday.
  expect(periodOf("day", "2026-12-15", "monday", -15)).toEqual({ from: "2026-11-30", to: "2026-11-30" });
  expect(periodOf("week", "2026-12-15", "monday")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
  expect(periodOf("week", "2026-12-15", "sunday")).toEqual({ from: "2026-12-13", to: "2026-12-19" });
  expect(periodOf("week", "2026-12-13", "monday", 3)).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  expect(periodOf("month", "2026-12-15", "monday", 2)).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  expect(periodOf("quarter", "2026-12-15", "monday")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  expect(periodOf("quarter", "2026-02-28", "monday", -1)).toEqual({ from: "2025-10-01", to: "2025-12-31" });
  expect(periodOf("year", "2026-12-15", "monday", -1)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
});
