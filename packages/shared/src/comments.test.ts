import { describe, expect, it } from "vitest";
import {
  COMMENT_MAX_LENGTH,
  commentBody,
  commentFirstLine,
  commentLength,
  commentPlainText,
  commentSegments,
  mentionToken,
  normalizeCommentBody,
  parseMentionIds,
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
});

describe("comment text", () => {
  it("keeps line breaks, normalises them and trims the ends", () => {
    expect(normalizeCommentBody("  one\r\ntwo\rthree\n\n")).toBe("one\ntwo\nthree");
    expect(commentBody.parse(" a\n\nb ")).toBe("a\n\nb");
  });

  it("counts characters, a mention as one, and allows at most 5,000", () => {
    expect(commentLength("ab@[user:12345]c")).toBe(4);
    expect(commentLength("😀")).toBe(1);
    expect(commentBody.safeParse("x".repeat(COMMENT_MAX_LENGTH)).success).toBe(true);
    expect(commentBody.safeParse("x".repeat(COMMENT_MAX_LENGTH + 1)).success).toBe(false);
    expect(commentBody.safeParse(`${"x".repeat(COMMENT_MAX_LENGTH - 1)}@[user:123456]`).success).toBe(true);
    expect(commentBody.safeParse("   \n ").success).toBe(false);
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
