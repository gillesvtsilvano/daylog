import { describe, expect, it } from "vitest";
import {
  CONCRETE_PAPER_STYLES,
  DEFAULT_PREFERENCES,
  FLOATING_PAPER_STYLE_OPTIONS,
  PAPER_PALETTE_OPTIONS,
  resolveCardPaperStyle,
  resolveCardTapeStyle,
  resolveFontFamilyCss,
} from "./preferences";
import { daysInMonth, makeIsoDate } from "./date";

describe("overlay customization preferences", () => {
  it("uses clean pastel stationery defaults for overlay and floating paper", () => {
    expect(DEFAULT_PREFERENCES.overlayTone).toBe("light");
    expect(DEFAULT_PREFERENCES.paperPalette).toBe("stationery");
    expect(CONCRETE_PAPER_STYLES).toContain(DEFAULT_PREFERENCES.floatingPaperStyle);
    expect(FLOATING_PAPER_STYLE_OPTIONS.length).toBe(CONCRETE_PAPER_STYLES.length);
    expect(PAPER_PALETTE_OPTIONS.some((p) => p.value === "peach")).toBe(true);
  });

  it("resolves mixed paper styles deterministically by day", () => {
    const s1 = resolveCardPaperStyle("mixed", "2026-12-01");
    const s2 = resolveCardPaperStyle("mixed", "2026-12-02");
    expect(CONCRETE_PAPER_STYLES).toContain(s1);
    expect(CONCRETE_PAPER_STYLES).toContain(s2);
    expect(s1).not.toBe(s2);
    expect(resolveCardPaperStyle("curled", "2026-12-01")).toBe("curled");
  });

  it("resolves washi tape styles and supports disabling tape", () => {
    expect(resolveCardTapeStyle("none", "2026-12-26")).toBeNull();
    expect(resolveCardTapeStyle("mixed", "2026-12-26")).toBeTruthy();
    expect(resolveCardTapeStyle("arrow", "2026-12-01")).toBe("arrow-mint");
  });

  it("resolves font families and month date helpers", () => {
    expect(resolveFontFamilyCss("serif")).toContain("Georgia");
    expect(resolveFontFamilyCss("mono")).toContain("monospace");
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(makeIsoDate(2026, 12, 5)).toBe("2026-12-05");
  });
});
