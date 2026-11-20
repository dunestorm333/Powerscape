// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SwatchPicker } from "./TagPicker";
import { TagChip } from "./TagChip";

afterEach(cleanup);

const tag = { id: 1, name: "A very long tag name that should truncate", color: "#22c55e" };

describe("TagChip", () => {
  it("renders the tag colour as a gradient with an inset rim and readable text", () => {
    render(<TagChip tag={tag} />);
    const chip = screen.getByText(tag.name).parentElement!;
    expect(chip.style.backgroundImage).toContain("linear-gradient");
    expect(chip.style.boxShadow).toContain("inset");
    expect(chip.style.color).toBe("rgb(255, 255, 255)");
    expect(screen.getByText(tag.name).className).toContain("truncate");
  });

  it("keeps the remove button", () => {
    const onRemove = vi.fn();
    render(<TagChip tag={tag} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: `Remove tag ${tag.name}` }));
    expect(onRemove).toHaveBeenCalled();
  });

  it("stays grey when muted", () => {
    render(<TagChip tag={tag} muted />);
    const chip = screen.getByText(tag.name).parentElement!;
    expect(chip.style.backgroundImage).toBe("");
  });

  it("draws the colour options as the gradients tags wear", () => {
    render(<SwatchPicker value="#6366f1" onChange={() => {}} label="Tag colour" />);
    for (const swatch of screen.getAllByRole("radio")) expect(swatch.style.backgroundImage).toContain("linear-gradient(90deg");
  });
});
