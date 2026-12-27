import type {
  ConcretePaperStyle,
  ConcreteTapeStyle,
  DaylogPreferences,
  FontFamilyOption,
  LineHeightOption,
  NotePaperPalette,
  NotePaperStyle,
  NoteStyleMap,
  NoteStyleSnapshot,
  NoteTapeColor,
  NoteTapePosition,
  NoteTapeStyle,
} from "../types";

export const PREFERENCES_STORAGE_KEY = "daylog-preferences-v3";

export const DEFAULT_PREFERENCES: DaylogPreferences = {
  noteStyle: "mixed",
  paperPalette: "stationery",
  tapeStyle: "mixed",
  tapeColor: "auto",
  tapePosition: "center",
  fontFamily: "system",
  fontSize: 15,
  lineHeight: "comfortable",
  overlayOpacity: 0.68,
  overlayBlur: 14,
  overlayTone: "light",
  cardSize: "medium",
  showCardPreview: true,
  showCardTags: true,
  showAllMonthDays: false,
  defaultNoteMode: "read",
  autoSave: true,
  spellCheck: true,
  quickNoteTimestamp: true,
  theme: "light",
};

export const CONCRETE_PAPER_STYLES: ConcretePaperStyle[] = [
  "torn",
  "spiral-top",
  "notched-left",
  "pink-dashed",
  "ruled-white",
  "curled",
  "checklist",
  "perforated-torn",
];

export const PAPER_STYLE_OPTIONS: Array<{ value: NotePaperStyle; label: string; hint: string }> = [
  { value: "mixed", label: "Mural Variado", hint: "Alterna todos os papéis" },
  { value: "torn", label: "Papel Rasgado", hint: "Base rasgada estilo bloco" },
  { value: "spiral-top", label: "Caderno Pautado", hint: "Furos no topo + pautas" },
  { value: "notched-left", label: "Folha de Fichário", hint: "Recortes laterais" },
  { value: "pink-dashed", label: "Bloco Pontilhado", hint: "Picote + linhas pontilhadas" },
  { value: "ruled-white", label: "Pautado Clássico", hint: "Linhas limpas" },
  { value: "curled", label: "Post-it Dobrado", hint: "Canto inferior dobrado" },
  { value: "checklist", label: "Lista com Caixas", hint: "Caixinhas de tarefas" },
  { value: "perforated-torn", label: "Bloco Perfurado", hint: "Furos + lateral rasgada" },
];

export const CONCRETE_PAPER_STYLE_OPTIONS: Array<{
  value: ConcretePaperStyle;
  label: string;
  hint: string;
}> = PAPER_STYLE_OPTIONS.filter(
  (opt): opt is { value: ConcretePaperStyle; label: string; hint: string } =>
    opt.value !== "mixed"
);

export const PAPER_PALETTE_OPTIONS: Array<{ value: NotePaperPalette; label: string; swatch: string }> = [
  {
    value: "stationery",
    label: "Papelaria",
    swatch: "linear-gradient(135deg, #f5e5c8 0%, #f9bcc4 50%, #c6e4d8 100%)",
  },
  { value: "cream", label: "Creme", swatch: "#f5ebd6" },
  { value: "white", label: "Branco", swatch: "#ffffff" },
  { value: "rose", label: "Rosa", swatch: "#f9c2ca" },
  { value: "peach", label: "Pêssego", swatch: "#fae0c8" },
  { value: "mint", label: "Menta", swatch: "#d6efe5" },
  { value: "sky", label: "Lavanda", swatch: "#dfe6f7" },
  { value: "graphite", label: "Grafite", swatch: "#292625" },
];

export const TAPE_STYLE_OPTIONS: Array<{ value: NoteTapeStyle; label: string }> = [
  { value: "mixed", label: "Variadas" },
  { value: "ribbon", label: "Bandeirinha" },
  { value: "pill", label: "Arredondada" },
  { value: "arrow", label: "Seta" },
  { value: "solid", label: "Fita reta" },
  { value: "stamp", label: "Carimbo" },
  { value: "minimal", label: "Minimalista" },
  { value: "none", label: "Sem data no topo" },
];

