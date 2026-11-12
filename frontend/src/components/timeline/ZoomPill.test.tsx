// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useUiStore } from "../../stores/uiStore";
import { ZoomPill } from "./ZoomPill";

/**
 * The Zoom pill (Phase 6.11) as one component test: the four levels in order, the selected one
 * marked, and a click moving the scale. The store is session-only, so each case resets it.
 */
describe("Zoom pill", () => {
  beforeEach(() => {
    useUiStore.setState({ zoom: "month" });
  });
  afterEach(cleanup);

  const options = () => screen.getAllByRole("radio");

  it("lists all four levels, finest first and half-year last", () => {
    render(<ZoomPill />);
    expect(options().map((b) => b.textContent)).toEqual(["Week", "Month", "Quarter", "Half-year"]);
  });

  it("marks the selected level", () => {
    useUiStore.setState({ zoom: "quarter" });
    render(<ZoomPill />);
    expect(options().map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "false", "true", "false"]);
  });

  it("switches the scale on click", () => {
    render(<ZoomPill />);
    fireEvent.click(screen.getByRole("radio", { name: "Half-year" }));
    expect(useUiStore.getState().zoom).toBe("half");
    expect(screen.getByRole("radio", { name: "Half-year" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Month" }).getAttribute("aria-checked")).toBe("false");
  });
});
