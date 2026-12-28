use chrono::{DateTime, Local, NaiveDate, TimeZone};
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::ffi::OsString;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tempfile::TempDir;

/// Diferença entre a época WebKit/Chromium (1601-01-01) e a época Unix (1970-01-01) em segundos.
const CHROMIUM_EPOCH_OFFSET_SECS: i64 = 11_644_473_600;
/// Diferença entre a época Apple Core Data/Safari (2001-01-01) e a época Unix (1970-01-01) em segundos.
const SAFARI_EPOCH_OFFSET_SECS: i64 = 978_307_200;
/// Limite de segurança de linhas brutas lidas por perfil para um único dia.
const MAX_RAW_VISITS_PER_PROFILE: i64 = 10_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BrowserEngine {
    Chromium,
    Firefox,
    Safari,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProfile {
    pub id: String,
    pub browser_name: String,
    pub profile_name: Option<String>,
    pub engine: BrowserEngine,
    pub accessible: bool,
    pub permission_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserVisit {
    pub url: String,
    pub title: String,
    pub domain: String,
    pub visited_at: String,
    pub time_hhmm: String,
    pub visit_epoch_ms: i64,
    pub visit_count: u32,
    pub browser_id: String,
    pub browser_name: String,
    pub profile_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserHistoryResponse {
    pub date: String,
    pub visits: Vec<BrowserVisit>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone)]
struct DiscoveredBrowser {
    profile: BrowserProfile,
    history_path: PathBuf,
}

/// Lista todos os navegadores e perfis disponíveis no sistema operacional atual.
pub fn list_available_browsers() -> Vec<BrowserProfile> {
    discover_browsers()
        .into_iter()
        .map(|item| item.profile)
        .collect()
}

/// Retorna todas as visitas deduplicadas da data local `YYYY-MM-DD` para os navegadores selecionados.
pub fn get_browser_history_for_date(
    date: &str,
    browser_ids: &[String],
) -> Result<BrowserHistoryResponse, String> {
    let (start_utc_secs, end_utc_secs) = local_date_utc_bounds(date)?;
    if browser_ids.is_empty() {
        return Ok(BrowserHistoryResponse {
            date: date.to_string(),
            visits: Vec::new(),
            warnings: Vec::new(),
        });
    }

    let wanted: BTreeSet<&str> = browser_ids.iter().map(String::as_str).collect();
    let discovered = discover_browsers();

    let mut all_visits: Vec<BrowserVisit> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    for item in discovered {
        if !wanted.contains(item.profile.id.as_str()) {
            continue;
        }
        if !item.profile.accessible {
            let hint = item.profile.permission_hint.clone().unwrap_or_else(|| {
                format!(
                    "Sem permissão para ler o histórico de {}.",
                    item.profile.browser_name
                )
            });
            warnings.push(hint);
            continue;
        }

        match query_profile_visits(&item, start_utc_secs, end_utc_secs) {
            Ok(mut visits) => all_visits.append(&mut visits),
            Err(err) => {
                let label = format_profile_label(&item.profile);
                warnings.push(format!("{label}: {err}"));
            }
        }
    }

    all_visits.sort_by(|a, b| {
        b.visit_epoch_ms
            .cmp(&a.visit_epoch_ms)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });

    Ok(BrowserHistoryResponse {
        date: date.to_string(),
        visits: all_visits,
        warnings,
    })
}

/// Abre a página de Acesso Total ao Disco nas configurações do macOS (necessária apenas para Safari).
pub fn open_full_disk_access_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
            .spawn()
            .map_err(|e| format!("Não foi possível abrir os Ajustes do Sistema: {e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(())
    }
}

fn format_profile_label(profile: &BrowserProfile) -> String {
    match &profile.profile_name {
        Some(p) if !p.is_empty() => format!("{} ({p})", profile.browser_name),
        _ => profile.browser_name.clone(),
    }
}

/// Converte a data local `YYYY-MM-DD` no intervalo UTC `[início_do_dia, início_do_dia_seguinte)`.
pub fn local_date_utc_bounds(date: &str) -> Result<(i64, i64), String> {
    let naive_date = NaiveDate::parse_from_str(date.trim(), "%Y-%m-%d")
        .map_err(|_| format!("Data inválida (esperado YYYY-MM-DD): {date}"))?;
    let next_date = naive_date
        .succ_opt()
        .ok_or_else(|| format!("Data fora do intervalo suportado: {date}"))?;

    let start_naive = naive_date
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| "Falha ao calcular início do dia".to_string())?;
    let end_naive = next_date
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| "Falha ao calcular fim do dia".to_string())?;

    let start_local = resolve_local_datetime(start_naive)?;
    let end_local = resolve_local_datetime(end_naive)?;

    Ok((start_local.timestamp(), end_local.timestamp()))
}

