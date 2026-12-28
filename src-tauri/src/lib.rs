mod apps;
mod browser;
mod capture;
mod db;
mod git;
mod pdf;
mod permissions;
mod reports;
mod shell_history;
mod vault;

use apps::{list_installed_apps, SystemApp};
use browser::{
    get_browser_history_for_date, list_available_browsers as discover_available_browsers,
    open_full_disk_access_settings as open_macos_fda_settings, BrowserHistoryResponse,
    BrowserProfile,
};
use capture::capture_screenshot;
use chrono::{Datelike, Local};
use db::{extract_title_and_preview, AppCount, IndexDb, NoteFilter, NoteSummary, TagCount};
use git::{complete_git_path, list_git_commits_for_date, GitCommitsResult, GitPathSuggestion};
use pdf::{export_html_to_pdf, PrintJobStore};
use permissions::{
    collect_permissions_snapshot, open_os_permission_settings,
    request_screen_recording_permission, SystemPermissionsSnapshot, ALL_GLOBAL_SHORTCUTS,
    GLOBAL_SHORTCUT_MURAL, GLOBAL_SHORTCUT_PAPER, GLOBAL_SHORTCUT_SCREENSHOT,
};
use reports::{
    expand_embeds_for_export, export_markdown_report, generate_report, ReportRequest, ReportResult,
};
use shell_history::{
    list_available_shells, read_shell_history_for_date, ShellHistoryResponse, ShellOption,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use vault::{
    copy_file_to_note_assets, default_vault_path, delete_note_file, ensure_note_styles_map,
    ensure_vault_dirs, list_disk_note_dates, read_attachment_text, read_note_file,
    read_note_styles, remove_note_style, replace_note_styles_map, resolve_asset_path,
    save_base64_image, upsert_note_style,
    upsert_note_styles_map, write_note_file, AttachmentResult, NoteStyleSnapshot, VaultConfig,
};

const PAPER_LOGICAL_WIDTH: f64 = 720.0;
const PAPER_LOGICAL_HEIGHT: f64 = 640.0;
const PAPER_CASCADE_LOGICAL_STEP: f64 = 32.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedConfig {
    vault_path: String,
    #[serde(default)]
    last_paper_pos: Option<(i32, i32)>,
    #[serde(default)]
    onboarding_completed: bool,
}

struct AppState {
    config_path: PathBuf,
    vault_root: Mutex<PathBuf>,
    db: Mutex<IndexDb>,
    cached_apps: Mutex<Option<Vec<SystemApp>>>,
    last_paper_pos: Mutex<Option<(i32, i32)>>,
    onboarding_completed: AtomicBool,
    open_paper_labels: Mutex<Vec<String>>,
    paper_window_dates: Mutex<HashMap<String, String>>,
    programmatic_moves: Mutex<HashMap<String, (i32, i32)>>,
    paper_seq: AtomicU64,
    overlay_open: AtomicBool,
    overlay_seq: AtomicU64,
    print_jobs: PrintJobStore,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OverlayStatePayload {
    open: bool,
    seq: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoteStylesState {
    styles: HashMap<String, NoteStyleSnapshot>,
    existing_dates: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoteExportResult {
    date: String,
    title: String,
    markdown: String,
    self_contained_markdown: String,
    tags: Vec<String>,
    apps: Vec<String>,
}

fn is_paper_window_label(label: &str) -> bool {
    label == "paper-note" || label.starts_with("paper-note-")
}

fn load_or_init_config(config_path: &Path) -> (PathBuf, Option<(i32, i32)>, bool) {
    if let Ok(raw) = fs::read_to_string(config_path) {
        if let Ok(cfg) = serde_json::from_str::<PersistedConfig>(&raw) {
            let p = PathBuf::from(&cfg.vault_path);
            let vault_root = if !p.as_os_str().is_empty() {
                p
            } else {
                default_vault_path()
            };
            return (vault_root, cfg.last_paper_pos, cfg.onboarding_completed);
        }
    }
    (default_vault_path(), None, false)
}

fn persist_config(
    config_path: &Path,
    vault_root: &Path,
    last_paper_pos: Option<(i32, i32)>,
    onboarding_completed: bool,
) -> Result<(), String> {
    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let cfg = PersistedConfig {
        vault_path: vault_root.to_string_lossy().to_string(),
        last_paper_pos,
        onboarding_completed,
    };
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(config_path, json).map_err(|e| e.to_string())
}

/// Calcula a próxima posição física (x, y) de uma folha de papel flutuante:
/// - Se nenhuma folha estiver aberta: reabre exatamente na última posição movida pelo usuário (ou centralizada).
/// - Se já houver uma ou mais folhas abertas: posiciona um pouco mais abaixo e à direita da última folha aberta,
///   em efeito empilhado, garantindo que permaneça visível dentro da área útil do monitor.
fn compute_next_paper_position(
    open_positions: &[(i32, i32)],
    last_saved_pos: Option<(i32, i32)>,
    work_area: (i32, i32, u32, u32),
    win_size: (u32, u32),
    step_px: i32,
) -> (i32, i32) {
    let (area_x, area_y, area_w, area_h) = work_area;
    let (win_w, win_h) = win_size;
    let max_x = area_x + (area_w as i32 - win_w as i32).max(0);
    let max_y = area_y + (area_h as i32 - win_h as i32).max(0);
    let center_x = area_x + ((area_w as i32 - win_w as i32) / 2).max(0);
    let center_y = area_y + ((area_h as i32 - win_h as i32) / 2).max(0);

    let clamp = |x: i32, y: i32| (x.clamp(area_x, max_x), y.clamp(area_y, max_y));

    if open_positions.is_empty() {
        let base = last_saved_pos.unwrap_or((center_x, center_y));
        return clamp(base.0, base.1);
    }

    let (top_x, top_y) = *open_positions.last().unwrap();
    let mut cand_x = top_x + step_px;
    let mut cand_y = top_y + step_px;

    // Se o empilhamento atingir a borda inferior ou direita, reinicia suavemente dentro da área útil
    if cand_x > max_x || cand_y > max_y {
        let anchor = last_saved_pos.unwrap_or((area_x + step_px, area_y + step_px));
        let (ax, ay) = clamp(anchor.0, anchor.1);
        cand_x = if ax + step_px <= max_x {
            ax + step_px
        } else {
            area_x + step_px.min((max_x - area_x).max(0))
        };
        cand_y = if ay + step_px <= max_y {
            ay + step_px
        } else {
            area_y + step_px.min((max_y - area_y).max(0))
        };
    }

    // Evita sobrepor exatamente outra folha já aberta
    for _ in 0..8 {
        let collides = open_positions
            .iter()
            .any(|(ox, oy)| (ox - cand_x).abs() <= 4 && (oy - cand_y).abs() <= 4);
        if !collides {
            break;
        }
        cand_x = if cand_x + step_px <= max_x {
            cand_x + step_px
        } else {
            area_x
        };
        cand_y = if cand_y + step_px <= max_y {
            cand_y + step_px
        } else {
            area_y
        };
    }

    clamp(cand_x, cand_y)
}

#[tauri::command]
fn get_vault_config(state: State<AppState>) -> Result<VaultConfig, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    Ok(VaultConfig {
        vault_path: root.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn set_vault_path(state: State<AppState>, new_path: String) -> Result<VaultConfig, String> {
    let pb = PathBuf::from(new_path.trim());
    ensure_vault_dirs(&pb)?;
    let last_pos = *state.last_paper_pos.lock().map_err(|e| e.to_string())?;
    let onboarding_done = state.onboarding_completed.load(Ordering::SeqCst);
    persist_config(&state.config_path, &pb, last_pos, onboarding_done)?;

    let mut new_db = IndexDb::open(&pb.join(".daylog").join("index.sqlite"))?;
    new_db.reindex_vault(&pb)?;

    *state.vault_root.lock().map_err(|e| e.to_string())? = pb.clone();
    *state.db.lock().map_err(|e| e.to_string())? = new_db;

    Ok(VaultConfig {
        vault_path: pb.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn get_onboarding_status(state: State<AppState>) -> bool {
    state.onboarding_completed.load(Ordering::SeqCst)
}

#[tauri::command]
fn set_onboarding_completed(state: State<AppState>, completed: bool) -> Result<(), String> {
    state.onboarding_completed.store(completed, Ordering::SeqCst);
    let vault_root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let last_pos = *state.last_paper_pos.lock().map_err(|e| e.to_string())?;
    persist_config(&state.config_path, &vault_root, last_pos, completed)
}

fn list_registered_global_shortcuts(app: &tauri::AppHandle) -> Vec<String> {
    let gs = app.global_shortcut();
    ALL_GLOBAL_SHORTCUTS
        .iter()
        .filter(|&&shortcut| gs.is_registered(shortcut))
        .map(|s| s.to_string())
        .collect()
}

fn register_global_shortcuts(app: &tauri::AppHandle) {
    let gs = app.global_shortcut();

    if !gs.is_registered(GLOBAL_SHORTCUT_MURAL) {
        let app_handle_toggle = app.clone();
        let _ = gs.on_shortcut(GLOBAL_SHORTCUT_MURAL, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                toggle_overlay_window(&app_handle_toggle);
            }
        });
    }

    // Atalho para nova nota: abre a folha do dia (alterna se já estiver focada; empilha só se outra data antiga estiver aberta)
    if !gs.is_registered(GLOBAL_SHORTCUT_PAPER) {
        let app_handle_note = app.clone();
        let _ = gs.on_shortcut(GLOBAL_SHORTCUT_PAPER, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let today = Local::now().format("%Y-%m-%d").to_string();
                open_paper_note_window(&app_handle_note, &today, true);
            }
        });
    }

    if !gs.is_registered(GLOBAL_SHORTCUT_SCREENSHOT) {
        let app_handle_shot = app.clone();
        let _ = gs.on_shortcut(GLOBAL_SHORTCUT_SCREENSHOT, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let _ = app_handle_shot.emit("daylog:capture-screenshot", true);
            }
        });
    }
}

fn get_or_scan_installed_apps(state: &AppState, refresh: bool) -> Result<Vec<SystemApp>, String> {
    let mut cache = state.cached_apps.lock().map_err(|e| e.to_string())?;
    if refresh || cache.is_none() {
        *cache = Some(list_installed_apps());
    }
    Ok(cache.clone().unwrap_or_default())
}

#[tauri::command]
async fn get_system_permissions(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SystemPermissionsSnapshot, String> {
    let vault_root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let installed_apps = get_or_scan_installed_apps(&state, false)?;
    let shortcuts_registered = list_registered_global_shortcuts(&app);

    tauri::async_runtime::spawn_blocking(move || {
        collect_permissions_snapshot(&vault_root, shortcuts_registered, &installed_apps)
    })
    .await
    .map_err(|e| format!("Falha ao verificar permissões do sistema: {e}"))
}

#[tauri::command]
async fn request_system_permission(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    permission_id: String,
) -> Result<SystemPermissionsSnapshot, String> {
    let vault_root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let refresh_apps = permission_id == "apps_discovery";

    match permission_id.as_str() {
        "storage" => {
            let _ = ensure_vault_dirs(&vault_root);
        }
        "shortcuts" => {
            register_global_shortcuts(&app);
        }
        "screen_recording" => {
            let _ = request_screen_recording_permission();
        }
        "full_disk_access" => {
            open_os_permission_settings("full_disk_access")?;
        }
        "apps_discovery" => {}
        _ => {}
    }

    let installed_apps = get_or_scan_installed_apps(&state, refresh_apps)?;
    let shortcuts_registered = list_registered_global_shortcuts(&app);

    tauri::async_runtime::spawn_blocking(move || {
        collect_permissions_snapshot(&vault_root, shortcuts_registered, &installed_apps)
    })
    .await
    .map_err(|e| format!("Falha ao atualizar permissões do sistema: {e}"))
}

#[tauri::command]
fn open_system_permission_settings(permission_id: String) -> Result<(), String> {
    open_os_permission_settings(&permission_id)
}

#[tauri::command]
fn get_note(state: State<AppState>, date: String) -> Result<String, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    read_note_file(&root, &date)
}

#[tauri::command]
fn save_note(state: State<AppState>, date: String, content: String) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    write_note_file(&root, &date, &content)?;
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.upsert_note(&date, &content)?;
    Ok(())
}

#[tauri::command]
fn delete_note(app: tauri::AppHandle, state: State<AppState>, date: String) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    delete_note_file(&root, &date)?;
    let (styles, changed) = remove_note_style(&root, &date)?;
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_note(&date)?;
    if changed {
        let _ = app.emit("daylog:note-styles-updated", &styles);
    }
    Ok(())
}

#[tauri::command]
fn get_note_styles(state: State<AppState>) -> Result<NoteStylesState, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let styles = read_note_styles(&root)?;
    let existing_dates = list_disk_note_dates(&root)?;
    Ok(NoteStylesState {
        styles,
        existing_dates,
    })
}

