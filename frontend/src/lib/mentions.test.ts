import type { MentionCandidateDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { filterCandidates, insertMention, mentionQuery, toEditableText, toStoredBody } from "./mentions";

/* Phase 6.17: the composer shows "@Name" and stores `@[user:<id>]`. */

const person = (id: number, displayName: string, email = `${displayName.split(" ")[0]!.toLowerCase()}@example.com`): MentionCandidateDTO => ({
  id,
  displayName,
  email,
  avatarUrl: null,
  accentColor: "#6366f1",
});

describe("toStoredBody", () => {
  it("turns the chosen people's @Names into tokens and leaves other text alone", () => {
    expect(toStoredBody("Hi @Sam Lee and @Ana, see @Nobody", [{ id: 2, name: "Sam Lee" }, { id: 3, name: "Ana" }])).toBe(
      "Hi @[user:2] and @[user:3], see @Nobody",
    );
  });

  it("matches the longest name first and only at a word boundary", () => {
    const mentions = [
      { id: 1, name: "Sam" },
      { id: 2, name: "Samantha" },
    ];
    expect(toStoredBody("@Samantha and @Sam. @Sammy", mentions)).toBe("@[user:2] and @[user:1]. @Sammy");
  });

  it("escapes names with regex characters and returns the text when nobody was chosen", () => {
    expect(toStoredBody("@J. (QA)!", [{ id: 4, name: "J. (QA)" }])).toBe("@[user:4]!");
    expect(toStoredBody("plain @text", [])).toBe("plain @text");
  });
});

describe("toEditableText", () => {
  it("shows tokens as @Name, Former member for an unknown user, and round-trips", () => {
    const body = "Hey @[user:2], ask @[user:9] and @[user:2]";
    const { text, mentions } = toEditableText(body, (id) => (id === 2 ? "Sam" : null));
    expect(text).toBe("Hey @Sam, ask @Former member and @Sam");
    expect(mentions).toEqual([
      { id: 2, name: "Sam" },
      { id: 9, name: "Former member" },
    ]);
    expect(toStoredBody(text, mentions)).toBe(body);
  });
});

describe("mentionQuery", () => {
  it("finds the @ being typed at the caret", () => {
    expect(mentionQuery("hello @sa", 9)).toEqual({ start: 6, query: "sa" });
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQuery("(@Sam Le", 8)).toEqual({ start: 1, query: "Sam Le" });
  });

  it("ignores emails, finished lines, a space right after @ and text past the caret", () => {
    expect(mentionQuery("mail me@example", 15)).toBeNull();
    expect(mentionQuery("@sam\nnext", 9)).toBeNull();
    expect(mentionQuery("@ sam", 5)).toBeNull();
    expect(mentionQuery("@Sam Lee ", 9)).toBeNull();
    expect(mentionQuery("no mention", 10)).toBeNull();
  });
});

describe("filterCandidates", () => {
  const people = [person(1, "Sam Lee"), person(2, "Alex Samson"), person(3, "Bo", "bo.sam@example.com"), person(4, "Cy")];

  it("ranks name prefixes, then word prefixes, then anywhere in name or email", () => {
    expect(filterCandidates(people, "sam").map((p) => p.id)).toEqual([1, 2, 3]);
    expect(filterCandidates(people, "SAM").map((p) => p.id)).toEqual([1, 2, 3]);
  });

  it("lists everyone by name for an empty query, and caps the list", () => {
    expect(filterCandidates(people, "").map((p) => p.displayName)).toEqual(["Alex Samson", "Bo", "Cy", "Sam Lee"]);
    expect(filterCandidates(people, "", 2)).toHaveLength(2);
    expect(filterCandidates(people, "zz")).toEqual([]);
  });
});

describe("insertMention", () => {
  it("replaces the typed query with @Name and a space, placing the caret after it", () => {
    expect(insertMention("hi @sa there", 3, 6, "Sam Lee")).toEqual({ text: "hi @Sam Lee there", caret: 12 });
    expect(insertMention("@s", 0, 2, "Sam")).toEqual({ text: "@Sam ", caret: 5 });
  });
});
