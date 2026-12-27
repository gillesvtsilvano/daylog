use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use chrono::Local;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EmbedKind {
    Image,
    Code,
    Link,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentResult {
    pub file_name: String,
    pub relative_path: String,
    pub absolute_path: String,
    pub embed_kind: EmbedKind,
    pub language: Option<String>,
    pub markdown_snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultConfig {
    pub vault_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteStyleSnapshot {
    pub paper_style: String,
    pub paper_palette: String,
    pub tape_style: Option<String>,
    pub tape_color: String,
    pub tape_position: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub customized: Option<bool>,
}

pub fn note_styles_file_path(vault_root: &Path) -> PathBuf {
    vault_root.join(".daylog").join("note-styles.json")
}

pub fn read_note_styles(vault_root: &Path) -> Result<HashMap<String, NoteStyleSnapshot>, String> {
    let path = note_styles_file_path(vault_root);
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Falha ao ler estilos das notas: {e}"))?;
    let parsed = serde_json::from_str::<HashMap<String, NoteStyleSnapshot>>(&raw)
        .unwrap_or_default();
    Ok(parsed)
}

pub fn write_note_styles(
    vault_root: &Path,
    styles: &HashMap<String, NoteStyleSnapshot>,
) -> Result<(), String> {
    ensure_vault_dirs(vault_root)?;
    let path = note_styles_file_path(vault_root);
    let json = serde_json::to_string_pretty(styles)
        .map_err(|e| format!("Falha ao serializar estilos das notas: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Falha ao salvar estilos das notas: {e}"))
}

pub fn upsert_note_style(
    vault_root: &Path,
    date: &str,
    style: NoteStyleSnapshot,
    only_if_missing: bool,
) -> Result<(HashMap<String, NoteStyleSnapshot>, bool), String> {
    validate_date(date)?;
    let mut styles = read_note_styles(vault_root)?;
    if only_if_missing && styles.contains_key(date) {
        return Ok((styles, false));
    }
    let changed = styles.get(date) != Some(&style);
    if changed {
        styles.insert(date.to_string(), style);
        write_note_styles(vault_root, &styles)?;
    }
    Ok((styles, changed))
}

pub fn ensure_note_styles_map(
    vault_root: &Path,
    candidates: HashMap<String, NoteStyleSnapshot>,
) -> Result<(HashMap<String, NoteStyleSnapshot>, bool), String> {
    let mut styles = read_note_styles(vault_root)?;
    let mut changed = false;
    for (date, style) in candidates {
        if validate_date(&date).is_ok() && !styles.contains_key(&date) {
            styles.insert(date, style);
            changed = true;
        }
    }
    if changed {
        write_note_styles(vault_root, &styles)?;
    }
    Ok((styles, changed))
}

pub fn upsert_note_styles_map(
    vault_root: &Path,
    updates: HashMap<String, NoteStyleSnapshot>,
) -> Result<(HashMap<String, NoteStyleSnapshot>, bool), String> {
    let mut styles = read_note_styles(vault_root)?;
    let mut changed = false;
    for (date, style) in updates {
        if validate_date(&date).is_ok() && styles.get(&date) != Some(&style) {
            styles.insert(date, style);
            changed = true;
        }
    }
    if changed {
        write_note_styles(vault_root, &styles)?;
    }
    Ok((styles, changed))
}

pub fn replace_note_styles_map(
    vault_root: &Path,
    next: HashMap<String, NoteStyleSnapshot>,
) -> Result<(HashMap<String, NoteStyleSnapshot>, bool), String> {
    let existing = read_note_styles(vault_root)?;
    let mut sanitized = HashMap::new();
    for (date, style) in next {
        if validate_date(&date).is_ok() {
            sanitized.insert(date, style);
        }
    }
    let changed = existing != sanitized;
    if changed {
        write_note_styles(vault_root, &sanitized)?;
    }
    Ok((sanitized, changed))
}

pub fn remove_note_style(
    vault_root: &Path,
    date: &str,
) -> Result<(HashMap<String, NoteStyleSnapshot>, bool), String> {
    validate_date(date)?;
    let mut styles = read_note_styles(vault_root)?;
    let changed = styles.remove(date).is_some();
    if changed {
        write_note_styles(vault_root, &styles)?;
    }
    Ok((styles, changed))
}

pub fn default_vault_path() -> PathBuf {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Daylog")
}

pub fn ensure_vault_dirs(vault_root: &Path) -> Result<(), String> {
    fs::create_dir_all(vault_root.join("notes").join("assets"))
        .map_err(|e| format!("Falha ao criar pasta de notas/anexos: {e}"))?;
    fs::create_dir_all(vault_root.join(".daylog"))
        .map_err(|e| format!("Falha ao criar pasta .daylog: {e}"))?;
    Ok(())
}

pub fn note_file_path(vault_root: &Path, date: &str) -> Result<PathBuf, String> {
    validate_date(date)?;
    Ok(vault_root.join("notes").join(format!("{date}.md")))
}

pub fn note_assets_dir(vault_root: &Path, date: &str) -> Result<PathBuf, String> {
    validate_date(date)?;
    Ok(vault_root.join("notes").join("assets").join(date))
}

pub fn validate_date(date: &str) -> Result<(), String> {
    static DATE_RE: OnceLock<Regex> = OnceLock::new();
    let re = DATE_RE.get_or_init(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());
    if !re.is_match(date) {
        return Err(format!("Data inválida '{date}'. Esperado formato YYYY-MM-DD."));
    }
    Ok(())
}

pub fn read_note_file(vault_root: &Path, date: &str) -> Result<String, String> {
    let path = note_file_path(vault_root, date)?;
    if !path.exists() {
        return Ok(String::new());
    }
    fs::read_to_string(&path).map_err(|e| format!("Falha ao ler nota {date}: {e}"))
}

pub fn write_note_file(vault_root: &Path, date: &str, content: &str) -> Result<PathBuf, String> {
    ensure_vault_dirs(vault_root)?;
    let path = note_file_path(vault_root, date)?;
    fs::write(&path, content).map_err(|e| format!("Falha ao salvar nota {date}: {e}"))?;
    Ok(path)
}

pub fn delete_note_file(vault_root: &Path, date: &str) -> Result<(), String> {
    let path = note_file_path(vault_root, date)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Falha ao remover nota {date}: {e}"))?;
    }
    Ok(())
}

pub fn list_disk_note_dates(vault_root: &Path) -> Result<Vec<String>, String> {
    let notes_dir = vault_root.join("notes");
    if !notes_dir.exists() {
        return Ok(Vec::new());
    }
    let mut dates = Vec::new();
    let entries = fs::read_dir(&notes_dir)
        .map_err(|e| format!("Falha ao listar diretório de notas: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("md") {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                if validate_date(stem).is_ok() {
                    dates.push(stem.to_string());
                }
            }
        }
    }
    dates.sort_by(|a, b| b.cmp(a));
    Ok(dates)
}