#[tauri::command]
fn save_note_style(
    app: tauri::AppHandle,
    state: State<AppState>,
    date: String,
    style: NoteStyleSnapshot,
    only_if_missing: Option<bool>,
) -> Result<HashMap<String, NoteStyleSnapshot>, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let (styles, changed) =
        upsert_note_style(&root, &date, style, only_if_missing.unwrap_or(false))?;
    if changed {
        let _ = app.emit("daylog:note-styles-updated", &styles);
    }
    Ok(styles)
}

#[tauri::command]
fn ensure_note_styles(
    app: tauri::AppHandle,
    state: State<AppState>,
    styles: HashMap<String, NoteStyleSnapshot>,
) -> Result<HashMap<String, NoteStyleSnapshot>, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let (merged, changed) = ensure_note_styles_map(&root, styles)?;
    if changed {
        let _ = app.emit("daylog:note-styles-updated", &merged);
    }
    Ok(merged)
}

#[tauri::command]
fn delete_note_style(
    app: tauri::AppHandle,
    state: State<AppState>,
    date: String,
) -> Result<HashMap<String, NoteStyleSnapshot>, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let (styles, changed) = remove_note_style(&root, &date)?;
    if changed {
        let _ = app.emit("daylog:note-styles-updated", &styles);
    }
    Ok(styles)
}

