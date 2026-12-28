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

export type ShellKind = "zsh" | "fish" | "bash" | "powershell" | "cmd";

export interface ShellOption {
  name: ShellKind;
  label: string;
  isDefault: boolean;
  detected: boolean;
}

export interface ShellHistoryEntry {
  id: string;
  shell: ShellKind;
  command: string;
  timestamp: number | null;
  timeLabel: string | null;
  sensitive: boolean;
}

export interface ShellSourceInfo {
  shell: ShellKind;
  path: string | null;
  detected: boolean;
  hasTimestamps: boolean;
  matchedCount: number;
  untimestampedCount: number;
  note: string | null;
}

export interface ShellHistoryResponse {
  date: string;
  os: string;
  defaultShell: ShellKind;
  requestedShell: ShellKind | "all";
  entries: ShellHistoryEntry[];
  untimestampedEntries: ShellHistoryEntry[];
  sources: ShellSourceInfo[];
}

export type BrowserEngine = "chromium" | "firefox" | "safari";

export interface BrowserProfile {
  id: string;
  browserName: string;
  profileName: string | null;
  engine: BrowserEngine;
  accessible: boolean;
  permissionHint: string | null;
}

export interface BrowserVisit {
  url: string;
  title: string;
  domain: string;
  visitedAt: string;
  timeHhmm: string;
  visitEpochMs: number;
  visitCount: number;
  browserId: string;
  browserName: string;
  profileName: string | null;
}

export interface BrowserHistoryResponse {
  date: string;
  visits: BrowserVisit[];
  warnings: string[];
}

export interface BrowserInsertOptions {
  includeTime: boolean;
  includeBrowser: boolean;
}

export interface GitPathSuggestion {
  path: string;
  resolvedPath: string;
  name: string;
  isGitRepo: boolean;
}

export interface GitCommitItem {
  hash: string;
  shortHash: string;
  dateIso: string;
  timeHm: string;
  timestamp: string;
  authorName: string;
  authorEmail: string;
  subject: string;
  isMerge: boolean;
}

export interface GitCommitsResult {
  repoRoot: string;
  projectName: string;
  currentUserEmail: string | null;
  date: string;
  commits: GitCommitItem[];
}

export interface RecentGitRepo {
  repoRoot: string;
  projectName: string;
  lastUsedAt: string;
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

export type PermissionId =
  | "storage"
  | "shortcuts"
  | "screen_recording"
  | "full_disk_access"
  | "apps_discovery";

export type PermissionState =
  | "granted"
  | "denied"
  | "not_determined"
  | "not_required"
  | "unavailable";

export interface PermissionInfo {
  id: PermissionId;
  state: PermissionState;
  detail: string;
  canRequest: boolean;
  canOpenSettings: boolean;
  requiresRestart: boolean;
}

export interface SystemPermissionsSnapshot {
  os: string;
  vaultPath: string;
  storage: PermissionInfo;
  shortcuts: PermissionInfo;
  screenRecording: PermissionInfo;
  fullDiskAccess: PermissionInfo;
  appsDiscovery: PermissionInfo;
  browsersTotal: number;
  browsersAccessible: number;
  safariBlocked: boolean;
  detectedAppsCount: number;
  shortcutsRegistered: string[];
}
