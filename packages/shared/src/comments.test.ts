import { describe, expect, it } from "vitest";
import {
  COMMENT_MAX_LENGTH,
  commentBody,
  commentExcerpt,
  commentFirstLine,
  commentLength,
  commentPlainText,
  commentSegments,
  currentReferenceTokens,
  mentionToken,
  normalizeCommentBody,
  parseMentionIds,
  parseReferenceIds,
  referenceToken,
} from "./comments.js";
import { notificationPath, notificationTarget, notificationText } from "./notifications.js";

describe("mention tokens", () => {
  it("store a user id and parse back each id once, in order", () => {
    expect(mentionToken(42)).toBe("@[user:42]");
    expect(parseMentionIds("Hi @[user:3] and @[user:12], cc @[user:3]")).toEqual([3, 12]);
    expect(parseMentionIds("@[user:x] @[user:] @user:4 [user:5] @[user:0]")).toEqual([]);
  });

  it("read as names in plain text, a missing user as Former member", () => {
    const names = new Map([[3, "Sam"]]);
    expect(commentPlainText("Hi @[user:3] and @[user:9]", (id) => names.get(id) ?? null)).toBe("Hi @Sam and @Former member");
  });

  it("give a notification its first non-blank line, cut to length", () => {
    expect(commentFirstLine("\n\n  @[user:3] look  \nsecond", () => "Sam")).toBe("@Sam look");
    expect(commentFirstLine("x".repeat(300), () => null)).toHaveLength(200);
    expect(commentFirstLine("x".repeat(300), () => null).endsWith("…")).toBe(true);
  });

  it("give the card its first few lines, blank ones dropped, cut to length", () => {
    expect(commentExcerpt("  one\n\n  two\nthree\nfour\nfive\nsix", () => null)).toBe("one\ntwo\nthree\nfour\nfive");
    expect(commentExcerpt("x".repeat(500), () => null)).toHaveLength(400);
    expect(commentExcerpt("x".repeat(500), () => null).endsWith("…")).toBe(true);
    const names = new Map([[3, "Sam"]]);
    expect(commentExcerpt(`a @[user:3] b\n![task:3]`, (id) => names.get(id) ?? null, 5, 400, (id) => (id === 3 ? "Build" : null))).toBe("a @Sam b\n!Build");
  });
});

describe("comment text", () => {
  it("keeps line breaks, normalises them and trims the ends", () => {
    expect(normalizeCommentBody("  one\r\ntwo\rthree\n\n")).toBe("one\ntwo\nthree");
    expect(commentBody.parse(" a\n\nb ")).toBe("a\n\nb");
  });

  it("counts characters, a mention as one, and allows at most 5,000", () => {
    expect(commentLength("ab@[user:12345]c")).toBe(4);
    expect(commentLength("ab![task:12345]c")).toBe(4);
    expect(commentLength("ab!![task:12345]c")).toBe(4);
    expect(commentLength("😀")).toBe(1);
    expect(commentBody.safeParse("x".repeat(COMMENT_MAX_LENGTH)).success).toBe(true);
    expect(commentBody.safeParse("x".repeat(COMMENT_MAX_LENGTH + 1)).success).toBe(false);
    expect(commentBody.safeParse(`${"x".repeat(COMMENT_MAX_LENGTH - 1)}@[user:123456]`).success).toBe(true);
    expect(commentBody.safeParse("   \n ").success).toBe(false);
  });
});