#[tauri::command]
fn replace_note_styles(
    app: tauri::AppHandle,
    state: State<AppState>,
    styles: HashMap<String, NoteStyleSnapshot>,
) -> Result<HashMap<String, NoteStyleSnapshot>, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let (merged, changed) = replace_note_styles_map(&root, styles)?;
    if changed {
        let _ = app.emit("daylog:note-styles-updated", &merged);
    }
    Ok(merged)
}

#[tauri::command]
fn save_note_styles(
    app: tauri::AppHandle,
    state: State<AppState>,
    styles: HashMap<String, NoteStyleSnapshot>,
) -> Result<HashMap<String, NoteStyleSnapshot>, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let (merged, changed) = upsert_note_styles_map(&root, styles)?;
    if changed {
        let _ = app.emit("daylog:note-styles-updated", &merged);
    }
    Ok(merged)
}

#[tauri::command]
fn append_quick_note(
    state: State<AppState>,
    date: String,
    text: String,
    include_timestamp: bool,
) -> Result<String, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let mut existing = read_note_file(&root, &date)?;
    let entry = if include_timestamp {
        let now = Local::now().format("%H:%M");
        format!("- **{now}** — {}", text.trim())
    } else {
        text.trim().to_string()
    };
    if !existing.is_empty() && !existing.ends_with('\n') {
        existing.push('\n');
    }
    if !existing.is_empty() {
        existing.push('\n');
    }
    existing.push_str(&entry);
    existing.push('\n');

    write_note_file(&root, &date, &existing)?;
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.upsert_note(&date, &existing)?;
    Ok(existing)
}

#[tauri::command]
fn list_notes(state: State<AppState>, filter: NoteFilter) -> Result<Vec<NoteSummary>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.list_notes(&filter)
}

#[tauri::command]
fn list_note_years(state: State<AppState>) -> Result<Vec<i32>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let mut years = db.list_years()?;
    let current_year = Local::now().year();
    if !years.contains(&current_year) {
        years.push(current_year);
    }
    years.sort_by(|a, b| b.cmp(a));
    years.dedup();
    Ok(years)
}

