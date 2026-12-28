use crate::apps::SystemApp;
use crate::browser::{list_available_browsers, BrowserEngine, BrowserProfile};
use crate::vault::ensure_vault_dirs;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

pub const GLOBAL_SHORTCUT_MURAL: &str = "CmdOrCtrl+Shift+M";
pub const GLOBAL_SHORTCUT_PAPER: &str = "CmdOrCtrl+Shift+D";
pub const GLOBAL_SHORTCUT_SCREENSHOT: &str = "CmdOrCtrl+Shift+S";

pub const ALL_GLOBAL_SHORTCUTS: &[&str] = &[
    GLOBAL_SHORTCUT_MURAL,
    GLOBAL_SHORTCUT_PAPER,
    GLOBAL_SHORTCUT_SCREENSHOT,
];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PermissionState {
    Granted,
    Denied,
    NotDetermined,
    NotRequired,
    Unavailable,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionInfo {
    pub id: String,
    pub state: PermissionState,
    pub detail: String,
    pub can_request: bool,
    pub can_open_settings: bool,
    pub requires_restart: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemPermissionsSnapshot {
    pub os: String,
    pub vault_path: String,
    pub storage: PermissionInfo,
    pub shortcuts: PermissionInfo,
    pub screen_recording: PermissionInfo,
    pub full_disk_access: PermissionInfo,
    pub apps_discovery: PermissionInfo,
    pub browsers_total: usize,
    pub browsers_accessible: usize,
    pub safari_blocked: bool,
    pub detected_apps_count: usize,
    pub shortcuts_registered: Vec<String>,
}

pub fn current_os_id() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        "other"
    }
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

/// Verifica acesso de leitura e escrita à pasta local de notas (vault).
pub fn check_storage_permission(vault_root: &Path) -> PermissionInfo {
    let os_is_macos = cfg!(target_os = "macos");
    let display_path = vault_root.to_string_lossy().to_string();

    if let Err(err) = ensure_vault_dirs(vault_root) {
        return PermissionInfo {
            id: "storage".to_string(),
            state: PermissionState::Denied,
            detail: format!("Sem permissão para acessar {display_path}: {err}"),
            can_request: true,
            can_open_settings: os_is_macos,
            requires_restart: false,
        };
    }

    let probe = vault_root.join(".daylog").join(".write-probe");
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            PermissionInfo {
                id: "storage".to_string(),
                state: PermissionState::Granted,
                detail: format!("Leitura e escrita liberadas em {display_path}."),
                can_request: false,
                can_open_settings: os_is_macos,
                requires_restart: false,
            }
        }
        Err(err) => PermissionInfo {
            id: "storage".to_string(),
            state: PermissionState::Denied,
            detail: format!("Não foi possível gravar na pasta {display_path}: {err}"),
            can_request: true,
            can_open_settings: os_is_macos,
            requires_restart: false,
        },
    }
}

/// Avalia o status de registro dos atalhos globais do sistema.
pub fn build_shortcuts_permission(registered: &[String]) -> PermissionInfo {
    let os_is_macos = cfg!(target_os = "macos");
    let total = ALL_GLOBAL_SHORTCUTS.len();
    let active = registered.len();

    if active >= total {
        let labels = if os_is_macos {
            "⌘⇧M, ⌘⇧D e ⌘⇧S"
        } else {
            "Ctrl+Shift+M, Ctrl+Shift+D e Ctrl+Shift+S"
        };
        PermissionInfo {
            id: "shortcuts".to_string(),
            state: PermissionState::Granted,
            detail: format!("Todos os atalhos globais ({labels}) estão ativos na barra de menus."),
            can_request: false,
            can_open_settings: false,
            requires_restart: false,
        }
    } else if active > 0 {
        PermissionInfo {
            id: "shortcuts".to_string(),
            state: PermissionState::NotDetermined,
            detail: format!(
                "{active} de {total} atalhos globais ativos. Algum atalho pode estar em uso por outro aplicativo."
            ),
            can_request: true,
            can_open_settings: os_is_macos,
            requires_restart: false,
        }
    } else {
        PermissionInfo {
            id: "shortcuts".to_string(),
            state: PermissionState::Denied,
            detail: "Os atalhos globais ainda não foram ativados. Clique em ativar para tentar registrar novamente."
                .to_string(),
            can_request: true,
            can_open_settings: os_is_macos,
            requires_restart: false,
        }
    }
}