fn resolve_local_datetime(naive: chrono::NaiveDateTime) -> Result<DateTime<Local>, String> {
    let res = Local.from_local_datetime(&naive);
    res.earliest()
        .or_else(|| res.latest())
        .ok_or_else(|| format!("Não foi possível resolver o fuso horário local para {naive}"))
}

fn discover_browsers() -> Vec<DiscoveredBrowser> {
    let mut results: Vec<DiscoveredBrowser> = Vec::new();
    let mut seen_paths: BTreeSet<PathBuf> = BTreeSet::new();

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = dirs::home_dir() {
            let app_support = home.join("Library").join("Application Support");

            let chromium_roots: &[(&str, &str, PathBuf, bool)] = &[
                ("chrome", "Google Chrome", app_support.join("Google/Chrome"), false),
                (
                    "chrome-canary",
                    "Google Chrome Canary",
                    app_support.join("Google/Chrome Canary"),
                    false,
                ),
                ("arc", "Arc", app_support.join("Arc/User Data"), false),
                (
                    "brave",
                    "Brave",
                    app_support.join("BraveSoftware/Brave-Browser"),
                    false,
                ),
                (
                    "edge",
                    "Microsoft Edge",
                    app_support.join("Microsoft Edge"),
                    false,
                ),
                ("vivaldi", "Vivaldi", app_support.join("Vivaldi"), false),
                ("chromium", "Chromium", app_support.join("Chromium"), false),
                ("dia", "Dia", app_support.join("Dia/User Data"), false),
                (
                    "opera",
                    "Opera",
                    app_support.join("com.operasoftware.Opera"),
                    true,
                ),
                (
                    "opera-gx",
                    "Opera GX",
                    app_support.join("com.operasoftware.OperaGX"),
                    true,
                ),
            ];

            for (slug, name, root, single_root) in chromium_roots {
                discover_chromium_root(
                    slug,
                    name,
                    root,
                    *single_root,
                    &mut seen_paths,
                    &mut results,
                );
            }

            let firefox_roots: &[(&str, &str, PathBuf)] = &[
                ("firefox", "Firefox", app_support.join("Firefox")),
                ("zen", "Zen Browser", app_support.join("zen")),
                ("librewolf", "LibreWolf", app_support.join("LibreWolf")),
            ];

            for (slug, name, root) in firefox_roots {
                discover_firefox_root(slug, name, root, &mut seen_paths, &mut results);
            }

            discover_safari_macos(&home, &mut seen_paths, &mut results);
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(local_app_data) = dirs::data_local_dir() {
            let chromium_roots: &[(&str, &str, PathBuf, bool)] = &[
                (
                    "chrome",
                    "Google Chrome",
                    local_app_data.join("Google/Chrome/User Data"),
                    false,
                ),
                (
                    "brave",
                    "Brave",
                    local_app_data.join("BraveSoftware/Brave-Browser/User Data"),
                    false,
                ),
                (
                    "edge",
                    "Microsoft Edge",
                    local_app_data.join("Microsoft/Edge/User Data"),
                    false,
                ),
                (
                    "vivaldi",
                    "Vivaldi",
                    local_app_data.join("Vivaldi/User Data"),
                    false,
                ),
                (
                    "chromium",
                    "Chromium",
                    local_app_data.join("Chromium/User Data"),
                    false,
                ),
                (
                    "arc",
                    "Arc",
                    local_app_data.join("Arc/User Data"),
                    false,
                ),
            ];
            for (slug, name, root, single_root) in chromium_roots {
                discover_chromium_root(
                    slug,
                    name,
                    root,
                    *single_root,
                    &mut seen_paths,
                    &mut results,
                );
            }
        }

        if let Some(roaming) = dirs::config_dir() {
            discover_chromium_root(
                "opera",
                "Opera",
                &roaming.join("Opera Software/Opera Stable"),
                true,
                &mut seen_paths,
                &mut results,
            );
            discover_chromium_root(
                "opera-gx",
                "Opera GX",
                &roaming.join("Opera Software/Opera GX Stable"),
                true,
                &mut seen_paths,
                &mut results,
            );
            discover_firefox_root(
                "firefox",
                "Firefox",
                &roaming.join("Mozilla/Firefox"),
                &mut seen_paths,
                &mut results,
            );
            discover_firefox_root(
                "zen",
                "Zen Browser",
                &roaming.join("zen"),
                &mut seen_paths,
                &mut results,
            );
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(config_dir) = dirs::config_dir() {
            let chromium_roots: &[(&str, &str, PathBuf, bool)] = &[
                ("chrome", "Google Chrome", config_dir.join("google-chrome"), false),
                ("chromium", "Chromium", config_dir.join("chromium"), false),
                (
                    "brave",
                    "Brave",
                    config_dir.join("BraveSoftware/Brave-Browser"),
                    false,
                ),
                ("edge", "Microsoft Edge", config_dir.join("microsoft-edge"), false),
                ("vivaldi", "Vivaldi", config_dir.join("vivaldi"), false),
                ("opera", "Opera", config_dir.join("opera"), true),
            ];
            for (slug, name, root, single_root) in chromium_roots {
                discover_chromium_root(
                    slug,
                    name,
                    root,
                    *single_root,
                    &mut seen_paths,
                    &mut results,
                );
            }
        }

        if let Some(home) = dirs::home_dir() {
            discover_firefox_root(
                "firefox",
                "Firefox",
                &home.join(".mozilla/firefox"),
                &mut seen_paths,
                &mut results,
            );
            discover_firefox_root(
                "firefox-snap",
                "Firefox",
                &home.join("snap/firefox/common/.mozilla/firefox"),
                &mut seen_paths,
                &mut results,
            );
            discover_firefox_root(
                "zen",
                "Zen Browser",
                &home.join(".zen"),
                &mut seen_paths,
                &mut results,
            );
            discover_firefox_root(
                "librewolf",
                "LibreWolf",
                &home.join(".librewolf"),
                &mut seen_paths,
                &mut results,
            );
        }
    }

    results.sort_by(|a, b| {
        a.profile
            .browser_name
            .to_lowercase()
            .cmp(&b.profile.browser_name.to_lowercase())
            .then_with(|| {
                a.profile
                    .profile_name
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .cmp(
                        &b.profile
                            .profile_name
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase(),
                    )
            })
    });

    results
}

fn read_chromium_profile_names(user_data_dir: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let local_state_path = user_data_dir.join("Local State");
    let Ok(raw) = fs::read_to_string(local_state_path) else {
        return map;
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return map;
    };
    let Some(info_cache) = json
        .get("profile")
        .and_then(|p| p.get("info_cache"))
        .and_then(|c| c.as_object())
    else {
        return map;
    };

    for (dir_name, meta) in info_cache {
        let friendly = meta
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                meta.get("shortcut_name")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
            })
            .or_else(|| {
                meta.get("gaia_name")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
            });
        if let Some(name) = friendly {
            map.insert(dir_name.clone(), name.trim().to_string());
        }
    }

    map
}

