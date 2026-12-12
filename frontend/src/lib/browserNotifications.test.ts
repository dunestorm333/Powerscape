// @vitest-environment jsdom
import type { NotificationEventDTO } from "@powerscape/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseNotificationEvent,
  sendTestBrowserNotification,
  showBrowserNotification,
} from "./browserNotifications";

let permission: NotificationPermission;
let shown: {
  title: string;
  options: NotificationOptions;
  onclick?: () => void;
}[];
let nextId = 1000;

const event = (
  over: Partial<NotificationEventDTO> = {},
): NotificationEventDTO => ({
  id: nextId++,
  type: "task_delegated",
  title: "Task assigned",
  text: "Write the report",
  link: "/projects/3/tasks/9",
  ...over,
});

beforeEach(() => {
  permission = "granted";
  shown = [];
  localStorage.clear();
  vi.stubGlobal(
    "Notification",
    class {
      static get permission() {
        return permission;
      }
      onclick?: () => void;
      close = vi.fn();
      constructor(
        readonly title: string,
        readonly options: NotificationOptions,
      ) {
        shown.push(this);
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("browser notifications", () => {
  it("shows the title and text, tagged by id, when permitted", () => {
    const e = event();
    expect(showBrowserNotification(e, () => undefined)).toBe(true);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe("Task assigned");
    expect(shown[0]!.options).toEqual({
      body: "Write the report",
      tag: `powerscape-${e.id}`,
    });
  });

  it("fires once per notification, even when another tab claimed it first", () => {
    const e = event();
    // Another tab of this browser has already claimed it.
    localStorage.setItem(`powerscape:notified:${e.id}`, String(Date.now()));
    expect(showBrowserNotification(e, () => undefined)).toBe(false);
    const f = event();
    expect(showBrowserNotification(f, () => undefined)).toBe(true);
    expect(showBrowserNotification(f, () => undefined)).toBe(false);
    expect(shown).toHaveLength(1);
  });

  it("never fires when permission is denied or not asked", () => {
    permission = "denied";
    expect(showBrowserNotification(event(), () => undefined)).toBe(false);
    permission = "default";
    expect(showBrowserNotification(event(), () => undefined)).toBe(false);
    expect(shown).toHaveLength(0);
  });

  it("focuses the tab and opens the link on click", () => {
    const focus = vi.spyOn(window, "focus").mockImplementation(() => undefined);
    const open = vi.fn();
    showBrowserNotification(event(), open);
    shown[0]!.onclick!();
    expect(focus).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("/projects/3/tasks/9");
  });

  it("sends a local test notification when allowed", async () => {
    expect(await sendTestBrowserNotification("Powerscape")).toBe("sent");
    expect(shown[0]!.title).toBe("Powerscape");
    expect(shown[0]!.options.body).toBeTruthy();
  });

  it("asks for permission first on a test when undecided, and reports a refusal", async () => {
    permission = "default";
    (
      Notification as unknown as { requestPermission: () => Promise<string> }
    ).requestPermission = async () => {
      permission = "denied";
      return "denied";
    };
    expect(await sendTestBrowserNotification("Powerscape")).toBe("denied");
    expect(shown).toHaveLength(0);
  });

  it("reports unsupported browsers on a test", async () => {
    vi.stubGlobal("Notification", undefined);
    expect(await sendTestBrowserNotification("Powerscape")).toBe("unsupported");
  });

  it("parses the stream payload and ignores junk", () => {
    expect(
      parseNotificationEvent(
        JSON.stringify({
          id: 4,
          type: "due",
          title: "T",
          text: null,
          link: null,
          browser: true,
        }),
      ),
    ).toMatchObject({
      id: 4,
      text: null,
    });
    expect(parseNotificationEvent("not json")).toBeNull();
    expect(parseNotificationEvent("{}")).toBeNull();
    expect(parseNotificationEvent("1")).toBeNull();
  });
});