pub fn classify_extension(ext: &str) -> (EmbedKind, Option<String>) {
    let lower = ext.to_lowercase();
    match lower.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif" => {
            (EmbedKind::Image, None)
        }
        "rs" => (EmbedKind::Code, Some("rust".into())),
        "ts" => (EmbedKind::Code, Some("typescript".into())),
        "tsx" => (EmbedKind::Code, Some("tsx".into())),
        "js" | "mjs" | "cjs" => (EmbedKind::Code, Some("javascript".into())),
        "jsx" => (EmbedKind::Code, Some("jsx".into())),
        "py" => (EmbedKind::Code, Some("python".into())),
        "go" => (EmbedKind::Code, Some("go".into())),
        "java" => (EmbedKind::Code, Some("java".into())),
        "kt" | "kts" => (EmbedKind::Code, Some("kotlin".into())),
        "swift" => (EmbedKind::Code, Some("swift".into())),
        "c" | "h" => (EmbedKind::Code, Some("c".into())),
        "cpp" | "cc" | "cxx" | "hpp" => (EmbedKind::Code, Some("cpp".into())),
        "cs" => (EmbedKind::Code, Some("csharp".into())),
        "rb" => (EmbedKind::Code, Some("ruby".into())),
        "php" => (EmbedKind::Code, Some("php".into())),
        "sh" | "bash" | "zsh" => (EmbedKind::Code, Some("bash".into())),
        "sql" => (EmbedKind::Code, Some("sql".into())),
        "json" => (EmbedKind::Code, Some("json".into())),
        "yaml" | "yml" => (EmbedKind::Code, Some("yaml".into())),
        "toml" => (EmbedKind::Code, Some("toml".into())),
        "xml" => (EmbedKind::Code, Some("xml".into())),
        "html" | "htm" => (EmbedKind::Code, Some("html".into())),
        "css" | "scss" => (EmbedKind::Code, Some("css".into())),
        "md" | "txt" | "log" | "env" | "ini" | "conf" => (EmbedKind::Code, Some("text".into())),
        "dockerfile" => (EmbedKind::Code, Some("dockerfile".into())),
        _ => (EmbedKind::Link, None),
    }
}