describe("reference tokens", () => {
  it("store a task id and parse back each id once, in order", () => {
    expect(referenceToken(42)).toBe("![task:42]");
    expect(parseReferenceIds("See ![task:3] and ![task:12], cc ![task:3]")).toEqual([3, 12]);
    expect(parseReferenceIds("![task:x] ![task:] !task:4 [task:5] ![task:0]")).toEqual([]);
  });

  it("read the older !![task:<id>] form as the same reference", () => {
    expect(parseReferenceIds("Old !![task:3], new ![task:12], again ![task:3]")).toEqual([3, 12]);
    expect(parseReferenceIds("!![task:x] !![task:] !!task:4 !![task:0]")).toEqual([]);
    expect(commentSegments("Old !![task:7] new ![task:8]")).toEqual([
      { type: "text", text: "Old " },
      { type: "reference", taskId: 7 },
      { type: "text", text: " new " },
      { type: "reference", taskId: 8 },
    ]);
    // A "!" of prose just before a token stays prose.
    expect(commentSegments("Wow! ![task:7]")).toEqual([
      { type: "text", text: "Wow! " },
      { type: "reference", taskId: 7 },
    ]);
    expect(currentReferenceTokens("Old !![task:3], new ![task:4] @[user:1]")).toBe("Old ![task:3], new ![task:4] @[user:1]");
  });

  it("read as titles in plain text when a resolver is given, or stay stored otherwise", () => {
    const titles = new Map([[3, "Build"]]);
    const titleOf = (id: number) => titles.get(id) ?? null;
    expect(commentPlainText("See ![task:3] and ![task:9]", () => "Sam", titleOf)).toBe("See !Build and !Unavailable task");
    expect(commentPlainText("See !![task:3] (older form)", () => "Sam", titleOf)).toBe("See !Build (older form)");
    expect(commentPlainText("See ![task:3]", () => "Sam")).toBe("See ![task:3]");
    expect(commentFirstLine("  ![task:3] is ready  ", () => "Sam", 200, titleOf)).toBe("!Build is ready");
  });

  it("are rejected outside the commented task's project by the shared schema's caller, not here", () => {
    // The reference scope is a server rule (commentService); the token itself is just text.
    expect(commentLength("![task:1]")).toBe(1);
  });
});

describe("comment segments with references", () => {
  it("split text, links, mentions and references", () => {
    expect(commentSegments("Fix ![task:7] with @[user:3] 🙌")).toEqual([
      { type: "text", text: "Fix " },
      { type: "reference", taskId: 7 },
      { type: "text", text: " with " },
      { type: "mention", userId: 3 },
      { type: "text", text: " 🙌" },
    ]);
  });

  it("never linkify a reference token, and keep adjacent text whole", () => {
    expect(commentSegments("![task:7]![task:8]")).toEqual([
      { type: "reference", taskId: 7 },
      { type: "reference", taskId: 8 },
    ]);
  });
});

describe("comment segments", () => {
  it("split text, links and mentions, keeping line breaks in text", () => {
    expect(commentSegments("Hi @[user:3],\nsee https://example.com/a?b=1.")).toEqual([
      { type: "text", text: "Hi " },
      { type: "mention", userId: 3 },
      { type: "text", text: ",\nsee " },
      { type: "url", text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { type: "text", text: "." },
    ]);
  });

  it("link www. addresses over https and leave an unbalanced bracket out", () => {
    expect(commentSegments("(www.example.com/x)")).toEqual([
      { type: "text", text: "(" },
      { type: "url", text: "www.example.com/x", href: "https://www.example.com/x" },
      { type: "text", text: ")" },
    ]);
    expect(commentSegments("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual([
      { type: "url", text: "https://en.wikipedia.org/wiki/Foo_(bar)", href: "https://en.wikipedia.org/wiki/Foo_(bar)" },
    ]);
  });

  it("never link other schemes, and keep plain text whole", () => {
    expect(commentSegments("javascript:alert(1) ftp://x.org mailto:a@b.c")).toEqual([
      { type: "text", text: "javascript:alert(1) ftp://x.org mailto:a@b.c" },
    ]);
    expect(commentSegments("")).toEqual([]);
    expect(commentSegments("@[user:1]@[user:2]")).toEqual([
      { type: "mention", userId: 1 },
      { type: "mention", userId: 2 },
    ]);
  });
});

describe("comment_mention notifications", () => {
  const n = (payload: Record<string, unknown>) => ({ type: "comment_mention" as const, entityType: "task", entityId: 7, payload });

  it("say who mentioned you on which task, with the comment's first line", () => {
    expect(notificationText(n({ authorName: "Sam", taskTitle: "Build", excerpt: "Can you look?" }))).toEqual({
      title: "Sam mentioned you on “Build”",
      detail: "Can you look?",
      tone: "info",
    });
  });

  it("open the task sheet at the comment", () => {
    const path = (payload: Record<string, unknown>) => notificationPath(notificationTarget(n(payload))!);
    expect(path({ projectId: 4, taskId: 7, commentId: 12 })).toBe("/projects/4/tasks/7?comment=12");
    expect(path({ projectId: 4, taskId: 7, commentId: 12, isBacklog: true })).toBe("/backlog?task=7&comment=12");
    expect(path({ projectId: 4, taskId: 7, commentId: 12, isPersonal: true })).toBe("/board?task=7&comment=12");
    expect(path({ projectId: 4, taskId: 7 })).toBe("/projects/4/tasks/7");
  });
});
