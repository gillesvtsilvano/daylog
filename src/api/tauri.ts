import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { printHtmlAsPdf } from "../utils/markdown";
import type {
  AppCount,
  AttachmentResult,
  BrowserHistoryResponse,
  BrowserProfile,
  GitCommitsResult,
  GitPathSuggestion,
  NoteExportResult,
  NoteFilter,
  NoteStyleMap,
  NoteStyleSnapshot,
  NoteStylesState,
  NoteSummary,
  PermissionId,
  ReportRequest,
  ReportResult,
  ShellHistoryResponse,
  ShellOption,
  SystemApp,
  SystemPermissionsSnapshot,
  TagCount,
  VaultConfig,
} from "../types";

export const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface OverlayStatePayload {
  open: boolean;
  seq: number;
}

export async function getOverlayState(): Promise<OverlayStatePayload> {
  if (!isTauriRuntime()) return { open: true, seq: 0 };
  return invoke<OverlayStatePayload>("get_overlay_state");
}

export async function beginHideOverlay(): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("begin_hide_overlay");
}

export async function hideOverlay(seq?: number): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("hide_overlay", { seq: seq ?? null });
}

export async function hidePaperNote(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("hide_paper_note");
}

export async function openPaperNote(date?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("open_paper_note", { date: date ?? null });
}

export async function setPaperWindowDate(date: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("set_paper_window_date", { date });
}

export async function getVaultConfig(): Promise<VaultConfig> {
  return invoke<VaultConfig>("get_vault_config");
}

export async function getOnboardingStatus(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("get_onboarding_status");
}

export async function setOnboardingCompleted(completed: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("set_onboarding_completed", { completed });
}

export async function getSystemPermissions(): Promise<SystemPermissionsSnapshot> {
  return invoke<SystemPermissionsSnapshot>("get_system_permissions");
}

export async function requestSystemPermission(
  permissionId: PermissionId
): Promise<SystemPermissionsSnapshot> {
  return invoke<SystemPermissionsSnapshot>("request_system_permission", { permissionId });
}

export async function openSystemPermissionSettings(permissionId: PermissionId): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("open_system_permission_settings", { permissionId });
}

export async function setVaultPath(newPath: string): Promise<VaultConfig> {
  return invoke<VaultConfig>("set_vault_path", { newPath });
}

export async function pickVaultFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Escolher pasta de notas do Daylog",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickFileToAttach(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: "Selecionar arquivo para copiar e anexar à nota",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickGitRepoFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Selecionar repositório Git",
  });
  return typeof selected === "string" ? selected : null;
}

export async function getNote(date: string): Promise<string> {
  return invoke<string>("get_note", { date });
}

export async function saveNote(date: string, content: string): Promise<void> {
  return invoke<void>("save_note", { date, content });
}

export async function deleteNote(date: string): Promise<void> {
  return invoke<void>("delete_note", { date });
}

export async function getNoteStyles(): Promise<NoteStylesState> {
  return invoke<NoteStylesState>("get_note_styles");
}

export async function saveNoteStyle(
  date: string,
  style: NoteStyleSnapshot,
  onlyIfMissing = false
): Promise<NoteStyleMap> {
  return invoke<NoteStyleMap>("save_note_style", {
    date,
    style,
    onlyIfMissing,
  });
}

export async function deleteNoteStyle(date: string): Promise<NoteStyleMap> {
  return invoke<NoteStyleMap>("delete_note_style", { date });
}

export async function replaceNoteStyles(
  styles: NoteStyleMap
): Promise<NoteStyleMap> {
  return invoke<NoteStyleMap>("replace_note_styles", { styles });
}

export async function ensureNoteStyles(
  styles: NoteStyleMap
): Promise<NoteStyleMap> {
  return invoke<NoteStyleMap>("ensure_note_styles", { styles });
}

export async function saveNoteStyles(
  styles: NoteStyleMap
): Promise<NoteStyleMap> {
  return invoke<NoteStyleMap>("save_note_styles", { styles });
}

export async function getNoteExport(date: string): Promise<NoteExportResult> {
  return invoke<NoteExportResult>("get_note_export", { date });
}

export async function appendQuickNote(
  date: string,
  text: string,
  includeTimestamp: boolean
): Promise<string> {
  return invoke<string>("append_quick_note", { date, text, includeTimestamp });
}

export async function listNotes(filter: NoteFilter = {}): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("list_notes", { filter });
}

export async function listNoteYears(): Promise<number[]> {
  return invoke<number[]>("list_note_years");
}

export async function listTags(): Promise<TagCount[]> {
  return invoke<TagCount[]>("list_tags");
}

export async function listReferencedApps(): Promise<AppCount[]> {
  return invoke<AppCount[]>("list_referenced_apps");
}

export async function listSystemApps(refresh = false): Promise<SystemApp[]> {
  return invoke<SystemApp[]>("list_system_apps", { refresh });
}

export async function listShellOptions(): Promise<ShellOption[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ShellOption[]>("list_shell_options");
}

