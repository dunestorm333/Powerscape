// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Avatar } from "./TaskRow";

afterEach(cleanup);

function show(userId: number | null) {
  const qc = new QueryClient();
  qc.setQueryData(["users"], [{ id: 2, displayName: "Bea Lee", accentColor: "#10b981", isActive: true }]);
  const { container } = render(
    <QueryClientProvider client={qc}>
      <Avatar name="Bea Lee" userId={userId} />
    </QueryClientProvider>,
  );
  return container.firstElementChild as HTMLElement;
}

describe("Avatar", () => {
  it("fills a member's initials with their profile colour", () => {
    const avatar = show(2);
    expect(avatar.textContent).toBe("BL");
    expect(avatar.style.backgroundColor).toBe("rgb(16, 185, 129)");
  });

  it("stays grey for nobody", () => {
    expect(show(null).style.backgroundColor).toBe("");
  });
});
