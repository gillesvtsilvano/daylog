import { describe, expect, it } from "vitest";
import {
  CONCRETE_PAPER_STYLES,
  CONCRETE_PAPER_STYLE_OPTIONS,
  DEFAULT_PREFERENCES,
  PAPER_PALETTE_OPTIONS,
  buildNoteStyleSnapshot,
  pruneLegacyDefaultNoteStyles,
  resolveCardPaperStyle,
  resolveCardTapeStyle,
  resolveEffectiveNoteStyle,
  resolveFontFamilyCss,
} from "./preferences";
import { daysInMonth, makeIsoDate } from "./date";

describe("overlay customization preferences", () => {
  it("uses clean pastel stationery defaults for overlay", () => {
    expect(DEFAULT_PREFERENCES.overlayTone).toBe("light");
    expect(DEFAULT_PREFERENCES.paperPalette).toBe("stationery");
    expect(CONCRETE_PAPER_STYLE_OPTIONS.length).toBe(CONCRETE_PAPER_STYLES.length);
    expect(PAPER_PALETTE_OPTIONS.some((p) => p.value === "peach")).toBe(true);
    expect("applyStyleToAllNotes" in DEFAULT_PREFERENCES).toBe(false);
    expect("floatingPaperStyle" in DEFAULT_PREFERENCES).toBe(false);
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

  it("keeps customized notes untouched while non-customized notes follow default preference changes", () => {
    const customStyle = {
      ...buildNoteStyleSnapshot(
        {
          ...DEFAULT_PREFERENCES,
          noteStyle: "spiral-top",
          paperPalette: "cream",
          tapeStyle: "ribbon",
          tapeColor: "mint",
          tapePosition: "left",
        },
        "2026-12-24"
      ),
      customized: true,
    };

    const updatedPrefs = {
      ...DEFAULT_PREFERENCES,
      noteStyle: "curled" as const,
      paperPalette: "rose" as const,
      tapeStyle: "stamp" as const,
      tapeColor: "pink" as const,
      tapePosition: "right" as const,
    };

    // Customized note keeps its individual style even when default preferences change
    const customResolved = resolveEffectiveNoteStyle(
      customStyle,
      updatedPrefs,
      "2026-12-24"
    );
    expect(customResolved).toEqual(customStyle);

    // Note without individual customization follows the updated default style automatically
    const defaultNoteResolved = resolveEffectiveNoteStyle(
      undefined,
      updatedPrefs,
      "2026-12-27"
    );
    expect(defaultNoteResolved.paperStyle).toBe("curled");
    expect(defaultNoteResolved.paperPalette).toBe("rose");
    expect(defaultNoteResolved.tapeStyle).toBe("stamp");
    expect(defaultNoteResolved.tapeColor).toBe("pink");
    expect(defaultNoteResolved.tapePosition).toBe("right");
  });

  it("prunes legacy default snapshots while preserving customized notes", () => {
    const legacyDefault = buildNoteStyleSnapshot(DEFAULT_PREFERENCES, "2026-12-20");
    const legacyCustom = buildNoteStyleSnapshot(
      {
        ...DEFAULT_PREFERENCES,
        noteStyle: "curled",
        paperPalette: "sky",
        tapeStyle: "stamp",
      },
      "2026-12-21"
    );
    const explicitCustomMatchingDefault = {
      ...buildNoteStyleSnapshot(DEFAULT_PREFERENCES, "2026-12-22"),
      customized: true,
    };

    const { styles, changed } = pruneLegacyDefaultNoteStyles(
      {
        "2026-12-20": legacyDefault,
        "2026-12-21": legacyCustom,
        "2026-12-22": explicitCustomMatchingDefault,
      },
      DEFAULT_PREFERENCES
    );

    expect(changed).toBe(true);
    // Legacy snapshot equal to current default is removed so it follows future default changes
    expect(styles["2026-12-20"]).toBeUndefined();
    // Legacy snapshot that differed from default is preserved and marked customized
    expect(styles["2026-12-21"]).toEqual({ ...legacyCustom, customized: true });
    // Explicitly customized note stays protected even if defaults match it
    expect(styles["2026-12-22"]).toEqual(explicitCustomMatchingDefault);

    // Second pass is idempotent
    const secondPass = pruneLegacyDefaultNoteStyles(styles, DEFAULT_PREFERENCES);
    expect(secondPass.changed).toBe(false);
    expect(secondPass.styles).toEqual(styles);
  });
});