export async function getShellHistoryForDate(
  date: string,
  shell?: string | null
): Promise<ShellHistoryResponse> {
  if (!isTauriRuntime()) {
    return {
      date,
      os: "web",
      defaultShell: "zsh",
      requestedShell: (shell as ShellHistoryResponse["requestedShell"]) || "zsh",
      entries: [],
      untimestampedEntries: [],
      sources: [],
    };
  }
  return invoke<ShellHistoryResponse>("get_shell_history_for_date", {
    date,
    shell: shell ?? null,
  });
}

export async function listAvailableBrowsers(): Promise<BrowserProfile[]> {
  if (!isTauriRuntime()) return [];
  return invoke<BrowserProfile[]>("list_available_browsers");
}

export async function getBrowserHistory(
  date: string,
  browserIds: string[]
): Promise<BrowserHistoryResponse> {
  if (!isTauriRuntime()) {
    return { date, visits: [], warnings: [] };
  }
  return invoke<BrowserHistoryResponse>("get_browser_history", {
    date,
    browserIds,
  });
}

export async function openFullDiskAccessSettings(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("open_full_disk_access_settings");
}

export async function completeGitPaths(input: string): Promise<GitPathSuggestion[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GitPathSuggestion[]>("complete_git_paths", { input });
}

export async function listGitCommits(
  repoPath: string,
  date: string,
  allBranches = true
): Promise<GitCommitsResult> {
  return invoke<GitCommitsResult>("list_git_commits", {
    repoPath,
    date,
    allBranches,
  });
}

export async function attachFileToNote(
  date: string,
  sourcePath: string
): Promise<AttachmentResult> {
  return invoke<AttachmentResult>("attach_file_to_note", { date, sourcePath });
}

export async function savePastedImage(
  date: string,
  base64Data: string,
  ext: string
): Promise<AttachmentResult> {
  return invoke<AttachmentResult>("save_pasted_image", { date, base64Data, ext });
}

export async function takeScreenshot(
  date: string,
  interactive: boolean
): Promise<AttachmentResult | null> {
  return invoke<AttachmentResult | null>("take_screenshot", { date, interactive });
}

export async function resolveNoteAssetUrl(relativePath: string): Promise<string> {
  const abs = await invoke<string>("resolve_note_asset", { relativePath });
  return convertFileSrc(abs);
}

export async function resolveNoteAssetAbsPath(relativePath: string): Promise<string> {
  return invoke<string>("resolve_note_asset", { relativePath });
}

export async function readNoteAttachmentText(relativePath: string): Promise<string> {
  return invoke<string>("read_note_attachment_text", { relativePath });
}

export async function openAttachmentExternally(relativePath: string): Promise<void> {
  const abs = await resolveNoteAssetAbsPath(relativePath);
  await openPath(abs);
}

export async function openExternalUrl(url: string): Promise<void> {
  const trimmed = url.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) return;
  if (isTauriRuntime()) {
    await openUrl(trimmed);
  } else {
    window.open(trimmed, "_blank", "noopener,noreferrer");
  }
}

export async function reindexVault(): Promise<number> {
  return invoke<number>("reindex_vault");
}

export async function buildReport(request: ReportRequest): Promise<ReportResult> {
  return invoke<ReportResult>("build_report", { request });
}

export async function exportMarkdownReportDialog(
  defaultFileName: string,
  markdown: string
): Promise<string | null> {
  if (!isTauriRuntime()) {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultFileName;
    a.click();
    URL.revokeObjectURL(url);
    return defaultFileName;
  }
  const destPath = await save({
    defaultPath: defaultFileName,
    filters: [{ name: "Markdown", extensions: ["md"] }],
    title: "Salvar nota em Markdown",
  });
  if (!destPath) return null;
  await invoke<void>("save_markdown_report", { markdown, destPath });
  return destPath;
}

export async function exportHtmlReportDialog(
  defaultFileName: string,
  html: string
): Promise<string | null> {
  if (!isTauriRuntime()) {
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultFileName;
    a.click();
    URL.revokeObjectURL(url);
    return defaultFileName;
  }
  const destPath = await save({
    defaultPath: defaultFileName,
    filters: [{ name: "HTML", extensions: ["html"] }],
    title: "Salvar HTML (pronto para PDF)",
  });
  if (!destPath) return null;
  await invoke<void>("save_html_report", { html, destPath });
  return destPath;
}

export interface PdfExportResult {
  path: string;
  mode: "saved" | "print_dialog";
}

export async function exportPdfReportDialog(
  defaultFileName: string,
  html: string,
  dialogTitle = "Salvar relatório em PDF"
): Promise<PdfExportResult | null> {
  if (!isTauriRuntime()) {
    printHtmlAsPdf(html);
    return { path: defaultFileName, mode: "print_dialog" };
  }
  const selected = await save({
    defaultPath: defaultFileName,
    filters: [{ name: "PDF", extensions: ["pdf"] }],
    title: dialogTitle,
  });
  if (!selected) return null;
  const destPath = selected.toLowerCase().endsWith(".pdf") ? selected : `${selected}.pdf`;
  const mode = await invoke<string>("save_pdf_report", { html, destPath });
  return {
    path: destPath,
    mode: mode === "print_dialog" ? "print_dialog" : "saved",
  };
}
