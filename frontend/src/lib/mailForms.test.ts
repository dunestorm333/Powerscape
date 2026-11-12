import { describe, expect, it } from "vitest";
import { invitationSendView, passwordResetSendView, showForgotPassword } from "./mailForms";

describe("invitation send feedback (Settings → Invitations)", () => {
  it("says it was sent when the mail went out", () => {
    const view = invitationSendView({ invitation: { email: "ann@example.com" }, emailSent: true });
    expect(view).toEqual({ kind: "sent", message: "Invitation sent to ann@example.com." });
  });

  it("keeps the copy-link state when mail is disabled — without calling it a failure", () => {
    const view = invitationSendView({ invitation: { email: "ann@example.com" }, emailSent: false });
    expect(view.kind).toBe("copy");
    expect(view.message).toMatch(/Email is off/);
    expect(view.message).toMatch(/Copy the link/);
  });

  it("names the reason when a send failed", () => {
    const view = invitationSendView({ invitation: { email: "ann@example.com" }, emailSent: false, emailError: "connect ECONNREFUSED" });
    expect(view.kind).toBe("copy");
    expect(view.message).toContain("connect ECONNREFUSED");
  });
});

describe("password reset by an admin (Settings → People)", () => {
  it("reports the mailed link", () => {
    expect(passwordResetSendView({ emailSent: true }, "bob@example.com")).toEqual({
      kind: "sent",
      message: "Reset link sent to bob@example.com.",
    });
  });

  it("falls to handing the link over when mail is off or the send failed", () => {
    const disabled = passwordResetSendView({ emailSent: false }, "bob@example.com");
    expect(disabled.kind).toBe("copy");
    expect(disabled.message).toMatch(/Email is off/);
    const failed = passwordResetSendView({ emailSent: false, emailError: "no relay" }, "bob@example.com");
    expect(failed.kind).toBe("copy");
    expect(failed.message).toContain("no relay");
  });
});

describe("the login page's 'Forgot password?'", () => {
  it("exists only while the instance can mail a link", () => {
    expect(showForgotPassword(true)).toBe(true);
    expect(showForgotPassword(false)).toBe(false);
  });
});