fn unique_dest_path(dir: &Path, original_name: &str) -> PathBuf {
    let sanitized: String = original_name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let candidate = dir.join(&sanitized);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(&sanitized);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("anexo");
    let ext = path.extension().and_then(|s| s.to_str());
    for i in 1..10000 {
        let name = match ext {
            Some(e) => format!("{stem}-{i}.{e}"),
            None => format!("{stem}-{i}"),
        };
        let p = dir.join(name);
        if !p.exists() {
            return p;
        }
    }
    dir.join(format!("{}-{sanitized}", Local::now().timestamp()))
}

pub fn copy_file_to_note_assets(
    vault_root: &Path,
    date: &str,
    source_path: &Path,
) -> Result<AttachmentResult, String> {
    if !source_path.exists() || !source_path.is_file() {
        return Err(format!("Arquivo não encontrado: {}", source_path.display()));
    }
    ensure_vault_dirs(vault_root)?;
    let assets_dir = note_assets_dir(vault_root, date)?;
    fs::create_dir_all(&assets_dir)
        .map_err(|e| format!("Falha ao criar pasta de anexos da nota: {e}"))?;

    let original_name = source_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("arquivo");
    let dest = unique_dest_path(&assets_dir, original_name);
    fs::copy(source_path, &dest).map_err(|e| format!("Falha ao copiar arquivo para anexos: {e}"))?;

    let final_name = dest
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(original_name)
        .to_string();
    let rel = format!("assets/{date}/{final_name}");
    let ext = dest.extension().and_then(|s| s.to_str()).unwrap_or("");
    let (embed_kind, language) = classify_extension(ext);

    let markdown_snippet = match embed_kind {
        EmbedKind::Image => format!("![{final_name}]({rel})"),
        EmbedKind::Code => format!("![{final_name}]({rel})"),
        EmbedKind::Link => format!("[@arquivo:{final_name}]({rel})"),
    };

    Ok(AttachmentResult {
        file_name: final_name,
        relative_path: rel,
        absolute_path: dest.to_string_lossy().to_string(),
        embed_kind,
        language,
        markdown_snippet,
    })
}

