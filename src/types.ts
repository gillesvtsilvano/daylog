export type EmbedKind = "image" | "code" | "link";

export interface VaultConfig {
  vaultPath: string;
}

export interface AttachmentResult {
  fileName: string;
  relativePath: string;
  absolutePath: string;
  embedKind: EmbedKind;
  language: string | null;
  markdownSnippet: string;
}

export interface NoteSummary {
  date: string;
  title: string;
  preview: string;
  tags: string[];
  apps: string[];
  updatedAt: string;
}

export interface NoteExportResult {
  date: string;
  title: string;
  markdown: string;
  selfContainedMarkdown: string;
  tags: string[];
  apps: string[];
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface AppCount {
  app: string;
  count: number;
}

export interface SystemApp {
  name: string;
  path: string | null;
}

export interface NoteFilter {
  query?: string;
  tag?: string;
  app?: string;
  year?: number;
  month?: number;
}

export interface ReportRequest {
  startDate: string;
  endDate: string;
  tags: string[];
  apps: string[];
  groupBy: "date" | "tag";
  title?: string;
}

export interface ReportResult {
  title: string;
  markdown: string;
  selfContainedMarkdown: string;
  totalDays: number;
  dates: string[];
  tags: string[];
  apps: string[];
}

export type ThemePreference = "system" | "light" | "dark";

export type ConcretePaperStyle =
  | "torn"
  | "spiral-top"
  | "notched-left"
  | "pink-dashed"
  | "ruled-white"
  | "curled"
  | "checklist"
  | "perforated-torn";

export type NotePaperStyle = "mixed" | ConcretePaperStyle;

export type NotePaperPalette =
  | "stationery"
  | "cream"
  | "white"
  | "rose"
  | "peach"
  | "mint"
  | "sky"
  | "graphite";

export type ConcreteTapeStyle =
  | "solid-pink"
  | "polka-mint"
  | "pill-pink"
  | "arrow-mint"
  | "solid-peach"
  | "stripe-lavender"
  | "pill-sky"
  | "arrow-peach"
  | "stamp"
  | "minimal";

export type NoteTapeStyle =
  | "mixed"
  | "ribbon"
  | "pill"
  | "arrow"
  | "solid"
  | "stamp"
  | "minimal"
  | "none";

export type NoteTapeColor =
  | "auto"
  | "pink"
  | "mint"
  | "peach"
  | "lavender"
  | "sky"
  | "butter"
  | "charcoal";

export type NoteTapePosition = "left" | "center" | "right";

export interface NoteStyleSnapshot {
  paperStyle: ConcretePaperStyle;
  paperPalette: NotePaperPalette;
  tapeStyle: ConcreteTapeStyle | null;
  tapeColor: NoteTapeColor;
  tapePosition: NoteTapePosition;
  customized?: boolean;
}

export type NoteStyleMap = Record<string, NoteStyleSnapshot>;

export interface NoteStylesState {
  styles: NoteStyleMap;
  existingDates: string[];
}

export type FontFamilyOption = "system" | "serif" | "handwritten" | "humanist" | "mono";
export type OverlayTone = "light" | "warm" | "dark" | "auto";
export type CardSizeOption = "compact" | "medium" | "large";
export type LineHeightOption = "compact" | "comfortable" | "relaxed";
export type DefaultNoteMode = "read" | "edit";

export interface DaylogPreferences {
  noteStyle: NotePaperStyle;
  paperPalette: NotePaperPalette;
  tapeStyle: NoteTapeStyle;
  tapeColor: NoteTapeColor;
  tapePosition: NoteTapePosition;
  fontFamily: FontFamilyOption;
  fontSize: number;
  lineHeight: LineHeightOption;
  overlayOpacity: number;
  overlayBlur: number;
  overlayTone: OverlayTone;
  cardSize: CardSizeOption;
  showCardPreview: boolean;
  showCardTags: boolean;
  showAllMonthDays: boolean;
  defaultNoteMode: DefaultNoteMode;
  autoSave: boolean;
  spellCheck: boolean;
  quickNoteTimestamp: boolean;
  theme: ThemePreference;
}
