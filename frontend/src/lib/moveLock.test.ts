import { describe, expect, it } from "vitest";
import { canMoveBar, LOCK_KEY, readMoveLocked, writeMoveLocked } from "./moveLock";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe("move lock storage", () => {
  it("is off by default and remembered per user", () => {
    const s = memoryStorage();
    expect(readMoveLocked(s, 1)).toBe(false);
    writeMoveLocked(s, 1, true);
    expect(readMoveLocked(s, 1)).toBe(true);
    expect(readMoveLocked(s, 2)).toBe(false);
    writeMoveLocked(s, 1, false);
    expect(readMoveLocked(s, 1)).toBe(false);
  });

  it("survives garbage and unavailable or throwing storage", () => {
    expect(readMoveLocked(memoryStorage({ [LOCK_KEY]: "{nope" }), 1)).toBe(false);
    expect(readMoveLocked(undefined, 1)).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readMoveLocked(throwing, 1)).toBe(false);
    expect(() => writeMoveLocked(throwing, 1, true)).not.toThrow();
    expect(() => writeMoveLocked(undefined, 1, true)).not.toThrow();
  });
});

describe("canMoveBar", () => {
  it("blocks drag and keyboard moves while locked, even for editable bars", () => {
    expect(canMoveBar(true, false)).toBe(true);
    expect(canMoveBar(true, true)).toBe(false);
    expect(canMoveBar(false, false)).toBe(false);
  });
});