pub fn save_base64_image(
    vault_root: &Path,
    date: &str,
    base64_data: &str,
    ext: &str,
    prefix: &str,
) -> Result<AttachmentResult, String> {
    ensure_vault_dirs(vault_root)?;
    let assets_dir = note_assets_dir(vault_root, date)?;
    fs::create_dir_all(&assets_dir)
        .map_err(|e| format!("Falha ao criar pasta de anexos: {e}"))?;

    let cleaned = base64_data
        .split_once(",")
        .map(|(_, b)| b)
        .unwrap_or(base64_data)
        .trim();
    let bytes = BASE64
        .decode(cleaned)
        .map_err(|e| format!("Imagem base64 inválida: {e}"))?;

    let safe_ext = match ext.to_lowercase().as_str() {
        "jpg" | "jpeg" => "jpg",
        "webp" => "webp",
        "gif" => "gif",
        _ => "png",
    };
    let stamp = Local::now().format("%H%M%S");
    let raw_name = format!("{prefix}-{stamp}.{safe_ext}");
    let dest = unique_dest_path(&assets_dir, &raw_name);
    fs::write(&dest, bytes).map_err(|e| format!("Falha ao gravar imagem: {e}"))?;

    let final_name = dest
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&raw_name)
        .to_string();
    let rel = format!("assets/{date}/{final_name}");
    let markdown_snippet = format!("![{final_name}]({rel})");

    Ok(AttachmentResult {
        file_name: final_name,
        relative_path: rel,
        absolute_path: dest.to_string_lossy().to_string(),
        embed_kind: EmbedKind::Image,
        language: None,
        markdown_snippet,
    })
}

pub fn resolve_asset_path(vault_root: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let cleaned = relative_path.trim_start_matches("./");
    if cleaned.contains("..") {
        return Err("Caminho relativo inválido.".into());
    }
    let full = vault_root.join("notes").join(cleaned);
    Ok(full)
}

pub fn read_attachment_text(vault_root: &Path, relative_path: &str) -> Result<String, String> {
    let full = resolve_asset_path(vault_root, relative_path)?;
    if !full.exists() {
        return Err(format!("Anexo não encontrado: {relative_path}"));
    }
    let meta = fs::metadata(&full).map_err(|e| e.to_string())?;
    if meta.len() > 512 * 1024 {
        return Err("Arquivo muito grande para pré-visualização inline (>512 KB).".into());
    }
    fs::read_to_string(&full).map_err(|e| format!("Não foi possível ler arquivo como texto: {e}"))
}

/// Remove blocos cercados por ``` para evitar falsos positivos em tags/menções.
fn strip_fenced_code_blocks(content: &str) -> String {
    let mut out = String::with_capacity(content.len());
    let mut in_fence = false;
    for line in content.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            out.push('\n');
            continue;
        }
        if !in_fence {
            out.push_str(line);
        }
        out.push('\n');
    }
    out
}

pub fn extract_tags(content: &str) -> Vec<String> {
    static TAG_RE: OnceLock<Regex> = OnceLock::new();
    let re = TAG_RE.get_or_init(|| {
        Regex::new(r"(?:^|[\s(\[,;])#([\p{L}\p{N}_/-]{1,64})").unwrap()
    });
    let stripped = strip_fenced_code_blocks(content);
    let mut set = BTreeSet::new();
    for cap in re.captures_iter(&stripped) {
        if let Some(m) = cap.get(1) {
            let tag = m.as_str().trim_end_matches(|c: char| !c.is_alphanumeric() && c != '_' && c != '-');
            if !tag.is_empty() {
                set.insert(tag.to_lowercase());
            }
        }
    }
    set.into_iter().collect()
}