fn discover_chromium_root(
    slug: &str,
    browser_name: &str,
    user_data_dir: &Path,
    single_root_history: bool,
    seen_paths: &mut BTreeSet<PathBuf>,
    out: &mut Vec<DiscoveredBrowser>,
) {
    if !user_data_dir.is_dir() {
        return;
    }

    if single_root_history {
        let history_path = user_data_dir.join("History");
        if history_path.is_file() {
            let canonical = fs::canonicalize(&history_path).unwrap_or_else(|_| history_path.clone());
            if seen_paths.insert(canonical) {
                let accessible = probe_readable(&history_path);
                out.push(DiscoveredBrowser {
                    profile: BrowserProfile {
                        id: format!("{slug}:default"),
                        browser_name: browser_name.to_string(),
                        profile_name: None,
                        engine: BrowserEngine::Chromium,
                        accessible,
                        permission_hint: None,
                    },
                    history_path,
                });
            }
        }
        return;
    }

    let friendly_names = read_chromium_profile_names(user_data_dir);
    let mut found: Vec<(String, Option<String>, PathBuf)> = Vec::new();

    let Ok(entries) = fs::read_dir(user_data_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(dir_name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if dir_name.eq_ignore_ascii_case("System Profile")
            || dir_name.eq_ignore_ascii_case("Guest Profile")
        {
            continue;
        }
        let history_path = path.join("History");
        if !history_path.is_file() {
            continue;
        }
        let canonical = fs::canonicalize(&history_path).unwrap_or_else(|_| history_path.clone());
        if !seen_paths.insert(canonical) {
            continue;
        }
        let label = friendly_names
            .get(dir_name)
            .cloned()
            .or_else(|| Some(dir_name.to_string()));
        found.push((dir_name.to_string(), label, history_path));
    }

    found.sort_by(|a, b| a.0.cmp(&b.0));
    let multi = found.len() > 1;
    for (dir_name, label, history_path) in found {
        let accessible = probe_readable(&history_path);
        let profile_name = if multi { label } else { None };
        out.push(DiscoveredBrowser {
            profile: BrowserProfile {
                id: format!("{slug}:{dir_name}"),
                browser_name: browser_name.to_string(),
                profile_name,
                engine: BrowserEngine::Chromium,
                accessible,
                permission_hint: None,
            },
            history_path,
        });
    }
}

fn read_firefox_profile_names(root_dir: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let ini_path = root_dir.join("profiles.ini");
    let Ok(raw) = fs::read_to_string(ini_path) else {
        return map;
    };

    let mut current_name: Option<String> = None;
    let mut current_path: Option<String> = None;

    let flush = |name: &mut Option<String>,
                 path: &mut Option<String>,
                 target: &mut HashMap<String, String>| {
        if let (Some(n), Some(p)) = (name.take(), path.take()) {
            let folder = Path::new(&p)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&p)
                .to_string();
            if !folder.is_empty() && !n.is_empty() {
                target.insert(folder, n);
            }
        } else {
            *name = None;
            *path = None;
        }
    };

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            flush(&mut current_name, &mut current_path, &mut map);
        } else if let Some(val) = trimmed.strip_prefix("Name=") {
            current_name = Some(val.trim().to_string());
        } else if let Some(val) = trimmed.strip_prefix("Path=") {
            current_path = Some(val.trim().to_string());
        }
    }
    flush(&mut current_name, &mut current_path, &mut map);

    map
}