/// Verifica permissão de gravação/captura de tela no sistema operacional atual.
pub fn check_screen_recording_permission() -> PermissionInfo {
    #[cfg(target_os = "macos")]
    {
        let granted = unsafe { CGPreflightScreenCaptureAccess() };
        if granted {
            PermissionInfo {
                id: "screen_recording".to_string(),
                state: PermissionState::Granted,
                detail: "Permissão de Gravação de Tela concedida. Capturas com ⌘⇧S estão prontas."
                    .to_string(),
                can_request: false,
                can_open_settings: true,
                requires_restart: false,
            }
        } else {
            PermissionInfo {
                id: "screen_recording".to_string(),
                state: PermissionState::Denied,
                detail: "O macOS exige permissão de Gravação de Tela para capturar janelas e regiões com ⌘⇧S."
                    .to_string(),
                can_request: true,
                can_open_settings: true,
                requires_restart: true,
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        PermissionInfo {
            id: "screen_recording".to_string(),
            state: PermissionState::NotRequired,
            detail: "Captura de tela disponível nativamente no Windows (Ctrl+Shift+S).".to_string(),
            can_request: false,
            can_open_settings: false,
            requires_restart: false,
        }
    }

    #[cfg(target_os = "linux")]
    {
        let tools = ["gnome-screenshot", "scrot", "grim", "import"];
        let found = tools.iter().find(|bin| {
            std::process::Command::new("which")
                .arg(bin)
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        });
        match found {
            Some(tool) => PermissionInfo {
                id: "screen_recording".to_string(),
                state: PermissionState::NotRequired,
                detail: format!("Captura de tela pronta usando '{tool}'."),
                can_request: false,
                can_open_settings: false,
                requires_restart: false,
            },
            None => PermissionInfo {
                id: "screen_recording".to_string(),
                state: PermissionState::Unavailable,
                detail: "Instale gnome-screenshot, scrot ou grim para capturar prints no Linux."
                    .to_string(),
                can_request: false,
                can_open_settings: false,
                requires_restart: false,
            },
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        PermissionInfo {
            id: "screen_recording".to_string(),
            state: PermissionState::NotRequired,
            detail: "Captura de tela pronta.".to_string(),
            can_request: false,
            can_open_settings: false,
            requires_restart: false,
        }
    }
}

/// Solicita a permissão nativa de Gravação de Tela no macOS.
pub fn request_screen_recording_permission() -> bool {
    #[cfg(target_os = "macos")]
    {
        unsafe { CGRequestScreenCaptureAccess() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

/// Constrói o status de acesso ao histórico dos navegadores (`@browser` e Acesso Total ao Disco).
pub fn build_browser_permission_info(browsers: &[BrowserProfile]) -> (PermissionInfo, usize, usize, bool) {
    let total = browsers.len();
    let accessible = browsers.iter().filter(|b| b.accessible).count();
    let safari_profile = browsers.iter().find(|b| b.engine == BrowserEngine::Safari);
    let safari_blocked = safari_profile.map(|b| !b.accessible).unwrap_or(false);
    let os_is_macos = cfg!(target_os = "macos");

    let info = if safari_blocked {
        let others = if accessible > 0 {
            format!(" ({accessible} outro(s) navegador(es) já estão acessíveis.)")
        } else {
            String::new()
        };
        PermissionInfo {
            id: "full_disk_access".to_string(),
            state: PermissionState::Denied,
            detail: format!(
                "O Safari requer 'Acesso Total ao Disco' nos Ajustes do Sistema para importar histórico com @browser.{others}"
            ),
            can_request: false,
            can_open_settings: true,
            requires_restart: true,
        }
    } else if os_is_macos && safari_profile.map(|b| b.accessible).unwrap_or(false) {
        PermissionInfo {
            id: "full_disk_access".to_string(),
            state: PermissionState::Granted,
            detail: format!(
                "Acesso Total ao Disco ativo — todos os {total} navegador(es) detectados (incluindo Safari) estão prontos para @browser."
            ),
            can_request: false,
            can_open_settings: true,
            requires_restart: false,
        }
    } else if total > 0 && accessible == total {
        PermissionInfo {
            id: "full_disk_access".to_string(),
            state: PermissionState::NotRequired,
            detail: format!(
                "{accessible} navegador(es) detectado(s) e prontos para @browser sem precisar de permissão adicional."
            ),
            can_request: false,
            can_open_settings: os_is_macos,
            requires_restart: false,
        }
    } else if total == 0 {
        PermissionInfo {
            id: "full_disk_access".to_string(),
            state: PermissionState::NotRequired,
            detail: "Nenhum perfil de navegador local detectado no momento. O comando @browser detectará automaticamente quando houver histórico."
                .to_string(),
            can_request: false,
            can_open_settings: os_is_macos,
            requires_restart: false,
        }
    } else {
        PermissionInfo {
            id: "full_disk_access".to_string(),
            state: PermissionState::Denied,
            detail: format!(
                "{accessible} de {total} perfis de navegador acessíveis. Verifique as permissões de arquivo do sistema."
            ),
            can_request: false,
            can_open_settings: os_is_macos,
            requires_restart: os_is_macos,
        }
    };

    (info, total, accessible, safari_blocked)
}

/// Constrói o status da descoberta de aplicativos instalados para `@app`.
pub fn build_apps_discovery_permission(apps: &[SystemApp]) -> PermissionInfo {
    let count = apps.len();
    if count > 0 {
        PermissionInfo {
            id: "apps_discovery".to_string(),
            state: PermissionState::Granted,
            detail: format!(
                "{count} aplicativos do sistema detectados para o autocomplete @app."
            ),
            can_request: true,
            can_open_settings: false,
            requires_restart: false,
        }
    } else {
        PermissionInfo {
            id: "apps_discovery".to_string(),
            state: PermissionState::NotDetermined,
            detail: "Nenhum aplicativo detectado ainda. Clique para escanear os aplicativos instalados."
                .to_string(),
            can_request: true,
            can_open_settings: false,
            requires_restart: false,
        }
    }
}

/// Abre a seção correspondente nos Ajustes do Sistema (macOS).
pub fn open_os_permission_settings(permission_id: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let uri = match permission_id {
            "screen_recording" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
            }
            "full_disk_access" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
            }
            "storage" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"
            }
            "shortcuts" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            }
            _ => "x-apple.systempreferences:com.apple.preference.security?Privacy",
        };
        std::process::Command::new("open")
            .arg(uri)
            .spawn()
            .map_err(|e| format!("Não foi possível abrir os Ajustes do Sistema: {e}"))?;
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = permission_id;
        Ok(())
    }
}

/// Coleta um snapshot completo de todas as permissões e recursos do sistema.
pub fn collect_permissions_snapshot(
    vault_root: &Path,
    shortcuts_registered: Vec<String>,
    installed_apps: &[SystemApp],
) -> SystemPermissionsSnapshot {
    let storage = check_storage_permission(vault_root);
    let shortcuts = build_shortcuts_permission(&shortcuts_registered);
    let screen_recording = check_screen_recording_permission();
    let browsers = list_available_browsers();
    let (full_disk_access, browsers_total, browsers_accessible, safari_blocked) =
        build_browser_permission_info(&browsers);
    let apps_discovery = build_apps_discovery_permission(installed_apps);

    SystemPermissionsSnapshot {
        os: current_os_id().to_string(),
        vault_path: vault_root.to_string_lossy().to_string(),
        storage,
        shortcuts,
        screen_recording,
        full_disk_access,
        apps_discovery,
        browsers_total,
        browsers_accessible,
        safari_blocked,
        detected_apps_count: installed_apps.len(),
        shortcuts_registered,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn storage_permission_is_granted_for_writable_temp_dir() {
        let dir = tempfile::tempdir().expect("tempdir");
        let info = check_storage_permission(dir.path());
        assert_eq!(info.id, "storage");
        assert_eq!(info.state, PermissionState::Granted);
        assert!(!dir.path().join(".daylog").join(".write-probe").exists());
    }

    #[test]
    fn shortcuts_permission_reflects_registered_count() {
        let all: Vec<String> = ALL_GLOBAL_SHORTCUTS.iter().map(|s| s.to_string()).collect();
        assert_eq!(build_shortcuts_permission(&all).state, PermissionState::Granted);

        let partial = vec![GLOBAL_SHORTCUT_MURAL.to_string()];
        assert_eq!(
            build_shortcuts_permission(&partial).state,
            PermissionState::NotDetermined
        );

        let none: Vec<String> = vec![];
        assert_eq!(build_shortcuts_permission(&none).state, PermissionState::Denied);
    }

    #[test]
    fn browser_permission_flags_blocked_safari_and_counts_accessible_profiles() {
        let profiles = vec![
            BrowserProfile {
                id: "chrome:Default".to_string(),
                browser_name: "Google Chrome".to_string(),
                profile_name: None,
                engine: BrowserEngine::Chromium,
                accessible: true,
                permission_hint: None,
            },
            BrowserProfile {
                id: "safari:default".to_string(),
                browser_name: "Safari".to_string(),
                profile_name: None,
                engine: BrowserEngine::Safari,
                accessible: false,
                permission_hint: Some("FDA required".to_string()),
            },
        ];

        let (info, total, accessible, safari_blocked) = build_browser_permission_info(&profiles);
        assert_eq!(total, 2);
        assert_eq!(accessible, 1);
        assert!(safari_blocked);
        assert_eq!(info.state, PermissionState::Denied);
        assert!(info.can_open_settings);
        assert!(info.requires_restart);
    }

    #[test]
    fn apps_discovery_permission_reports_detected_apps() {
        let empty = build_apps_discovery_permission(&[]);
        assert_eq!(empty.state, PermissionState::NotDetermined);

        let apps = vec![SystemApp {
            name: "Visual Studio Code".to_string(),
            path: Some("/Applications/Visual Studio Code.app".to_string()),
        }];
        let ok = build_apps_discovery_permission(&apps);
        assert_eq!(ok.state, PermissionState::Granted);
        assert!(ok.detail.contains("1"));
    }
}