export const TAPE_COLOR_OPTIONS: Array<{
  value: NoteTapeColor;
  label: string;
  swatch: string;
}> = [
  {
    value: "auto",
    label: "Variada",
    swatch: "linear-gradient(135deg, #f9b5bd 0%, #c5e5d9 50%, #f7c79d 100%)",
  },
  { value: "pink", label: "Rosa", swatch: "#f9b5bd" },
  { value: "mint", label: "Menta", swatch: "#c5e5d9" },
  { value: "peach", label: "Pêssego", swatch: "#f7c79d" },
  { value: "lavender", label: "Lavanda", swatch: "#dfd2e6" },
  { value: "sky", label: "Azul", swatch: "#ced9ec" },
  { value: "butter", label: "Amarelo", swatch: "#f7e2a4" },
  { value: "charcoal", label: "Grafite", swatch: "#35302d" },
];

export const TAPE_POSITION_OPTIONS: Array<{ value: NoteTapePosition; label: string }> = [
  { value: "left", label: "Esquerda" },
  { value: "center", label: "Centro" },
  { value: "right", label: "Direita" },
];

export const FONT_FAMILY_OPTIONS: Array<{ value: FontFamilyOption; label: string; css: string }> = [
  {
    value: "system",
    label: "Sans Moderna",
    css: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
  },
  {
    value: "humanist",
    label: "Humanista",
    css: '"Avenir Next", Avenir, "Segoe UI", "Trebuchet MS", sans-serif',
  },
  {
    value: "serif",
    label: "Serifa Editorial",
    css: '"Iowan Old Style", "New York", Georgia, "Times New Roman", serif',
  },
  {
    value: "handwritten",
    label: "Caderno / Manuscrita",
    css: '"Bradley Hand", "Marker Felt", "Segoe Print", "Chalkboard SE", cursive',
  },
  {
    value: "mono",
    label: "Monoespaçada",
    css: '"SF Mono", "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace',
  },
];

export function resolveFontFamilyCss(opt: FontFamilyOption): string {
  return FONT_FAMILY_OPTIONS.find((f) => f.value === opt)?.css ?? FONT_FAMILY_OPTIONS[0].css;
}

export function resolveLineHeightNumber(opt: LineHeightOption): number {
  switch (opt) {
    case "compact":
      return 1.45;
    case "relaxed":
      return 1.9;
    default:
      return 1.65;
  }
}

export function resolveCardPaperStyle(
  prefStyle: NotePaperStyle,
  dateIso: string
): ConcretePaperStyle {
  if (prefStyle !== "mixed") return prefStyle;
  const day = Number(dateIso.split("-")[2]) || 1;
  return CONCRETE_PAPER_STYLES[(day - 1) % CONCRETE_PAPER_STYLES.length];
}

export function resolveCardTapeStyle(
  prefTape: NoteTapeStyle,
  dateIso: string
): ConcreteTapeStyle | null {
  if (prefTape === "none") return null;
  const day = Number(dateIso.split("-")[2]) || 1;
  const groups: Record<Exclude<NoteTapeStyle, "none">, ConcreteTapeStyle[]> = {
    mixed: [
      "solid-pink",
      "polka-mint",
      "pill-pink",
      "arrow-mint",
      "solid-peach",
      "stripe-lavender",
      "pill-sky",
      "arrow-peach",
    ],
    ribbon: ["polka-mint", "stripe-lavender"],
    pill: ["pill-pink", "pill-sky"],
    arrow: ["arrow-mint", "arrow-peach"],
    solid: ["solid-pink", "solid-peach"],
    stamp: ["stamp"],
    minimal: ["minimal"],
  };
  const choices = groups[prefTape];
  return choices[(day - 1) % choices.length];
}

export function buildNoteStyleSnapshot(
  preferences: DaylogPreferences,
  dateIso: string
): NoteStyleSnapshot {
  return {
    paperStyle: resolveCardPaperStyle(preferences.noteStyle, dateIso),
    paperPalette: preferences.paperPalette,
    tapeStyle: resolveCardTapeStyle(preferences.tapeStyle, dateIso),
    tapeColor: preferences.tapeColor,
    tapePosition: preferences.tapePosition,
  };
}

export function noteStyleSnapshotsEqual(
  a: NoteStyleSnapshot,
  b: NoteStyleSnapshot
): boolean {
  return (
    a.paperStyle === b.paperStyle &&
    a.paperPalette === b.paperPalette &&
    a.tapeStyle === b.tapeStyle &&
    a.tapeColor === b.tapeColor &&
    a.tapePosition === b.tapePosition
  );
}