fn discover_firefox_root(
    slug: &str,
    browser_name: &str,
    root_dir: &Path,
    seen_paths: &mut BTreeSet<PathBuf>,
    out: &mut Vec<DiscoveredBrowser>,
) {
    if !root_dir.is_dir() {
        return;
    }

    let friendly_names = read_firefox_profile_names(root_dir);
    let mut search_dirs = Vec::new();
    let profiles_sub = root_dir.join("Profiles");
    if profiles_sub.is_dir() {
        search_dirs.push(profiles_sub);
    }
    search_dirs.push(root_dir.to_path_buf());

    let mut found: Vec<(String, Option<String>, PathBuf)> = Vec::new();
    for dir in search_dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let places = path.join("places.sqlite");
            if !places.is_file() {
                continue;
            }
            let canonical = fs::canonicalize(&places).unwrap_or_else(|_| places.clone());
            if !seen_paths.insert(canonical) {
                continue;
            }
            let Some(dir_name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            let label = friendly_names
                .get(dir_name)
                .cloned()
                .or_else(|| Some(dir_name.to_string()));
            found.push((dir_name.to_string(), label, places));
        }
    }

    found.sort_by(|a, b| a.0.cmp(&b.0));
    let multi = found.len() > 1;
    for (dir_name, label, history_path) in found {
        let accessible = probe_readable(&history_path);
        let profile_name = if multi { label } else { None };
        out.push(DiscoveredBrowser {
            profile: BrowserProfile {
                id: format!("{slug}:{dir_name}"),
                browser_name: browser_name.to_string(),
                profile_name,
                engine: BrowserEngine::Firefox,
                accessible,
                permission_hint: None,
            },
            history_path,
        });
    }
}

