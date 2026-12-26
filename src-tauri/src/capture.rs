use crate::vault::{ensure_vault_dirs, note_assets_dir, AttachmentResult, EmbedKind};
use chrono::Local;
use std::fs;
use std::path::Path;
use std::process::Command;

/// Captura um print da tela (região interativa ou tela inteira) e salva em `notes/assets/<date>/`.
pub fn capture_screenshot(
    vault_root: &Path,
    date: &str,
    interactive: bool,
) -> Result<Option<AttachmentResult>, String> {
    ensure_vault_dirs(vault_root)?;
    let assets_dir = note_assets_dir(vault_root, date)?;
    fs::create_dir_all(&assets_dir)
        .map_err(|e| format!("Falha ao criar pasta de anexos: {e}"))?;

    let stamp = Local::now().format("%H%M%S");
    let file_name = format!("print-{stamp}.png");
    let dest = assets_dir.join(&file_name);

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("screencapture");
        if interactive {
            cmd.arg("-i");
        }
        cmd.arg("-x").arg(&dest);
        let status = cmd
            .status()
            .map_err(|e| format!("Falha ao executar screencapture: {e}"))?;
        if !status.success() || !dest.exists() {
            // Usuário cancelou com Esc
            return Ok(None);
        }
    }

    #[cfg(target_os = "linux")]
    {
        let mut captured = false;
        let candidates: Vec<(&str, Vec<&str>)> = if interactive {
            vec![
                ("gnome-screenshot", vec!["-a", "-f"]),
                ("scrot", vec!["-s"]),
                ("import", vec![]),
            ]
        } else {
            vec![
                ("gnome-screenshot", vec!["-f"]),
                ("scrot", vec![]),
                ("grim", vec![]),
            ]
        };
        for (bin, args) in candidates {
            if let Ok(status) = Command::new(bin).args(&args).arg(&dest).status() {
                if status.success() && dest.exists() {
                    captured = true;
                    break;
                }
            }
        }
        if !captured {
            return Err(
                "Nenhuma ferramenta de captura encontrada (instale gnome-screenshot, scrot ou grim)."
                    .into(),
            );
        }
    }

    #[cfg(target_os = "windows")]
    {
        let _ = interactive;
        let ps_script = format!(
            "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; \
             $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; \
             $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height; \
             $gfx = [System.Drawing.Graphics]::FromImage($bmp); \
             $gfx.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size); \
             $bmp.Save('{}', [System.Drawing.Imaging.ImageFormat]::Png)",
            dest.to_string_lossy().replace('\'', "''")
        );
        let status = Command::new("powershell")
            .args(["-NoProfile", "-Command", &ps_script])
            .status()
            .map_err(|e| format!("Falha ao capturar tela no Windows: {e}"))?;
        if !status.success() || !dest.exists() {
            return Ok(None);
        }
    }

    let rel = format!("assets/{date}/{file_name}");
    let time_label = Local::now().format("%H:%M");
    let markdown_snippet = format!("![Captura {time_label}]({rel})");

    Ok(Some(AttachmentResult {
        file_name,
        relative_path: rel,
        absolute_path: dest.to_string_lossy().to_string(),
        embed_kind: EmbedKind::Image,
        language: None,
        markdown_snippet,
    }))
}
