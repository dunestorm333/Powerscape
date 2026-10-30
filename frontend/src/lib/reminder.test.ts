import { describe, expect, it } from "vitest";
import { formatReminder, fromInputValue, toInputValue } from "./reminder";

describe("reminders", () => {
  it("formats the date and time without a time zone shift", () => {
    expect(formatReminder("2026-01-12T09:00")).toBe("12 Jan, 09:00");
    expect(formatReminder("2026-12-31T23:59")).toBe("31 Dec, 23:59");
  });

  it("leaves anything that isn't a date and time alone", () => {
    expect(formatReminder("soon")).toBe("soon");
  });

  it("round-trips through a datetime-local input", () => {
    expect(toInputValue("2026-01-12T09:00")).toBe("2026-01-12T09:00");
    expect(toInputValue(null)).toBe("");
    expect(fromInputValue("2026-01-12T09:00")).toBe("2026-01-12T09:00");
    expect(fromInputValue("")).toBeNull();
    expect(fromInputValue("2026-01-12")).toBeNull();
  });
});
