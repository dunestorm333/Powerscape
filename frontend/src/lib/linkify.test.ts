import { describe, expect, it } from "vitest";
import { linkParts } from "./linkify";

describe("linkParts", () => {
  it("splits text around URLs", () => {
    expect(linkParts("See https://example.com/a for details")).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", text: "https://example.com/a", href: "https://example.com/a" },
      { kind: "text", text: " for details" },
    ]);
  });

  it("keeps trailing punctuation out of the link", () => {
    expect(linkParts("Read (https://example.com).")).toEqual([
      { kind: "text", text: "Read (" },
      { kind: "link", text: "https://example.com", href: "https://example.com" },
      { kind: "text", text: ")." },
    ]);
  });

  it("keeps formatting markers out of the link", () => {
    expect(linkParts("**https://example.com**")).toEqual([
      { kind: "text", text: "**" },
      { kind: "link", text: "https://example.com", href: "https://example.com" },
      { kind: "text", text: "**" },
    ]);
  });

  it("prefixes www. links with https", () => {
    expect(linkParts("www.example.com")).toEqual([{ kind: "link", text: "www.example.com", href: "https://www.example.com" }]);
  });

  it("returns plain text unchanged", () => {
    expect(linkParts("no links here")).toEqual([{ kind: "text", text: "no links here" }]);
  });
});