#[tauri::command]
fn get_note_export(state: State<AppState>, date: String) -> Result<NoteExportResult, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let markdown = read_note_file(&root, &date)?;
    let (title, _) = extract_title_and_preview(&markdown);
    let self_contained_markdown = expand_embeds_for_export(&markdown, &root);
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let tags = db.tags_for_date(&date)?;
    let apps = db.apps_for_date(&date)?;
    Ok(NoteExportResult {
        date,
        title,
        markdown,
        self_contained_markdown,
        tags,
        apps,
    })
}

#[tauri::command]
fn list_tags(state: State<AppState>) -> Result<Vec<TagCount>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.list_all_tags()
}

#[tauri::command]
fn list_referenced_apps(state: State<AppState>) -> Result<Vec<AppCount>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.list_all_apps()
}

#[tauri::command]
fn list_system_apps(state: State<AppState>, refresh: Option<bool>) -> Result<Vec<SystemApp>, String> {
    let mut cache = state.cached_apps.lock().map_err(|e| e.to_string())?;
    if refresh.unwrap_or(false) || cache.is_none() {
        *cache = Some(list_installed_apps());
    }
    Ok(cache.clone().unwrap_or_default())
}

#[tauri::command]
fn list_shell_options() -> Vec<ShellOption> {
    list_available_shells()
}

#[tauri::command]
fn get_shell_history_for_date(
    date: String,
    shell: Option<String>,
) -> Result<ShellHistoryResponse, String> {
    read_shell_history_for_date(&date, shell.as_deref())
}

#[tauri::command]
async fn list_available_browsers() -> Result<Vec<BrowserProfile>, String> {
    tauri::async_runtime::spawn_blocking(discover_available_browsers)
        .await
        .map_err(|e| format!("Falha ao detectar navegadores disponíveis: {e}"))
}

#[tauri::command]
async fn get_browser_history(
    date: String,
    browser_ids: Vec<String>,
) -> Result<BrowserHistoryResponse, String> {
    tauri::async_runtime::spawn_blocking(move || get_browser_history_for_date(&date, &browser_ids))
        .await
        .map_err(|e| format!("Falha ao consultar histórico dos navegadores: {e}"))?
}

#[tauri::command]
fn open_full_disk_access_settings() -> Result<(), String> {
    open_macos_fda_settings()
}

#[tauri::command]
async fn complete_git_paths(input: String) -> Result<Vec<GitPathSuggestion>, String> {
    tauri::async_runtime::spawn_blocking(move || complete_git_path(&input))
        .await
        .map_err(|e| format!("Falha interna ao listar diretórios: {e}"))
}

#[tauri::command]
async fn list_git_commits(
    repo_path: String,
    date: String,
    all_branches: Option<bool>,
) -> Result<GitCommitsResult, String> {
    let include_all = all_branches.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        list_git_commits_for_date(&repo_path, &date, include_all)
    })
    .await
    .map_err(|e| format!("Falha interna ao consultar Git: {e}"))?
}

#[tauri::command]
fn attach_file_to_note(
    state: State<AppState>,
    date: String,
    source_path: String,
) -> Result<AttachmentResult, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    copy_file_to_note_assets(&root, &date, Path::new(&source_path))
}

#[tauri::command]
fn save_pasted_image(
    state: State<AppState>,
    date: String,
    base64_data: String,
    ext: String,
) -> Result<AttachmentResult, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    save_base64_image(&root, &date, &base64_data, &ext, "colado")
}

#[tauri::command]
async fn take_screenshot(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    date: String,
    interactive: bool,
) -> Result<Option<AttachmentResult>, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let caller_label = window.label().to_string();

    // Oculta temporariamente as janelas visíveis do Daylog para não saírem no print
    let mut previously_visible: Vec<String> = Vec::new();
    for (label, win) in app.webview_windows() {
        if win.is_visible().unwrap_or(false) {
            previously_visible.push(label);
            let _ = win.hide();
        }
    }

    // Aguarda um instante para o compositor do SO remover as janelas da tela antes do screencapture
    if !previously_visible.is_empty() {
        std::thread::sleep(std::time::Duration::from_millis(120));
    }

    let result = tauri::async_runtime::spawn_blocking(move || {
        capture_screenshot(&root, &date, interactive)
    })
    .await
    .map_err(|e| format!("Falha interna na captura: {e}"))?;

    // Restaura automaticamente todas as janelas que estavam abertas, trazendo a janela chamadora para frente
    for label in &previously_visible {
        if label != &caller_label {
            if let Some(win) = app.get_webview_window(label) {
                if label == "main" {
                    fit_overlay_to_monitor(&win);
                }
                let _ = win.show();
            }
        }
    }
    if previously_visible.contains(&caller_label) {
        if let Some(win) = app.get_webview_window(&caller_label) {
            if caller_label == "main" {
                fit_overlay_to_monitor(&win);
            }
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
    }

    result
}

#[tauri::command]
fn resolve_note_asset(state: State<AppState>, relative_path: String) -> Result<String, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let full = resolve_asset_path(&root, &relative_path)?;
    Ok(full.to_string_lossy().to_string())
}

#[tauri::command]
fn read_note_attachment_text(
    state: State<AppState>,
    relative_path: String,
) -> Result<String, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    read_attachment_text(&root, &relative_path)
}

#[tauri::command]
fn reindex_vault(state: State<AppState>) -> Result<usize, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.reindex_vault(&root)
}

#[tauri::command]
fn build_report(state: State<AppState>, request: ReportRequest) -> Result<ReportResult, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    let db = state.db.lock().map_err(|e| e.to_string())?;
    generate_report(&db, &root, &request)
}