#[cfg(target_os = "macos")]
fn discover_safari_macos(
    home: &Path,
    seen_paths: &mut BTreeSet<PathBuf>,
    out: &mut Vec<DiscoveredBrowser>,
) {
    let safari_dir = home.join("Library").join("Safari");
    let history_path = safari_dir.join("History.db");

    // No macOS, `Path::exists()` retorna `false` quando o TCC (Acesso Total ao Disco) bloqueia o arquivo.
    // Por isso sondamos diretamente com `File::open` e `read_dir` para distinguir NotFound de PermissionDenied.
    match fs::File::open(&history_path) {
        Ok(_) => {
            let canonical = fs::canonicalize(&history_path).unwrap_or_else(|_| history_path.clone());
            if seen_paths.insert(canonical) {
                out.push(DiscoveredBrowser {
                    profile: BrowserProfile {
                        id: "safari:default".to_string(),
                        browser_name: "Safari".to_string(),
                        profile_name: None,
                        engine: BrowserEngine::Safari,
                        accessible: true,
                        permission_hint: None,
                    },
                    history_path,
                });
            }
        }
        Err(err) if err.kind() == ErrorKind::PermissionDenied => {
            out.push(DiscoveredBrowser {
                profile: BrowserProfile {
                    id: "safari:default".to_string(),
                    browser_name: "Safari".to_string(),
                    profile_name: None,
                    engine: BrowserEngine::Safari,
                    accessible: false,
                    permission_hint: Some(
                        "O Safari requer permissão de 'Acesso Total ao Disco' nos Ajustes do Sistema do macOS para o Daylog ler o histórico."
                            .to_string(),
                    ),
                },
                history_path,
            });
        }
        Err(_) => {
            if let Err(dir_err) = fs::read_dir(&safari_dir) {
                if dir_err.kind() == ErrorKind::PermissionDenied {
                    out.push(DiscoveredBrowser {
                        profile: BrowserProfile {
                            id: "safari:default".to_string(),
                            browser_name: "Safari".to_string(),
                            profile_name: None,
                            engine: BrowserEngine::Safari,
                            accessible: false,
                            permission_hint: Some(
                                "O Safari requer permissão de 'Acesso Total ao Disco' nos Ajustes do Sistema do macOS para o Daylog ler o histórico."
                                    .to_string(),
                            ),
                        },
                        history_path,
                    });
                }
            }
        }
    }
}

fn probe_readable(path: &Path) -> bool {
    fs::File::open(path).is_ok()
}

/// Copia o banco SQLite e seus arquivos `-wal`/`-shm` (se existirem) para um diretório temporário
/// descartável, evitando travamentos enquanto o navegador estiver aberto.
fn open_history_snapshot(db_path: &Path) -> Result<(TempDir, Connection), String> {
    let temp_dir =
        tempfile::tempdir().map_err(|e| format!("Falha ao criar pasta temporária: {e}"))?;
    let temp_db = temp_dir.path().join("history.sqlite");

    fs::copy(db_path, &temp_db).map_err(|e| {
        if e.kind() == ErrorKind::PermissionDenied {
            "Permissão negada ao acessar o banco de histórico.".to_string()
        } else {
            format!("Falha ao copiar histórico: {e}")
        }
    })?;

    for suffix in ["-wal", "-shm"] {
        let mut src = OsString::from(db_path.as_os_str());
        src.push(suffix);
        let src_path = PathBuf::from(src);
        if src_path.is_file() {
            let mut dst = OsString::from(temp_db.as_os_str());
            dst.push(suffix);
            let _ = fs::copy(&src_path, PathBuf::from(dst));
        }
    }

    let conn = Connection::open(&temp_db)
        .or_else(|_| {
            Connection::open_with_flags(
                &temp_db,
                OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
            )
        })
        .map_err(|e| format!("Falha ao abrir banco SQLite do navegador: {e}"))?;

    let _ = conn.busy_timeout(Duration::from_millis(2000));
    Ok((temp_dir, conn))
}

fn query_profile_visits(
    item: &DiscoveredBrowser,
    start_utc_secs: i64,
    end_utc_secs: i64,
) -> Result<Vec<BrowserVisit>, String> {
    let (_guard, conn) = open_history_snapshot(&item.history_path)?;
    query_visits_from_connection(&conn, &item.profile, start_utc_secs, end_utc_secs)
}