pub fn extract_app_mentions(content: &str) -> Vec<String> {
    static APP_BRACKET_RE: OnceLock<Regex> = OnceLock::new();
    static APP_SIMPLE_RE: OnceLock<Regex> = OnceLock::new();
    // Formatos suportados: `@app[Visual Studio Code]` ou `@app:Chrome`
    let re_bracket = APP_BRACKET_RE.get_or_init(|| Regex::new(r"@app\[([^\]]{1,80})\]").unwrap());
    let re_simple = APP_SIMPLE_RE
        .get_or_init(|| Regex::new(r"(?:^|[\s(\[,;])@app:([\p{L}\p{N}._-]{1,64})").unwrap());
    let stripped = strip_fenced_code_blocks(content);
    let mut set = BTreeSet::new();
    for cap in re_bracket.captures_iter(&stripped) {
        if let Some(m) = cap.get(1) {
            let name = m.as_str().trim();
            if !name.is_empty() {
                set.insert(name.to_string());
            }
        }
    }
    for cap in re_simple.captures_iter(&stripped) {
        if let Some(m) = cap.get(1) {
            let name = m.as_str().trim();
            if !name.is_empty() {
                set.insert(name.to_string());
            }
        }
    }
    set.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_tags_ignoring_headings_and_code() {
        let md = r##"
# Título do dia
Trabalhei no relatório #homeoffice e #Relatorio-Mensal.
```python
# isso_nao_e_tag
x = "#tambem_nao"
```
Link https://example.com/#ancora não deve virar tag.
Finalizei #bugfix/auth!
"##;
        let tags = extract_tags(md);
        assert_eq!(tags, vec!["bugfix/auth", "homeoffice", "relatorio-mensal"]);
    }

    #[test]
    fn extracts_app_mentions() {
        let md = "Usei @app[Visual Studio Code] e @app:Slack para alinhar.\n```\n@app[Ignorado]\n```";
        let apps = extract_app_mentions(md);
        assert_eq!(apps, vec!["Slack", "Visual Studio Code"]);
    }

    #[test]
    fn copies_code_file_as_embeddable_code() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("hello.py");
        fs::write(&src, "print('oi')\n").unwrap();

        let vault = tmp.path().join("vault");
        let res = copy_file_to_note_assets(&vault, "2026-12-24", &src).unwrap();
        assert_eq!(res.embed_kind, EmbedKind::Code);
        assert_eq!(res.language.as_deref(), Some("python"));
        assert!(Path::new(&res.absolute_path).exists());
        assert_eq!(res.relative_path, "assets/2026-12-24/hello.py");
    }

    #[test]
    fn persists_note_styles_without_overwriting_existing_notes() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");

        let original = NoteStyleSnapshot {
            paper_style: "spiral-top".into(),
            paper_palette: "stationery".into(),
            tape_style: Some("polka-mint".into()),
            tape_color: "auto".into(),
            tape_position: "center".into(),
            customized: Some(true),
        };
        let replacement = NoteStyleSnapshot {
            paper_style: "curled".into(),
            paper_palette: "rose".into(),
            tape_style: Some("stamp".into()),
            tape_color: "pink".into(),
            tape_position: "left".into(),
            customized: Some(true),
        };

        let (styles, changed) = upsert_note_style(&vault, "2026-12-24", original.clone(), true).unwrap();
        assert!(changed);
        assert_eq!(styles.get("2026-12-24"), Some(&original));

        // only_if_missing = true preserves original creation style
        let (styles, changed) = upsert_note_style(&vault, "2026-12-24", replacement.clone(), true).unwrap();
        assert!(!changed);
        assert_eq!(styles.get("2026-12-24"), Some(&original));

        // ensure_note_styles_map only adds missing dates
        let mut batch = HashMap::new();
        batch.insert("2026-12-24".into(), replacement.clone());
        batch.insert("2026-12-26".into(), replacement.clone());
        let (styles, changed) = ensure_note_styles_map(&vault, batch).unwrap();
        assert!(changed);
        assert_eq!(styles.get("2026-12-24"), Some(&original));
        assert_eq!(styles.get("2026-12-26"), Some(&replacement));

        // replace_note_styles_map replaces the full map and removes omitted entries
        let mut only_custom = HashMap::new();
        only_custom.insert("2026-12-26".into(), replacement.clone());
        let (styles, changed) = replace_note_styles_map(&vault, only_custom).unwrap();
        assert!(changed);
        assert!(!styles.contains_key("2026-12-24"));
        assert_eq!(styles.get("2026-12-26"), Some(&replacement));

        // remove_note_style clears deleted note so a future note on that date gets the default style
        let (styles, changed) = remove_note_style(&vault, "2026-12-26").unwrap();
        assert!(changed);
        assert!(!styles.contains_key("2026-12-26"));
    }
}
