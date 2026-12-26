mod apps;
mod capture;
mod db;
mod reports;
mod vault;

use apps::{list_installed_apps, SystemApp};
use capture::capture_screenshot;
use chrono::{Datelike, Local};
use db::{extract_title_and_preview, AppCount, IndexDb, NoteFilter, NoteSummary, TagCount};
use reports::{
    expand_embeds_for_export, export_markdown_report, generate_report, ReportRequest, ReportResult,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use vault::{
    copy_file_to_note_assets, default_vault_path, delete_note_file, ensure_vault_dirs,
    read_attachment_text, read_note_file, resolve_asset_path, save_base64_image, write_note_file,
    AttachmentResult, VaultConfig,
};

const PAPER_LOGICAL_WIDTH: f64 = 480.0;
const PAPER_LOGICAL_HEIGHT: f64 = 540.0;
const PAPER_CASCADE_LOGICAL_STEP: f64 = 32.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedConfig {
    vault_path: String,
    #[serde(default)]
    last_paper_pos: Option<(i32, i32)>,
}

struct AppState {
    config_path: PathBuf,
    vault_root: Mutex<PathBuf>,
    db: Mutex<IndexDb>,
    cached_apps: Mutex<Option<Vec<SystemApp>>>,
    last_paper_pos: Mutex<Option<(i32, i32)>>,
    open_paper_labels: Mutex<Vec<String>>,
    paper_window_dates: Mutex<HashMap<String, String>>,
    programmatic_moves: Mutex<HashMap<String, (i32, i32)>>,
    paper_seq: AtomicU64,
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

fn load_or_init_config(config_path: &Path) -> (PathBuf, Option<(i32, i32)>) {
    if let Ok(raw) = fs::read_to_string(config_path) {
        if let Ok(cfg) = serde_json::from_str::<PersistedConfig>(&raw) {
            let p = PathBuf::from(&cfg.vault_path);
            let vault_root = if !p.as_os_str().is_empty() {
                p
            } else {
                default_vault_path()
            };
            return (vault_root, cfg.last_paper_pos);
        }
    }
    (default_vault_path(), None)
}

fn persist_config(
    config_path: &Path,
    vault_root: &Path,
    last_paper_pos: Option<(i32, i32)>,
) -> Result<(), String> {
    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let cfg = PersistedConfig {
        vault_path: vault_root.to_string_lossy().to_string(),
        last_paper_pos,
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
    persist_config(&state.config_path, &pb, last_pos)?;

    let mut new_db = IndexDb::open(&pb.join(".daylog").join("index.sqlite"))?;
    new_db.reindex_vault(&pb)?;

    *state.vault_root.lock().map_err(|e| e.to_string())? = pb.clone();
    *state.db.lock().map_err(|e| e.to_string())? = new_db;

    Ok(VaultConfig {
        vault_path: pb.to_string_lossy().to_string(),
    })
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
fn delete_note(state: State<AppState>, date: String) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?;
    delete_note_file(&root, &date)?;
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_note(&date)?;
    Ok(())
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
                let _ = win.show();
            }
        }
    }
    if previously_visible.contains(&caller_label) {
        if let Some(win) = app.get_webview_window(&caller_label) {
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
fn hide_overlay(app: tauri::AppHandle) {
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

fn fit_overlay_to_monitor(win: &tauri::WebviewWindow) {
    let monitor = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten());
    if let Some(mon) = monitor {
        let area = mon.work_area();
        let _ = win.set_position(PhysicalPosition::new(area.position.x, area.position.y));
        let _ = win.set_size(PhysicalSize::new(area.size.width, area.size.height));
    }
}

fn show_overlay_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        fit_overlay_to_monitor(&win);
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = app.emit("daylog:overlay-opened", ());
    }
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
            .min_inner_size(340.0, 360.0)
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
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        if visible {
            let _ = win.hide();
        } else {
            show_overlay_window(app);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            // No macOS, executa exclusivamente na barra de menus (sem ícone no Dock)
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| default_vault_path().join(".daylog"));
            let config_path = config_dir.join("config.json");
            let (vault_root, last_paper_pos) = load_or_init_config(&config_path);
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
                open_paper_labels: Mutex::new(Vec::new()),
                paper_window_dates: Mutex::new(HashMap::new()),
                programmatic_moves: Mutex::new(HashMap::new()),
                paper_seq: AtomicU64::new(0),
            });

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
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Sair do Daylog", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &quick_note_item,
                    &screenshot_item,
                    &report_item,
                    &sep,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::new()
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
                    "quit" => app.exit(0),
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app);

            // Atalhos globais (não fatais caso já estejam em uso por outro app)
            let app_handle_toggle = app.handle().clone();
            let _ = app.global_shortcut().on_shortcut(
                "CmdOrCtrl+Shift+M",
                move |_app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_overlay_window(&app_handle_toggle);
                    }
                },
            );

            // Atalho para nova nota: abre a folha do dia (alterna se já estiver focada; empilha só se outra data antiga estiver aberta)
            let app_handle_note = app.handle().clone();
            let _ = app.global_shortcut().on_shortcut(
                "CmdOrCtrl+Shift+D",
                move |_app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let today = Local::now().format("%Y-%m-%d").to_string();
                        open_paper_note_window(&app_handle_note, &today, true);
                    }
                },
            );

            let app_handle_shot = app.handle().clone();
            let _ = app.global_shortcut().on_shortcut(
                "CmdOrCtrl+Shift+S",
                move |_app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let _ = app_handle_shot.emit("daylog:capture-screenshot", true);
                    }
                },
            );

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
                        let _ = persist_config(&state.config_path, &vault_root, Some((pos.x, pos.y)));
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
                    if label == "main" || label == "paper-note" {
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
            get_note,
            save_note,
            delete_note,
            append_quick_note,
            list_notes,
            list_note_years,
            get_note_export,
            list_tags,
            list_referenced_apps,
            list_system_apps,
            attach_file_to_note,
            save_pasted_image,
            take_screenshot,
            resolve_note_asset,
            read_note_attachment_text,
            reindex_vault,
            build_report,
            save_markdown_report,
            save_html_report,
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
}
