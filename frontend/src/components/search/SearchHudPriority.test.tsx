// @vitest-environment jsdom
/* "$h", "$m" and "$l" typed in the search box become removable High, Medium and Low priority chips. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchHud } from "./SearchHud";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) => select({ location: { pathname: "/" } }),
}));
const useSearchMock = vi.hoisted(() => vi.fn((..._args: unknown[]) => ({ data: undefined, isFetching: false, error: null, pending: false })));
vi.mock("../../queries/useSearch", () => ({ useSearch: useSearchMock }));
vi.mock("../../hooks/useWorkspaceNavigation", () => ({ useOpenInWorkspace: () => (_ws: number | null | undefined, go: () => void) => go() }));

const box = () => screen.getByRole("combobox") as HTMLInputElement;
const chip = (label: string) => screen.queryByRole("button", { name: `Remove ${label} from the filter` });
const lastChips = () => useSearchMock.mock.calls.at(-1)![2] as { kind: string; label: string }[];

afterEach(cleanup);

describe("the priority filter in the search box", () => {
  it("turns $h, $m and $l into priority chips, and the same key again takes it off", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
    render(<SearchHud />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "$" } });
    expect(box().value).toBe("$");
    fireEvent.change(box(), { target: { value: "$h" } });
    expect(box().value).toBe("");
    expect(chip("High")).not.toBeNull();
    fireEvent.change(box(), { target: { value: "$mlaunch" } });
    expect(box().value).toBe("launch");
    expect(lastChips()).toEqual([expect.objectContaining({ kind: "priority", label: "High" }), expect.objectContaining({ kind: "priority", label: "Medium" })]);
    fireEvent.change(box(), { target: { value: "$h" } });
    expect(chip("High")).toBeNull();
    expect(chip("Medium")).not.toBeNull();
  });

  it("works right after a kind prefix", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
    render(<SearchHud />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "!$l" } });
    expect(box().value).toBe("!");
    expect(chip("Low")).not.toBeNull();
  });
});