#[tauri::command]
fn save_markdown_report(
    state: State<AppState>,
    markdown: String,
    dest_path: String,
) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    export_markdown_report(&root, &markdown, Path::new(&dest_path))
}

#[tauri::command]
fn save_html_report(html: String, dest_path: String) -> Result<(), String> {
    fs::write(&dest_path, html).map_err(|e| format!("Falha ao salvar HTML: {e}"))
}

#[tauri::command]
async fn save_pdf_report(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    html: String,
    dest_path: String,
) -> Result<String, String> {
    export_html_to_pdf(&app, &state.print_jobs, html, PathBuf::from(dest_path)).await
}

#[tauri::command]
fn get_overlay_state(state: State<AppState>) -> OverlayStatePayload {
    OverlayStatePayload {
        open: state.overlay_open.load(Ordering::SeqCst),
        seq: state.overlay_seq.load(Ordering::SeqCst),
    }
}

fn schedule_overlay_hide_failsafe(app: &tauri::AppHandle, seq: u64) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(320));
        let state = app_handle.state::<AppState>();
        if !state.overlay_open.load(Ordering::SeqCst)
            && state.overlay_seq.load(Ordering::SeqCst) == seq
        {
            if let Some(win) = app_handle.get_webview_window("main") {
                let _ = win.hide();
            }
        }
    });
}

#[tauri::command]
fn begin_hide_overlay(app: tauri::AppHandle, state: State<AppState>) -> u64 {
    let seq = state.overlay_seq.fetch_add(1, Ordering::SeqCst) + 1;
    state.overlay_open.store(false, Ordering::SeqCst);
    schedule_overlay_hide_failsafe(&app, seq);
    seq
}

#[tauri::command]
fn hide_overlay(app: tauri::AppHandle, state: State<AppState>, seq: Option<u64>) {
    match seq {
        Some(expected_seq) => {
            if state.overlay_open.load(Ordering::SeqCst)
                || state.overlay_seq.load(Ordering::SeqCst) != expected_seq
            {
                return;
            }
        }
        None => {
            state.overlay_seq.fetch_add(1, Ordering::SeqCst);
            state.overlay_open.store(false, Ordering::SeqCst);
        }
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
}

#[tauri::command]
fn hide_paper_note(app: tauri::AppHandle, window: tauri::WebviewWindow) {
    let label = window.label().to_string();
    let state = app.state::<AppState>();
    if let Ok(mut stack) = state.open_paper_labels.lock() {
        stack.retain(|l| l != &label);
    }
    if let Ok(mut dates) = state.paper_window_dates.lock() {
        dates.remove(&label);
    }
    if let Ok(mut moves) = state.programmatic_moves.lock() {
        moves.remove(&label);
    }
    if label == "paper-note" {
        let _ = window.hide();
    } else if is_paper_window_label(&label) {
        let _ = window.destroy();
    }
}

#[tauri::command]
fn set_paper_window_date(app: tauri::AppHandle, window: tauri::WebviewWindow, date: String) {
    let label = window.label().to_string();
    if !is_paper_window_label(&label) {
        return;
    }
    let state = app.state::<AppState>();
    if let Ok(mut dates) = state.paper_window_dates.lock() {
        dates.insert(label, date);
    };
}

#[tauri::command]
fn open_paper_note(app: tauri::AppHandle, date: Option<String>) {
    let target_date = date.unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());
    open_paper_note_window(&app, &target_date, false);
}

#[cfg(target_os = "macos")]
fn apply_macos_fullscreen_overlay_on_main(win: &tauri::WebviewWindow) {
    use objc2_app_kit::{
        NSEvent, NSScreen, NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior,
    };
    use objc2_foundation::MainThreadMarker;

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let Ok(ptr) = win.ns_window() else {
        return;
    };
    unsafe {
        let ns_win = &*(ptr as *const NSWindow);
        // Fica acima da barra de menus (NSMainMenuWindowLevel=24 / NSStatusWindowLevel=25)
        // e do Dock (NSDockWindowLevel=20), mantendo popups nativos (<select>, level 101) visíveis.
        ns_win.setLevel(NSStatusWindowLevel + 1);
        ns_win.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );

        let mouse = NSEvent::mouseLocation();
        let screens = NSScreen::screens(mtm);
        let target_screen = screens
            .iter()
            .find(|s| {
                let f = s.frame();
                mouse.x >= f.origin.x
                    && mouse.x < f.origin.x + f.size.width
                    && mouse.y >= f.origin.y
                    && mouse.y < f.origin.y + f.size.height
            })
            .or_else(|| {
                screens.iter().find(|s| {
                    let f = s.frame();
                    mouse.x >= f.origin.x
                        && mouse.x <= f.origin.x + f.size.width
                        && mouse.y >= f.origin.y
                        && mouse.y <= f.origin.y + f.size.height
                })
            })
            .or_else(|| ns_win.screen())
            .or_else(|| NSScreen::mainScreen(mtm));

        if let Some(screen) = target_screen {
            let full_frame = screen.frame();
            ns_win.setFrame_display(full_frame, true);
        }
    }
}

fn fit_overlay_to_monitor(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        let win_clone = win.clone();
        let _ = win.run_on_main_thread(move || {
            apply_macos_fullscreen_overlay_on_main(&win_clone);
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let monitor = win
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| win.primary_monitor().ok().flatten());
        if let Some(mon) = monitor {
            let pos = mon.position();
            let size = mon.size();
            let _ = win.set_position(PhysicalPosition::new(pos.x, pos.y));
            let _ = win.set_size(tauri::PhysicalSize::new(size.width, size.height));
        }
    }
}