fn query_visits_from_connection(
    conn: &Connection,
    profile: &BrowserProfile,
    start_utc_secs: i64,
    end_utc_secs: i64,
) -> Result<Vec<BrowserVisit>, String> {
    let raw_rows: Vec<(String, String, i64)> = match profile.engine {
        BrowserEngine::Chromium => {
            let start_cr = (start_utc_secs + CHROMIUM_EPOCH_OFFSET_SECS) * 1_000_000;
            let end_cr = (end_utc_secs + CHROMIUM_EPOCH_OFFSET_SECS) * 1_000_000;
            let mut stmt = conn
                .prepare(
                    "SELECT u.url, COALESCE(u.title, ''), v.visit_time
                     FROM visits v
                     JOIN urls u ON v.url = u.id
                     WHERE v.visit_time >= ?1 AND v.visit_time < ?2
                     ORDER BY v.visit_time DESC
                     LIMIT ?3",
                )
                .map_err(|e| format!("Erro na consulta Chromium: {e}"))?;
            let rows = stmt
                .query_map(params![start_cr, end_cr, MAX_RAW_VISITS_PER_PROFILE], |row| {
                    let url: String = row.get(0)?;
                    let title: String = row.get(1)?;
                    let raw_time: i64 = row.get(2)?;
                    let unix_ms = (raw_time / 1_000) - (CHROMIUM_EPOCH_OFFSET_SECS * 1_000);
                    Ok((url, title, unix_ms))
                })
                .map_err(|e| format!("Erro ao ler visitas Chromium: {e}"))?;
            rows.filter_map(Result::ok).collect()
        }
        BrowserEngine::Firefox => {
            let start_ff = start_utc_secs * 1_000_000;
            let end_ff = end_utc_secs * 1_000_000;
            let mut stmt = conn
                .prepare(
                    "SELECT p.url, COALESCE(p.title, ''), v.visit_date
                     FROM moz_historyvisits v
                     JOIN moz_places p ON v.place_id = p.id
                     WHERE v.visit_date >= ?1 AND v.visit_date < ?2
                       AND COALESCE(p.hidden, 0) = 0
                     ORDER BY v.visit_date DESC
                     LIMIT ?3",
                )
                .map_err(|e| format!("Erro na consulta Firefox: {e}"))?;
            let rows = stmt
                .query_map(params![start_ff, end_ff, MAX_RAW_VISITS_PER_PROFILE], |row| {
                    let url: String = row.get(0)?;
                    let title: String = row.get(1)?;
                    let raw_time: i64 = row.get(2)?;
                    let unix_ms = raw_time / 1_000;
                    Ok((url, title, unix_ms))
                })
                .map_err(|e| format!("Erro ao ler visitas Firefox: {e}"))?;
            rows.filter_map(Result::ok).collect()
        }
        BrowserEngine::Safari => {
            let start_sf = (start_utc_secs - SAFARI_EPOCH_OFFSET_SECS) as f64;
            let end_sf = (end_utc_secs - SAFARI_EPOCH_OFFSET_SECS) as f64;
            let mut stmt = conn
                .prepare(
                    "SELECT i.url, COALESCE(v.title, ''), v.visit_time
                     FROM history_visits v
                     JOIN history_items i ON v.history_item = i.id
                     WHERE v.visit_time >= ?1 AND v.visit_time < ?2
                     ORDER BY v.visit_time DESC
                     LIMIT ?3",
                )
                .map_err(|e| format!("Erro na consulta Safari: {e}"))?;
            let rows = stmt
                .query_map(params![start_sf, end_sf, MAX_RAW_VISITS_PER_PROFILE], |row| {
                    let url: String = row.get(0)?;
                    let title: String = row.get(1)?;
                    let raw_time: f64 = row.get(2)?;
                    let unix_ms = ((raw_time + SAFARI_EPOCH_OFFSET_SECS as f64) * 1_000.0).round() as i64;
                    Ok((url, title, unix_ms))
                })
                .map_err(|e| format!("Erro ao ler visitas Safari: {e}"))?;
            rows.filter_map(Result::ok).collect()
        }
    };

    Ok(deduplicate_visits(raw_rows, profile))
}

fn deduplicate_visits(
    raw_rows: Vec<(String, String, i64)>,
    profile: &BrowserProfile,
) -> Vec<BrowserVisit> {
    let mut by_url: HashMap<String, BrowserVisit> = HashMap::new();

    for (raw_url, raw_title, epoch_ms) in raw_rows {
        let url = raw_url.trim().to_string();
        if !is_web_url(&url) {
            continue;
        }
        let domain = extract_domain(&url);
        let clean_title = sanitize_title(&raw_title);

        if let Some(existing) = by_url.get_mut(&url) {
            existing.visit_count = existing.visit_count.saturating_add(1);
            if epoch_ms > existing.visit_epoch_ms {
                existing.visit_epoch_ms = epoch_ms;
                let (visited_at, time_hhmm) = format_local_epoch_ms(epoch_ms);
                existing.visited_at = visited_at;
                existing.time_hhmm = time_hhmm;
            }
            if existing.title == existing.domain && !clean_title.is_empty() {
                existing.title = clean_title;
            }
            continue;
        }

        let (visited_at, time_hhmm) = format_local_epoch_ms(epoch_ms);
        let title = if clean_title.is_empty() {
            fallback_title_for_url(&url, &domain)
        } else {
            clean_title
        };

        by_url.insert(
            url.clone(),
            BrowserVisit {
                url,
                title,
                domain,
                visited_at,
                time_hhmm,
                visit_epoch_ms: epoch_ms,
                visit_count: 1,
                browser_id: profile.id.clone(),
                browser_name: profile.browser_name.clone(),
                profile_name: profile.profile_name.clone(),
            },
        );
    }

    let mut out: Vec<BrowserVisit> = by_url.into_values().collect();
    out.sort_by(|a, b| b.visit_epoch_ms.cmp(&a.visit_epoch_ms));
    out
}