/**
 * Normaliza entradas legadas de `note-styles.json`:
 * - Notas explicitamente personalizadas (`customized: true`) são preservadas.
 * - Entradas legadas (sem `customized`) que correspondem ao padrão atual são removidas
 *   para que passem a acompanhar alterações no estilo padrão.
 * - Entradas legadas que diferem do padrão atual são marcadas como `customized: true`
 *   para continuarem protegidas contra futuras mudanças no padrão.
 */
export function pruneLegacyDefaultNoteStyles(
  styles: NoteStyleMap,
  preferences: DaylogPreferences
): { styles: NoteStyleMap; changed: boolean } {
  const next: NoteStyleMap = {};
  let changed = false;

  for (const [date, style] of Object.entries(styles)) {
    if (style.customized === true) {
      next[date] = style;
      continue;
    }

    const defaultForDate = buildNoteStyleSnapshot(preferences, date);
    if (noteStyleSnapshotsEqual(style, defaultForDate)) {
      changed = true;
      continue;
    }

    next[date] = { ...style, customized: true };
    changed = true;
  }

  return { styles: next, changed };
}

export function resolveEffectiveNoteStyle(
  savedStyle: NoteStyleSnapshot | undefined,
  preferences: DaylogPreferences,
  dateIso: string
): NoteStyleSnapshot {
  if (savedStyle) return savedStyle;
  return buildNoteStyleSnapshot(preferences, dateIso);
}

export function applyPreferencesToDocument(preferences: DaylogPreferences): void {
  const root = document.documentElement;
  if (preferences.theme === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", preferences.theme);
  }
  root.setAttribute("data-overlay-tone", preferences.overlayTone);
  root.style.setProperty("--note-font-family", resolveFontFamilyCss(preferences.fontFamily));
  root.style.setProperty("--note-font-size", `${preferences.fontSize}px`);
  root.style.setProperty(
    "--note-line-height",
    String(resolveLineHeightNumber(preferences.lineHeight))
  );
  root.style.setProperty("--overlay-opacity", String(preferences.overlayOpacity));
  root.style.setProperty("--overlay-blur", `${preferences.overlayBlur}px`);
}

export function loadPreferences(): DaylogPreferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<DaylogPreferences>;
    return {
      noteStyle: parsed.noteStyle ?? DEFAULT_PREFERENCES.noteStyle,
      paperPalette: parsed.paperPalette ?? DEFAULT_PREFERENCES.paperPalette,
      tapeStyle: parsed.tapeStyle ?? DEFAULT_PREFERENCES.tapeStyle,
      tapeColor: parsed.tapeColor ?? DEFAULT_PREFERENCES.tapeColor,
      tapePosition: parsed.tapePosition ?? DEFAULT_PREFERENCES.tapePosition,
      fontFamily: parsed.fontFamily ?? DEFAULT_PREFERENCES.fontFamily,
      fontSize: clampNumber(parsed.fontSize ?? DEFAULT_PREFERENCES.fontSize, 12, 22),
      lineHeight: parsed.lineHeight ?? DEFAULT_PREFERENCES.lineHeight,
      overlayOpacity: clampNumber(
        parsed.overlayOpacity ?? DEFAULT_PREFERENCES.overlayOpacity,
        0.15,
        0.96
      ),
      overlayBlur: clampNumber(parsed.overlayBlur ?? DEFAULT_PREFERENCES.overlayBlur, 0, 28),
      overlayTone: parsed.overlayTone ?? DEFAULT_PREFERENCES.overlayTone,
      cardSize: parsed.cardSize ?? DEFAULT_PREFERENCES.cardSize,
      showCardPreview: parsed.showCardPreview ?? DEFAULT_PREFERENCES.showCardPreview,
      showCardTags: parsed.showCardTags ?? DEFAULT_PREFERENCES.showCardTags,
      showAllMonthDays: parsed.showAllMonthDays ?? DEFAULT_PREFERENCES.showAllMonthDays,
      defaultNoteMode: parsed.defaultNoteMode ?? DEFAULT_PREFERENCES.defaultNoteMode,
      autoSave: parsed.autoSave ?? DEFAULT_PREFERENCES.autoSave,
      spellCheck: parsed.spellCheck ?? DEFAULT_PREFERENCES.spellCheck,
      quickNoteTimestamp: parsed.quickNoteTimestamp ?? DEFAULT_PREFERENCES.quickNoteTimestamp,
      theme: parsed.theme ?? DEFAULT_PREFERENCES.theme,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: DaylogPreferences): void {
  try {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function clampNumber(val: number, min: number, max: number): number {
  if (Number.isNaN(val)) return min;
  return Math.min(max, Math.max(min, val));
}
