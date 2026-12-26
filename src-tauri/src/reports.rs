use crate::db::IndexDb;
use crate::vault::{classify_extension, read_attachment_text, resolve_asset_path, EmbedKind};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportRequest {
    pub start_date: String,
    pub end_date: String,
    pub tags: Vec<String>,
    pub apps: Vec<String>,
    /// "date" ou "tag"
    pub group_by: String,
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportResult {
    pub title: String,
    pub markdown: String,
    /// Markdown com imagens embarcadas em data URI (base64) e arquivos de código expandidos para renderização de preview/PDF.
    pub self_contained_markdown: String,
    pub total_days: usize,
    pub dates: Vec<String>,
    pub tags: Vec<String>,
    pub apps: Vec<String>,
}

pub fn generate_report(
    db: &IndexDb,
    vault_root: &Path,
    req: &ReportRequest,
) -> Result<ReportResult, String> {
    let notes = db.query_notes_for_report(&req.start_date, &req.end_date, &req.tags, &req.apps)?;
    let title = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| {
            format!(
                "Relatório de Atividades ({} a {})",
                req.start_date, req.end_date
            )
        });

    let mut all_tags = BTreeSet::new();
    let mut all_apps = BTreeSet::new();
    let mut dates = Vec::new();
    for (date, _, tags, apps) in &notes {
        dates.push(date.clone());
        for t in tags {
            all_tags.insert(t.clone());
        }
        for a in apps {
            all_apps.insert(a.clone());
        }
    }

    let mut md = String::new();
    md.push_str(&format!("# {title}\n\n"));
    md.push_str(&format!(
        "- **Período:** {} a {}\n",
        req.start_date, req.end_date
    ));
    md.push_str(&format!("- **Dias registrados:** {}\n", notes.len()));
    if !all_tags.is_empty() {
        let joined = all_tags
            .iter()
            .map(|t| format!("#{t}"))
            .collect::<Vec<_>>()
            .join(", ");
        md.push_str(&format!("- **Tags:** {joined}\n"));
    }
    if !all_apps.is_empty() {
        let joined = all_apps.iter().cloned().collect::<Vec<_>>().join(", ");
        md.push_str(&format!("- **Aplicativos:** {joined}\n"));
    }
    md.push_str("\n---\n\n");

    if notes.is_empty() {
        md.push_str("_Nenhuma nota encontrada para os filtros selecionados._\n");
    } else if req.group_by == "tag" {
        let mut by_tag: BTreeMap<String, Vec<&(String, String, Vec<String>, Vec<String>)>> =
            BTreeMap::new();
        for note in &notes {
            if note.2.is_empty() {
                by_tag.entry("sem-tag".to_string()).or_default().push(note);
            } else {
                for tag in &note.2 {
                    if !req.tags.is_empty()
                        && !req
                            .tags
                            .iter()
                            .any(|t| t.trim().trim_start_matches('#').eq_ignore_ascii_case(tag))
                    {
                        continue;
                    }
                    by_tag.entry(tag.clone()).or_default().push(note);
                }
            }
        }
        for (tag, group_notes) in by_tag {
            md.push_str(&format!("## #{tag}\n\n"));
            for (date, content, _, _) in group_notes {
                md.push_str(&format!("### {date}\n\n"));
                md.push_str(content.trim());
                md.push_str("\n\n---\n\n");
            }
        }
    } else {
        for (date, content, tags, apps) in &notes {
            md.push_str(&format!("## {date}\n\n"));
            if !tags.is_empty() || !apps.is_empty() {
                let mut meta = Vec::new();
                if !tags.is_empty() {
                    meta.push(
                        tags.iter()
                            .map(|t| format!("`#{t}`"))
                            .collect::<Vec<_>>()
                            .join(" "),
                    );
                }
                if !apps.is_empty() {
                    meta.push(
                        apps.iter()
                            .map(|a| format!("`@{a}`"))
                            .collect::<Vec<_>>()
                            .join(" "),
                    );
                }
                md.push_str(&format!("> {}\n\n", meta.join(" · ")));
            }
            md.push_str(content.trim());
            md.push_str("\n\n---\n\n");
        }
    }

    let self_contained_markdown = expand_embeds_for_export(&md, vault_root);

    Ok(ReportResult {
        title,
        markdown: md,
        self_contained_markdown,
        total_days: notes.len(),
        dates,
        tags: all_tags.into_iter().collect(),
        apps: all_apps.into_iter().collect(),
    })
}

/// Expande `![nome](assets/...)` para:
/// - `data:image/...;base64,...` se for imagem (garantindo PDF/HTML 100% offline com prints embutidos)
/// - bloco cercado de código (```lang ... ```) se for arquivo de código referenciado
pub fn expand_embeds_for_export(markdown: &str, vault_root: &Path) -> String {
    static EMBED_RE: OnceLock<Regex> = OnceLock::new();
    let re = EMBED_RE.get_or_init(|| Regex::new(r"!\[([^\]]*)\]\((assets/[^)]+)\)").unwrap());

    re.replace_all(markdown, |caps: &regex::Captures| {
        let alt = &caps[1];
        let rel = &caps[2];
        let full = match resolve_asset_path(vault_root, rel) {
            Ok(p) => p,
            Err(_) => return caps[0].to_string(),
        };
        let ext = full.extension().and_then(|s| s.to_str()).unwrap_or("");
        let (kind, lang) = classify_extension(ext);
        match kind {
            EmbedKind::Image => {
                if let Ok(bytes) = fs::read(&full) {
                    let mime = match ext.to_lowercase().as_str() {
                        "jpg" | "jpeg" => "image/jpeg",
                        "webp" => "image/webp",
                        "gif" => "image/gif",
                        "svg" => "image/svg+xml",
                        _ => "image/png",
                    };
                    let b64 = BASE64.encode(bytes);
                    format!("![{alt}](data:{mime};base64,{b64})")
                } else {
                    caps[0].to_string()
                }
            }
            EmbedKind::Code => {
                if let Ok(code) = read_attachment_text(vault_root, rel) {
                    let lang_str = lang.unwrap_or_default();
                    format!("**Arquivo:** `{alt}`\n\n```{lang_str}\n{}\n```", code.trim_end())
                } else {
                    caps[0].to_string()
                }
            }
            EmbedKind::Link => caps[0].to_string(),
        }
    })
    .to_string()
}

/// Exporta o relatório em Markdown para um arquivo escolhido pelo usuário,
/// copiando os anexos referenciados para uma pasta `assets/` ao lado do arquivo exportado.
pub fn export_markdown_report(
    vault_root: &Path,
    markdown: &str,
    dest_file: &Path,
) -> Result<(), String> {
    if let Some(parent) = dest_file.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Falha ao criar pasta de destino: {e}"))?;

        static ASSET_RE: OnceLock<Regex> = OnceLock::new();
        let re = ASSET_RE.get_or_init(|| Regex::new(r"\((assets/[^)]+)\)").unwrap());
        for caps in re.captures_iter(markdown) {
            let rel = &caps[1];
            if let Ok(src) = resolve_asset_path(vault_root, rel) {
                if src.exists() {
                    let dst = parent.join(rel);
                    if let Some(dst_parent) = dst.parent() {
                        let _ = fs::create_dir_all(dst_parent);
                    }
                    let _ = fs::copy(&src, &dst);
                }
            }
        }
    }

    fs::write(dest_file, markdown).map_err(|e| format!("Falha ao salvar relatório Markdown: {e}"))
}