fn is_web_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

fn extract_domain(url: &str) -> String {
    let after_scheme = url
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(url);
    let authority = after_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    let host_port = authority
        .rsplit_once('@')
        .map(|(_, hp)| hp)
        .unwrap_or(authority)
        .to_ascii_lowercase();

    let host_port = host_port
        .strip_suffix(":443")
        .or_else(|| host_port.strip_suffix(":80"))
        .unwrap_or(&host_port);

    host_port
        .strip_prefix("www.")
        .unwrap_or(host_port)
        .to_string()
}

fn sanitize_title(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn fallback_title_for_url(url: &str, domain: &str) -> String {
    if !domain.is_empty() {
        domain.to_string()
    } else {
        url.chars().take(80).collect()
    }
}

fn format_local_epoch_ms(epoch_ms: i64) -> (String, String) {
    if let Some(utc) = DateTime::from_timestamp_millis(epoch_ms) {
        let local = utc.with_timezone(&Local);
        (local.to_rfc3339(), local.format("%H:%M").to_string())
    } else {
        (String::new(), "--:--".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_profile(id: &str, name: &str, engine: BrowserEngine) -> BrowserProfile {
        BrowserProfile {
            id: id.to_string(),
            browser_name: name.to_string(),
            profile_name: None,
            engine,
            accessible: true,
            permission_hint: None,
        }
    }

    #[test]
    fn filters_and_deduplicates_chromium_visits_for_exact_local_day_including_wal() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("History");
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT);
            CREATE TABLE visits (id INTEGER PRIMARY KEY, url INTEGER NOT NULL, visit_time INTEGER NOT NULL);
            ",
        )
        .unwrap();

        let (day_start, day_end) = local_date_utc_bounds("2026-12-27").unwrap();
        let to_cr = |utc_secs: i64| (utc_secs + CHROMIUM_EPOCH_OFFSET_SECS) * 1_000_000;

        conn.execute(
            "INSERT INTO urls (id, url, title) VALUES
             (1, 'https://www.github.com/org/daylog', 'Daylog Repo'),
             (2, 'chrome://settings', 'Settings'),
             (3, 'https://docs.rs/rusqlite', 'rusqlite - Rust'),
             (4, 'https://ontem.exemplo.com', 'Ontem')",
            [],
        )
        .unwrap();

        // Visita ontem (fora do intervalo), duas visitas hoje à mesma URL, uma URL interna e uma visita amanhã
        conn.execute(
            "INSERT INTO visits (id, url, visit_time) VALUES
             (1, 4, ?1),
             (2, 1, ?2),
             (3, 1, ?3),
             (4, 2, ?4),
             (5, 3, ?5),
             (6, 3, ?6)",
            params![
                to_cr(day_start - 60),
                to_cr(day_start + 3600),
                to_cr(day_start + 7200),
                to_cr(day_start + 5000),
                to_cr(day_start + 10_800),
                to_cr(day_end + 60),
            ],
        )
        .unwrap();

        // Mantém a conexão aberta em WAL para simular o navegador em execução
        let profile = test_profile("chrome:Default", "Google Chrome", BrowserEngine::Chromium);
        let item = DiscoveredBrowser {
            profile: profile.clone(),
            history_path: db_path.clone(),
        };

        let visits = query_profile_visits(&item, day_start, day_end).unwrap();
        assert_eq!(visits.len(), 2);
        assert_eq!(visits[0].url, "https://docs.rs/rusqlite");
        assert_eq!(visits[0].visit_count, 1);
        assert_eq!(visits[0].domain, "docs.rs");

        assert_eq!(visits[1].url, "https://www.github.com/org/daylog");
        assert_eq!(visits[1].visit_count, 2);
        assert_eq!(visits[1].domain, "github.com");
        assert_eq!(visits[1].visit_epoch_ms, (day_start + 7200) * 1000);

        drop(conn);
    }

    #[test]
    fn reads_firefox_places_visits_for_target_day() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("places.sqlite");
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "
            CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT, hidden INTEGER DEFAULT 0);
            CREATE TABLE moz_historyvisits (id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, visit_date INTEGER NOT NULL);
            ",
        )
        .unwrap();

        let (day_start, day_end) = local_date_utc_bounds("2026-12-27").unwrap();
        conn.execute(
            "INSERT INTO moz_places (id, url, title, hidden) VALUES
             (1, 'https://tauri.app/v2/', 'Tauri 2.0', 0),
             (2, 'https://hidden.local/', 'Hidden', 1),
             (3, 'about:preferences', 'Prefs', 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO moz_historyvisits (id, place_id, visit_date) VALUES
             (1, 1, ?1),
             (2, 2, ?2),
             (3, 3, ?3)",
            params![
                (day_start + 4000) * 1_000_000,
                (day_start + 4100) * 1_000_000,
                (day_start + 4200) * 1_000_000,
            ],
        )
        .unwrap();

        let profile = test_profile("firefox:default", "Firefox", BrowserEngine::Firefox);
        let visits = query_visits_from_connection(&conn, &profile, day_start, day_end).unwrap();
        assert_eq!(visits.len(), 1);
        assert_eq!(visits[0].url, "https://tauri.app/v2/");
        assert_eq!(visits[0].title, "Tauri 2.0");
        assert_eq!(visits[0].domain, "tauri.app");
    }

    #[test]
    fn reads_safari_history_visits_for_target_day() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("History.db");
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "
            CREATE TABLE history_items (id INTEGER PRIMARY KEY, url TEXT NOT NULL);
            CREATE TABLE history_visits (id INTEGER PRIMARY KEY, history_item INTEGER NOT NULL, visit_time REAL NOT NULL, title TEXT);
            ",
        )
        .unwrap();

        let (day_start, day_end) = local_date_utc_bounds("2026-12-27").unwrap();
        let to_sf = |utc_secs: i64| (utc_secs - SAFARI_EPOCH_OFFSET_SECS) as f64;

        conn.execute(
            "INSERT INTO history_items (id, url) VALUES (1, 'https://webkit.org/blog/')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO history_visits (id, history_item, visit_time, title) VALUES
             (1, 1, ?1, 'WebKit Blog'),
             (2, 1, ?2, 'WebKit Blog')",
            params![to_sf(day_start + 1800), to_sf(day_end + 1800)],
        )
        .unwrap();

        let profile = test_profile("safari:default", "Safari", BrowserEngine::Safari);
        let visits = query_visits_from_connection(&conn, &profile, day_start, day_end).unwrap();
        assert_eq!(visits.len(), 1);
        assert_eq!(visits[0].title, "WebKit Blog");
        assert_eq!(visits[0].domain, "webkit.org");
    }

    #[test]
    fn discovers_chromium_profiles_with_local_state_names() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("Default")).unwrap();
        fs::create_dir_all(tmp.path().join("Profile 1")).unwrap();
        fs::write(tmp.path().join("Default/History"), b"").unwrap();
        fs::write(tmp.path().join("Profile 1/History"), b"").unwrap();
        fs::write(
            tmp.path().join("Local State"),
            r#"{"profile":{"info_cache":{"Default":{"name":"Pessoal"},"Profile 1":{"name":"Trabalho"}}}}"#,
        )
        .unwrap();

        let mut seen = BTreeSet::new();
        let mut out = Vec::new();
        discover_chromium_root("chrome", "Google Chrome", tmp.path(), false, &mut seen, &mut out);

        assert_eq!(out.len(), 2);
        assert_eq!(out[0].profile.profile_name.as_deref(), Some("Pessoal"));
        assert_eq!(out[1].profile.profile_name.as_deref(), Some("Trabalho"));
    }

    #[test]
    fn extracts_clean_domains() {
        assert_eq!(extract_domain("https://www.GitHub.com/user/repo?tab=1"), "github.com");
        assert_eq!(extract_domain("http://localhost:1420/notes"), "localhost:1420");
        assert_eq!(extract_domain("https://example.com:443/path"), "example.com");
    }
}