fn show_overlay_window(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let seq = state.overlay_seq.fetch_add(1, Ordering::SeqCst) + 1;
    state.overlay_open.store(true, Ordering::SeqCst);

    if let Some(win) = app.get_webview_window("main") {
        let payload = OverlayStatePayload { open: true, seq };
        #[cfg(target_os = "macos")]
        {
            let app_handle = app.clone();
            let win_clone = win.clone();
            let _ = win.run_on_main_thread(move || {
                apply_macos_fullscreen_overlay_on_main(&win_clone);
                let _ = win_clone.show();
                let _ = win_clone.unminimize();
                let _ = win_clone.set_focus();
                let _ = app_handle.emit_to("main", "daylog:overlay-show", payload);
                let _ = app_handle.emit("daylog:overlay-opened", ());
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            fit_overlay_to_monitor(&win);
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
            let _ = app.emit_to("main", "daylog:overlay-show", payload);
            let _ = app.emit("daylog:overlay-opened", ());
        }
    }
}

fn request_hide_overlay_window(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let seq = state.overlay_seq.fetch_add(1, Ordering::SeqCst) + 1;
    state.overlay_open.store(false, Ordering::SeqCst);
    let payload = OverlayStatePayload { open: false, seq };
    let _ = app.emit_to("main", "daylog:overlay-hide", payload);
    schedule_overlay_hide_failsafe(app, seq);
}

fn pick_monitor_for_point(
    app: &tauri::AppHandle,
    point: Option<(i32, i32)>,
) -> Option<tauri::Monitor> {
    if let Some((px, py)) = point {
        if let Ok(monitors) = app.available_monitors() {
            for mon in monitors {
                let area = mon.work_area();
                let x0 = area.position.x;
                let y0 = area.position.y;
                let x1 = x0 + area.size.width as i32;
                let y1 = y0 + area.size.height as i32;
                if px >= x0 && px < x1 && py >= y0 && py < y1 {
                    return Some(mon);
                }
            }
        }
    }
    app.primary_monitor().ok().flatten()
}

fn open_paper_note_window(app: &tauri::AppHandle, date: &str, toggle_if_focused: bool) {
    let state = app.state::<AppState>();

    // 1) Prune janelas ocultas/destruídas e verifica se esta mesma data já está aberta
    let mut existing_label_for_date: Option<String> = None;
    let mut open_positions: Vec<(i32, i32)> = Vec::new();
    if let Ok(mut stack) = state.open_paper_labels.lock() {
        stack.retain(|lbl| {
            app.get_webview_window(lbl)
                .and_then(|w| w.is_visible().ok())
                .unwrap_or(false)
        });
        if let Ok(mut dates) = state.paper_window_dates.lock() {
            dates.retain(|lbl, _| stack.contains(lbl));
            for lbl in stack.iter() {
                if dates.get(lbl).map(|d| d.as_str()) == Some(date) {
                    existing_label_for_date = Some(lbl.clone());
                }
            }
        }
        for lbl in stack.iter() {
            if let Some(w) = app.get_webview_window(lbl) {
                if let Ok(pos) = w.outer_position() {
                    open_positions.push((pos.x, pos.y));
                }
            }
        }
    }

    // Se a nota desta data (ex.: hoje) já estiver aberta, não abre duplicata!
    if let Some(existing_label) = existing_label_for_date {
        if let Some(win) = app.get_webview_window(&existing_label) {
            if toggle_if_focused && win.is_focused().unwrap_or(false) {
                if let Ok(mut stack) = state.open_paper_labels.lock() {
                    stack.retain(|l| l != &existing_label);
                }
                if let Ok(mut dates) = state.paper_window_dates.lock() {
                    dates.remove(&existing_label);
                }
                if existing_label == "paper-note" {
                    let _ = win.hide();
                } else {
                    let _ = win.destroy();
                }
            } else {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            return;
        }
    }

    let last_saved_pos = state.last_paper_pos.lock().ok().and_then(|g| *g);

    // 2) Reutiliza a janela principal `paper-note` se estiver oculta; caso contrário cria uma nova empilhada
    let primary_hidden = app
        .get_webview_window("paper-note")
        .map(|w| !w.is_visible().unwrap_or(false))
        .unwrap_or(false);

    let (win, is_reused) = if primary_hidden {
        match app.get_webview_window("paper-note") {
            Some(w) => (w, true),
            None => return,
        }
    } else {
        let seq = state.paper_seq.fetch_add(1, Ordering::Relaxed) + 1;
        let label = format!("paper-note-{seq}");
        let url = format!("index.html?mode=paper&date={date}");
        match WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
            .title("Daylog — Nova Nota")
            .inner_size(PAPER_LOGICAL_WIDTH, PAPER_LOGICAL_HEIGHT)
            .min_inner_size(420.0, 400.0)
            .visible(false)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(false)
            .resizable(true)
            .build()
        {
            Ok(w) => (w, false),
            Err(_) => return,
        }
    };

    // 3) Calcula a posição (reabre na última posição movida ou empilha abaixo e à direita se outra nota estiver aberta)
    let ref_point = open_positions.last().copied().or(last_saved_pos);
    let monitor = pick_monitor_for_point(app, ref_point)
        .or_else(|| win.current_monitor().ok().flatten())
        .or_else(|| win.primary_monitor().ok().flatten());

    let scale = monitor
        .as_ref()
        .map(|m| m.scale_factor())
        .or_else(|| win.scale_factor().ok())
        .unwrap_or(1.0);

    let win_size = win
        .outer_size()
        .ok()
        .filter(|s| s.width > 0 && s.height > 0)
        .map(|s| (s.width, s.height))
        .unwrap_or((
            (PAPER_LOGICAL_WIDTH * scale).round() as u32,
            (PAPER_LOGICAL_HEIGHT * scale).round() as u32,
        ));

    let work_area = monitor
        .as_ref()
        .map(|m| {
            let a = m.work_area();
            (a.position.x, a.position.y, a.size.width, a.size.height)
        })
        .unwrap_or((0, 0, 1440, 900));

    let step_px = (PAPER_CASCADE_LOGICAL_STEP * scale).round() as i32;
    let (target_x, target_y) =
        compute_next_paper_position(&open_positions, last_saved_pos, work_area, win_size, step_px);

    let label = win.label().to_string();
    if let Ok(mut moves) = state.programmatic_moves.lock() {
        moves.insert(label.clone(), (target_x, target_y));
    }

    let _ = win.set_position(PhysicalPosition::new(target_x, target_y));
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();

    if let Ok(mut stack) = state.open_paper_labels.lock() {
        stack.retain(|l| l != &label);
        stack.push(label.clone());
    }
    if let Ok(mut dates) = state.paper_window_dates.lock() {
        dates.insert(label.clone(), date.to_string());
    }

    if is_reused {
        let _ = app.emit_to(&label, "daylog:paper-note-opened", date.to_string());
    }
}

fn toggle_overlay_window(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let is_open = state.overlay_open.load(Ordering::SeqCst);
    let win_visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);

    if is_open && win_visible {
        request_hide_overlay_window(app);
    } else {
        show_overlay_window(app);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_uri_scheme_protocol("daylog-print", |ctx, req| {
            let id = req.uri().path().trim_start_matches('/');
            let html = ctx
                .app_handle()
                .state::<AppState>()
                .print_jobs
                .get(id);
            match html {
                Some(body) => tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", "text/html; charset=utf-8")
                    .body(body.into_bytes())
                    .unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
                None => tauri::http::Response::builder()
                    .status(404)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .body(b"Not found".to_vec())
                    .unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
            }
        })
        .setup(|app| {
            // No macOS, executa exclusivamente na barra de menus (sem ícone no Dock)
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| default_vault_path().join(".daylog"));
            let config_path = config_dir.join("config.json");
            let (vault_root, last_paper_pos, onboarding_completed) =
                load_or_init_config(&config_path);
            ensure_vault_dirs(&vault_root).map_err(std::io::Error::other)?;

            let mut db = IndexDb::open(&vault_root.join(".daylog").join("index.sqlite"))
                .map_err(std::io::Error::other)?;
            let _ = db.reindex_vault(&vault_root);

            app.manage(AppState {
                config_path,
                vault_root: Mutex::new(vault_root),
                db: Mutex::new(db),
                cached_apps: Mutex::new(None),
                last_paper_pos: Mutex::new(last_paper_pos),
                onboarding_completed: AtomicBool::new(onboarding_completed),
                open_paper_labels: Mutex::new(Vec::new()),
                paper_window_dates: Mutex::new(HashMap::new()),
                programmatic_moves: Mutex::new(HashMap::new()),
                paper_seq: AtomicU64::new(0),
                overlay_open: AtomicBool::new(false),
                overlay_seq: AtomicU64::new(0),
                print_jobs: PrintJobStore::new(),
            });

            if let Some(main_win) = app.get_webview_window("main") {
                fit_overlay_to_monitor(&main_win);
            }

            // Ícone na barra de menus (System Tray)
            let toggle_item =
                MenuItem::with_id(app, "toggle", "Abrir / Ocultar Mural", true, None::<&str>)?;
            let quick_note_item = MenuItem::with_id(
                app,
                "quick_note",
                "Nova nota em papel (⌘⇧D)",
                true,
                None::<&str>,
            )?;
            let screenshot_item = MenuItem::with_id(
                app,
                "screenshot",
                "Capturar print da região (⌘⇧S)",
                true,
                None::<&str>,
            )?;
            let report_item =
                MenuItem::with_id(app, "report", "Gerar relatório...", true, None::<&str>)?;
            let welcome_item = MenuItem::with_id(
                app,
                "welcome",
                "Boas-vindas e permissões...",
                true,
                None::<&str>,
            )?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Sair do Daylog", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &quick_note_item,
                    &screenshot_item,
                    &report_item,
                    &welcome_item,
                    &sep,
                    &quit_item,
                ],
            )?;

            let tray_icon = tauri::include_image!("icons/tray-icon.png");
            let tray_builder = TrayIconBuilder::new()
                .icon(tray_icon)
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("Daylog — Clique para abrir o mural de notas")
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_overlay_window(tray.app_handle());
                    }
                })
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle" => toggle_overlay_window(app),
                    "quick_note" => {
                        let today = Local::now().format("%Y-%m-%d").to_string();
                        open_paper_note_window(app, &today, false);
                    }
                    "screenshot" => {
                        let _ = app.emit("daylog:capture-screenshot", true);
                    }
                    "report" => {
                        show_overlay_window(app);
                        let _ = app.emit("daylog:open-report", ());
                    }
                    "welcome" => {
                        show_overlay_window(app);
                        let _ = app.emit("daylog:open-welcome", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });

            let _ = tray_builder.build(app);

            // Atalhos globais (não fatais caso já estejam em uso por outro app)
            register_global_shortcuts(app.handle());

            // Na primeira execução, abre automaticamente o overlay com a tela de boas-vindas
            if !onboarding_completed {
                show_overlay_window(app.handle());
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label().to_string();
            match event {
                WindowEvent::Moved(pos) if is_paper_window_label(&label) => {
                    if !window.is_visible().unwrap_or(false) {
                        return;
                    }
                    let app = window.app_handle();
                    let state = app.state::<AppState>();

                    // Ignora o evento disparado pelo posicionamento programático inicial
                    if let Ok(mut moves) = state.programmatic_moves.lock() {
                        if let Some(&(px, py)) = moves.get(&label) {
                            if (pos.x - px).abs() <= 4 && (pos.y - py).abs() <= 4 {
                                moves.remove(&label);
                                return;
                            }
                            moves.remove(&label);
                        }
                    }

                    // Usuário moveu manualmente a nota: memoriza esta posição como nova âncora para todas as próximas notas
                    if let Ok(mut last) = state.last_paper_pos.lock() {
                        *last = Some((pos.x, pos.y));
                    }
                    if let Ok(mut stack) = state.open_paper_labels.lock() {
                        stack.retain(|l| l != &label);
                        stack.push(label.clone());
                    }
                    if let Ok(vault_root) = state.vault_root.lock() {
                        let onboarding_done = state.onboarding_completed.load(Ordering::SeqCst);
                        let _ = persist_config(
                            &state.config_path,
                            &vault_root,
                            Some((pos.x, pos.y)),
                            onboarding_done,
                        );
                    };
                }
                WindowEvent::Focused(true) if is_paper_window_label(&label) => {
                    let app = window.app_handle();
                    let state = app.state::<AppState>();
                    if let Ok(mut stack) = state.open_paper_labels.lock() {
                        if stack.contains(&label) {
                            stack.retain(|l| l != &label);
                            stack.push(label);
                        }
                    };
                }
                WindowEvent::Destroyed if label.starts_with("pdf-") => {
                    let app = window.app_handle();
                    let state = app.state::<AppState>();
                    state.print_jobs.remove(&label);
                }
                WindowEvent::CloseRequested { api, .. } => {
                    let app = window.app_handle();
                    let state = app.state::<AppState>();
                    if is_paper_window_label(&label) {
                        if let Ok(mut stack) = state.open_paper_labels.lock() {
                            stack.retain(|l| l != &label);
                        }
                        if let Ok(mut dates) = state.paper_window_dates.lock() {
                            dates.remove(&label);
                        }
                        if let Ok(mut moves) = state.programmatic_moves.lock() {
                            moves.remove(&label);
                        }
                    }
                    // Mantém janela principal e papel base sempre vivos na tray
                    if label == "main" {
                        api.prevent_close();
                        request_hide_overlay_window(app);
                    } else if label == "paper-note" {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_vault_config,
            set_vault_path,
            get_onboarding_status,
            set_onboarding_completed,
            get_system_permissions,
            request_system_permission,
            open_system_permission_settings,
            get_note,
            save_note,
            delete_note,
            get_note_styles,
            save_note_style,
            delete_note_style,
            ensure_note_styles,
            save_note_styles,
            replace_note_styles,
            append_quick_note,
            list_notes,
            list_note_years,
            get_note_export,
            list_tags,
            list_referenced_apps,
            list_system_apps,
            list_shell_options,
            get_shell_history_for_date,
            list_available_browsers,
            get_browser_history,
            open_full_disk_access_settings,
            complete_git_paths,
            list_git_commits,
            attach_file_to_note,
            save_pasted_image,
            take_screenshot,
            resolve_note_asset,
            read_note_attachment_text,
            reindex_vault,
            build_report,
            save_markdown_report,
            save_html_report,
            save_pdf_report,
            get_overlay_state,
            begin_hide_overlay,
            hide_overlay,
            hide_paper_note,
            set_paper_window_date,
            open_paper_note,
        ])
        .run(tauri::generate_context!())
        .expect("Erro ao executar Daylog");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reopens_at_repositioned_anchor_when_no_note_is_open() {
        let pos = compute_next_paper_position(&[], Some((620, 180)), (0, 0, 1920, 1080), (480, 540), 32);
        assert_eq!(pos, (620, 180));
    }

    #[test]
    fn cascades_down_and_right_when_notes_are_already_open() {
        let first = (620, 180);
        let second = compute_next_paper_position(&[first], Some(first), (0, 0, 1920, 1080), (480, 540), 32);
        assert_eq!(second, (652, 212));

        let third = compute_next_paper_position(&[first, second], Some(first), (0, 0, 1920, 1080), (480, 540), 32);
        assert_eq!(third, (684, 244));
    }

    #[test]
    fn clamps_and_wraps_cascade_within_work_area() {
        let near_edge = (1430, 530);
        let next = compute_next_paper_position(&[near_edge], Some((200, 100)), (0, 0, 1920, 1080), (480, 540), 32);
        assert!(next.0 <= 1920 - 480);
        assert!(next.1 <= 1080 - 540);
        assert_eq!(next, (232, 132));
    }

    #[test]
    fn persists_and_reloads_onboarding_status_and_vault_config() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let cfg_path = tmp.path().join("config.json");
        let vault_dir = tmp.path().join("Vault");

        let (_, _, initial_done) = load_or_init_config(&cfg_path);
        assert!(!initial_done);

        persist_config(&cfg_path, &vault_dir, Some((100, 200)), true).expect("persist");
        let (loaded_vault, loaded_pos, loaded_done) = load_or_init_config(&cfg_path);
        assert_eq!(loaded_vault, vault_dir);
        assert_eq!(loaded_pos, Some((100, 200)));
        assert!(loaded_done);
    }
}
