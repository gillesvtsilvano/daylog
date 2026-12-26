import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import type {
  AppCount,
  AttachmentResult,
  NoteExportResult,
  NoteFilter,
  NoteSummary,
  ReportRequest,
  ReportResult,
  SystemApp,
  TagCount,
  VaultConfig,
} from "../types";

export const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function hideOverlay(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("hide_overlay");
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

export async function getNote(date: string): Promise<string> {
  return invoke<string>("get_note", { date });
}

export async function saveNote(date: string, content: string): Promise<void> {
  return invoke<void>("save_note", { date, content });
}

export async function deleteNote(date: string): Promise<void> {
  return invoke<void>("delete_note", { date });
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
