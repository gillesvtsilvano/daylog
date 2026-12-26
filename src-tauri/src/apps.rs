use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemApp {
    pub name: String,
    pub path: Option<String>,
}

/// Descobre aplicativos instalados no sistema operacional para o autocomplete de `@app`.
pub fn list_installed_apps() -> Vec<SystemApp> {
    let mut seen = BTreeSet::new();
    let mut apps = Vec::new();

    #[cfg(target_os = "macos")]
    {
        let mut dirs_to_scan = vec![
            PathBuf::from("/Applications"),
            PathBuf::from("/System/Applications"),
            PathBuf::from("/System/Applications/Utilities"),
        ];
        if let Some(home) = dirs::home_dir() {
            dirs_to_scan.push(home.join("Applications"));
        }
        for dir in dirs_to_scan {
            if let Ok(entries) = fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|s| s.to_str()) == Some("app") {
                        if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                            if seen.insert(stem.to_lowercase()) {
                                apps.push(SystemApp {
                                    name: stem.to_string(),
                                    path: Some(path.to_string_lossy().to_string()),
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut roots = Vec::new();
        if let Ok(pf) = std::env::var("ProgramFiles") {
            roots.push(PathBuf::from(pf));
        }
        if let Ok(pf86) = std::env::var("ProgramFiles(x86)") {
            roots.push(PathBuf::from(pf86));
        }
        if let Ok(pd) = std::env::var("ProgramData") {
            roots.push(PathBuf::from(pd).join("Microsoft\\Windows\\Start Menu\\Programs"));
        }
        for root in roots {
            if let Ok(entries) = fs::read_dir(root) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if let Some(name) = path.file_stem().and_then(|s| s.to_str()) {
                        if seen.insert(name.to_lowercase()) {
                            apps.push(SystemApp {
                                name: name.to_string(),
                                path: Some(path.to_string_lossy().to_string()),
                            });
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let mut dirs_to_scan = vec![
            PathBuf::from("/usr/share/applications"),
            PathBuf::from("/usr/local/share/applications"),
        ];
        if let Some(home) = dirs::home_dir() {
            dirs_to_scan.push(home.join(".local/share/applications"));
        }
        for dir in dirs_to_scan {
            if let Ok(entries) = fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|s| s.to_str()) == Some("desktop") {
                        if let Ok(text) = fs::read_to_string(&path) {
                            if let Some(name) = text
                                .lines()
                                .find_map(|l| l.strip_prefix("Name="))
                                .map(str::trim)
                            {
                                if !name.is_empty() && seen.insert(name.to_lowercase()) {
                                    apps.push(SystemApp {
                                        name: name.to_string(),
                                        path: Some(path.to_string_lossy().to_string()),
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    apps
}
