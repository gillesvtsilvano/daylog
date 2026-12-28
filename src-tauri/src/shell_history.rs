use chrono::{Local, NaiveDate, TimeZone};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const MAX_UNTIMESTAMPED_PER_SOURCE: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ShellKind {
    Zsh,
    Fish,
    Bash,
    PowerShell,
    Cmd,
}

impl ShellKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ShellKind::Zsh => "zsh",
            ShellKind::Fish => "fish",
            ShellKind::Bash => "bash",
            ShellKind::PowerShell => "powershell",
            ShellKind::Cmd => "cmd",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ShellKind::Zsh => "Zsh",
            ShellKind::Fish => "Fish",
            ShellKind::Bash => "Bash",
            ShellKind::PowerShell => "PowerShell",
            ShellKind::Cmd => "CMD",
        }
    }

    pub fn all() -> &'static [ShellKind] {
        &[
            ShellKind::Zsh,
            ShellKind::Fish,
            ShellKind::Bash,
            ShellKind::PowerShell,
            ShellKind::Cmd,
        ]
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShellOption {
    pub name: String,
    pub label: String,
    pub is_default: bool,
    pub detected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShellHistoryEntry {
    pub id: String,
    pub shell: String,
    pub command: String,
    pub timestamp: Option<i64>,
    pub time_label: Option<String>,
    pub sensitive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShellSourceInfo {
    pub shell: String,
    pub path: Option<String>,
    pub detected: bool,
    pub has_timestamps: bool,
    pub matched_count: usize,
    pub untimestamped_count: usize,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellHistoryResponse {
    pub date: String,
    pub os: String,
    pub default_shell: String,
    pub requested_shell: String,
    pub entries: Vec<ShellHistoryEntry>,
    pub untimestamped_entries: Vec<ShellHistoryEntry>,
    pub sources: Vec<ShellSourceInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RawCommand {
    command: String,
    timestamp: Option<i64>,
}

#[derive(Debug, Clone, Default)]
struct ParsedHistory {
    commands: Vec<RawCommand>,
    has_timestamps: bool,
}

pub fn current_os_name() -> &'static str {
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
        std::env::consts::OS
    }
}

/// Normaliza o nome ou caminho completo de um executável de shell para um `ShellKind` suportado.
pub fn normalize_shell_name(raw: &str) -> Option<ShellKind> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Extrai o último segmento tanto para separadores `/` quanto `\`
    let base = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(trimmed)
        .trim_start_matches('-')
        .to_lowercase();
    let stem = base.strip_suffix(".exe").unwrap_or(&base);
    match stem {
        "zsh" => Some(ShellKind::Zsh),
        "fish" => Some(ShellKind::Fish),
        "bash" => Some(ShellKind::Bash),
        "pwsh" | "powershell" => Some(ShellKind::PowerShell),
        "cmd" => Some(ShellKind::Cmd),
        _ => None,
    }
}

#[cfg(unix)]
fn detect_unix_passwd_shell() -> Option<ShellKind> {
    let user = std::env::var("USER")
        .or_else(|_| std::env::var("LOGNAME"))
        .ok()?;
    let passwd = fs::read_to_string("/etc/passwd").ok()?;
    for line in passwd.lines() {
        let mut parts = line.split(':');
        let name = parts.next()?;
        if name == user {
            if let Some(shell_path) = line.rsplit(':').next() {
                if let Some(kind) = normalize_shell_name(shell_path) {
                    return Some(kind);
                }
            }
        }
    }
    None
}

/// Detecta o shell padrão do usuário de acordo com o sistema operacional.
pub fn detect_default_shell() -> ShellKind {
    if let Ok(env_shell) = std::env::var("SHELL") {
        if let Some(kind) = normalize_shell_name(&env_shell) {
            return kind;
        }
    }

    #[cfg(unix)]
    {
        if let Some(kind) = detect_unix_passwd_shell() {
            return kind;
        }
        #[cfg(target_os = "macos")]
        {
            return ShellKind::Zsh;
        }
        #[cfg(not(target_os = "macos"))]
        {
            return ShellKind::Bash;
        }
    }

    #[cfg(target_os = "windows")]
    {
        if !discover_paths_for_shell(ShellKind::PowerShell).is_empty() {
            return ShellKind::PowerShell;
        }
        if let Ok(comspec) = std::env::var("COMSPEC") {
            if let Some(kind) = normalize_shell_name(&comspec) {
                return kind;
            }
        }
        return ShellKind::PowerShell;
    }

    #[cfg(not(any(unix, target_os = "windows")))]
    {
        ShellKind::Bash
    }
}

fn push_if_exists_unique(
    out: &mut Vec<PathBuf>,
    seen: &mut HashSet<PathBuf>,
    candidate: PathBuf,
) {
    if !candidate.is_file() {
        return;
    }
    let key = fs::canonicalize(&candidate).unwrap_or_else(|_| candidate.clone());
    if seen.insert(key) {
        out.push(candidate);
    }
}

fn histfile_matches_shell(path: &Path, shell: ShellKind) -> bool {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    match shell {
        ShellKind::Zsh => name.contains("zsh") || name.contains("zhist"),
        ShellKind::Bash => name.contains("bash"),
        ShellKind::Fish => name.contains("fish"),
        ShellKind::PowerShell => name.contains("consolehost") || name.contains("powershell"),
        ShellKind::Cmd => name.contains("clink"),
    }
}

/// Descobre os arquivos de histórico existentes para um shell específico no SO atual.
pub fn discover_paths_for_shell(shell: ShellKind) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let mut seen = HashSet::new();
    let home = dirs::home_dir();

    // Respeita $HISTFILE quando configurado explicitamente para o shell consultado
    if let Ok(histfile) = std::env::var("HISTFILE") {
        let trimmed = histfile.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if histfile_matches_shell(&p, shell) {
                push_if_exists_unique(&mut paths, &mut seen, p);
            }
        }
    }

    match shell {
        ShellKind::Zsh => {
            if let Ok(zdotdir) = std::env::var("ZDOTDIR") {
                if !zdotdir.trim().is_empty() {
                    let zd = PathBuf::from(zdotdir.trim());
                    push_if_exists_unique(&mut paths, &mut seen, zd.join(".zsh_history"));
                    push_if_exists_unique(&mut paths, &mut seen, zd.join(".zhistory"));
                }
            }
            if let Some(ref h) = home {
                push_if_exists_unique(&mut paths, &mut seen, h.join(".zsh_history"));
                push_if_exists_unique(&mut paths, &mut seen, h.join(".zhistory"));
            }
        }
        ShellKind::Fish => {
            if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
                if !xdg.trim().is_empty() {
                    push_if_exists_unique(
                        &mut paths,
                        &mut seen,
                        PathBuf::from(xdg.trim()).join("fish").join("fish_history"),
                    );
                }
            }
            if let Some(ref h) = home {
                push_if_exists_unique(
                    &mut paths,
                    &mut seen,
                    h.join(".local").join("share").join("fish").join("fish_history"),
                );
            }
        }
        ShellKind::Bash => {
            if let Some(ref h) = home {
                push_if_exists_unique(&mut paths, &mut seen, h.join(".bash_history"));
            }
        }
        ShellKind::PowerShell => {
            #[cfg(target_os = "windows")]
            {
                if let Ok(appdata) = std::env::var("APPDATA") {
                    let ps_dir = PathBuf::from(appdata)
                        .join("Microsoft")
                        .join("Windows")
                        .join("PowerShell")
                        .join("PSReadLine");
                    push_if_exists_unique(
                        &mut paths,
                        &mut seen,
                        ps_dir.join("ConsoleHost_history.txt"),
                    );
                    push_if_exists_unique(
                        &mut paths,
                        &mut seen,
                        ps_dir.join("Visual Studio Code Host_history.txt"),
                    );
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
                    if !xdg.trim().is_empty() {
                        let ps_dir = PathBuf::from(xdg.trim())
                            .join("powershell")
                            .join("PSReadLine");
                        push_if_exists_unique(
                            &mut paths,
                            &mut seen,
                            ps_dir.join("ConsoleHost_history.txt"),
                        );
                        push_if_exists_unique(
                            &mut paths,
                            &mut seen,
                            ps_dir.join("Visual Studio Code Host_history.txt"),
                        );
                    }
                }
                if let Some(ref h) = home {
                    let ps_dir = h
                        .join(".local")
                        .join("share")
                        .join("powershell")
                        .join("PSReadLine");
                    push_if_exists_unique(
                        &mut paths,
                        &mut seen,
                        ps_dir.join("ConsoleHost_history.txt"),
                    );
                    push_if_exists_unique(
                        &mut paths,
                        &mut seen,
                        ps_dir.join("Visual Studio Code Host_history.txt"),
                    );
                }
            }
        }
        ShellKind::Cmd => {
            #[cfg(target_os = "windows")]
            {
                if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
                    push_if_exists_unique(
                        &mut paths,
                        &mut seen,
                        PathBuf::from(local_app).join("clink").join("clink_history"),
                    );
                }
                if let Ok(appdata) = std::env::var("APPDATA") {
                    push_if_exists_unique(
                        &mut paths,
                        &mut seen,
                        PathBuf::from(appdata).join("clink").join("clink_history"),
                    );
                }
                if let Some(ref h) = home {
                    push_if_exists_unique(&mut paths, &mut seen, h.join(".clink_history"));
                }
            }
        }
    }

    paths
}

/// Lista os shells suportados ordenados com o shell padrão primeiro e os detectados em seguida.
pub fn list_available_shells() -> Vec<ShellOption> {
    let default_shell = detect_default_shell();
    let mut options: Vec<ShellOption> = ShellKind::all()
        .iter()
        .map(|&kind| ShellOption {
            name: kind.as_str().to_string(),
            label: kind.label().to_string(),
            is_default: kind == default_shell,
            detected: !discover_paths_for_shell(kind).is_empty(),
        })
        .collect();

    options.sort_by(|a, b| {
        b.is_default
            .cmp(&a.is_default)
            .then_with(|| b.detected.cmp(&a.detected))
    });
    options
}

/// Decodifica a metaficação do Zsh (`0x83` seguido de `byte ^ 0x20`) para restaurar UTF-8 fielmente.
pub fn unmetafy_zsh(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == 0x83 && i + 1 < bytes.len() {
            out.push(bytes[i + 1] ^ 0x20);
            i += 2;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    out
}

fn parse_zsh_extended_header(line: &str) -> Option<(i64, &str)> {
    let rest = line.strip_prefix(": ")?;
    let semi_idx = rest.find(';')?;
    let meta = &rest[..semi_idx];
    let cmd = &rest[semi_idx + 1..];
    let colon_idx = meta.find(':')?;
    let ts_str = meta[..colon_idx].trim();
    let dur_str = meta[colon_idx + 1..].trim();
    if ts_str.is_empty() || dur_str.is_empty() || !dur_str.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let ts = ts_str.parse::<i64>().ok()?;
    Some((ts, cmd))
}

fn parse_zsh_history(raw_bytes: &[u8]) -> ParsedHistory {
    let decoded = unmetafy_zsh(raw_bytes);
    let text = String::from_utf8_lossy(&decoded);

    let mut commands = Vec::new();
    let mut has_timestamps = false;
    let mut current: Option<RawCommand> = None;
    let mut expecting_continuation = false;

    for raw_line in text.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);

        if expecting_continuation {
            if let Some(ref mut cur) = current {
                if let Some(stripped) = line.strip_suffix('\\') {
                    cur.command.push('\n');
                    cur.command.push_str(stripped);
                    expecting_continuation = true;
                } else {
                    cur.command.push('\n');
                    cur.command.push_str(line);
                    expecting_continuation = false;
                }
                continue;
            }
            expecting_continuation = false;
        }

        if let Some((ts, cmd_part)) = parse_zsh_extended_header(line) {
            if let Some(prev) = current.take() {
                if !prev.command.trim().is_empty() {
                    commands.push(prev);
                }
            }
            has_timestamps = true;
            if let Some(stripped) = cmd_part.strip_suffix('\\') {
                current = Some(RawCommand {
                    command: stripped.to_string(),
                    timestamp: Some(ts),
                });
                expecting_continuation = true;
            } else {
                current = Some(RawCommand {
                    command: cmd_part.to_string(),
                    timestamp: Some(ts),
                });
            }
        } else if !line.trim().is_empty() {
            if let Some(prev) = current.take() {
                if !prev.command.trim().is_empty() {
                    commands.push(prev);
                }
            }
            if let Some(stripped) = line.strip_suffix('\\') {
                current = Some(RawCommand {
                    command: stripped.to_string(),
                    timestamp: None,
                });
                expecting_continuation = true;
            } else {
                current = Some(RawCommand {
                    command: line.to_string(),
                    timestamp: None,
                });
            }
        }
    }

    if let Some(prev) = current.take() {
        if !prev.command.trim().is_empty() {
            commands.push(prev);
        }
    }

    ParsedHistory {
        commands,
        has_timestamps,
    }
}

fn unescape_fish_cmd(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn parse_fish_history(text: &str) -> ParsedHistory {
    let mut commands = Vec::new();
    let mut has_timestamps = false;
    let mut pending_cmd: Option<String> = None;
    let mut pending_ts: Option<i64> = None;

    let flush = |cmd: &mut Option<String>,
                 ts: &mut Option<i64>,
                 out: &mut Vec<RawCommand>,
                 has_ts: &mut bool| {
        if let Some(c) = cmd.take() {
            let t = ts.take();
            if t.is_some() {
                *has_ts = true;
            }
            if !c.trim().is_empty() {
                out.push(RawCommand {
                    command: c,
                    timestamp: t,
                });
            }
        } else {
            *ts = None;
        }
    };

    for raw_line in text.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if let Some(cmd_raw) = line.strip_prefix("- cmd: ") {
            flush(&mut pending_cmd, &mut pending_ts, &mut commands, &mut has_timestamps);
            pending_cmd = Some(unescape_fish_cmd(cmd_raw));
        } else if let Some(when_raw) = line.trim_start().strip_prefix("when: ") {
            if let Ok(ts) = when_raw.trim().parse::<i64>() {
                pending_ts = Some(ts);
            }
        }
    }
    flush(&mut pending_cmd, &mut pending_ts, &mut commands, &mut has_timestamps);

    ParsedHistory {
        commands,
        has_timestamps,
    }
}

fn parse_unix_hash_timestamp(line: &str) -> Option<i64> {
    let rest = line.strip_prefix('#')?;
    if rest.len() >= 9 && rest.len() <= 12 && rest.chars().all(|c| c.is_ascii_digit()) {
        rest.parse::<i64>().ok()
    } else {
        None
    }
}

fn parse_hash_timestamped_history(text: &str) -> ParsedHistory {
    let mut commands = Vec::new();
    let mut has_timestamps = false;
    let mut pending_ts: Option<i64> = None;
    let mut current_cmd_lines: Vec<String> = Vec::new();

    let flush = |ts: &mut Option<i64>,
                 lines: &mut Vec<String>,
                 out: &mut Vec<RawCommand>,
                 has_ts: &mut bool| {
        if !lines.is_empty() {
            let joined = lines.join("\n");
            let t = ts.take();
            if t.is_some() {
                *has_ts = true;
            }
            if !joined.trim().is_empty() {
                out.push(RawCommand {
                    command: joined,
                    timestamp: t,
                });
            }
            lines.clear();
        }
    };

    // Primeiro verifica se o arquivo contém timestamps `#<unix_ts>`
    let file_uses_timestamps = text
        .lines()
        .any(|l| parse_unix_hash_timestamp(l.strip_suffix('\r').unwrap_or(l)).is_some());

    if !file_uses_timestamps {
        for raw_line in text.lines() {
            let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
            if !line.trim().is_empty() {
                commands.push(RawCommand {
                    command: line.to_string(),
                    timestamp: None,
                });
            }
        }
        return ParsedHistory {
            commands,
            has_timestamps: false,
        };
    }

    for raw_line in text.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if let Some(ts) = parse_unix_hash_timestamp(line) {
            flush(&mut pending_ts, &mut current_cmd_lines, &mut commands, &mut has_timestamps);
            pending_ts = Some(ts);
        } else {
            current_cmd_lines.push(line.to_string());
        }
    }
    flush(&mut pending_ts, &mut current_cmd_lines, &mut commands, &mut has_timestamps);

    ParsedHistory {
        commands,
        has_timestamps,
    }
}

fn parse_powershell_history(text: &str) -> ParsedHistory {
    let mut commands = Vec::new();
    let mut current = String::new();
    let mut continuing = false;

    for raw_line in text.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if continuing {
            current.push('\n');
            if let Some(stripped) = line.strip_suffix('`') {
                current.push_str(stripped);
                continuing = true;
            } else {
                current.push_str(line);
                continuing = false;
                if !current.trim().is_empty() {
                    commands.push(RawCommand {
                        command: std::mem::take(&mut current),
                        timestamp: None,
                    });
                } else {
                    current.clear();
                }
            }
        } else if let Some(stripped) = line.strip_suffix('`') {
            current.push_str(stripped);
            continuing = true;
        } else if !line.trim().is_empty() {
            commands.push(RawCommand {
                command: line.to_string(),
                timestamp: None,
            });
        }
    }

    if !current.trim().is_empty() {
        commands.push(RawCommand {
            command: current,
            timestamp: None,
        });
    }

    ParsedHistory {
        commands,
        has_timestamps: false,
    }
}

/// Detecta heurísticas comuns de segredos/credenciais em comandos de terminal.
pub fn is_potentially_sensitive(command: &str) -> bool {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    let patterns = PATTERNS.get_or_init(|| {
        [
            r#"(?i)(?:^|[\s'"(\[;,_-])(?:api[_-]?key|secret|token|password|passwd|pwd|private[_-]?key|access[_-]?key|client[_-]?secret)\s*[:=]\s*[^\s'"]+"#,
            r#"(?i)(?:^|[\s'"(\[;,_-])(?:api[_-]?key|secret|token|password|passwd|pwd|private[_-]?key|access[_-]?key|client[_-]?secret)\s*[:=]\s*['"][^'"]+['"]"#,
            r"(?i)authorization\s*:\s*(?:bearer|basic)\s+\S+",
            r"\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\b",
            r"https?://[^/\s:@]+:[^/\s@]+@",
        ]
        .iter()
        .filter_map(|p| Regex::new(p).ok())
        .collect()
    });

    patterns.iter().any(|re| re.is_match(command))
}

fn missing_source_note(shell: ShellKind) -> String {
    match shell {
        ShellKind::Zsh => {
            "Arquivo de histórico do Zsh (~/.zsh_history) não encontrado neste computador.".into()
        }
        ShellKind::Fish => {
            "Arquivo de histórico do Fish (~/.local/share/fish/fish_history) não encontrado.".into()
        }
        ShellKind::Bash => {
            "Arquivo de histórico do Bash (~/.bash_history) não encontrado.".into()
        }
        ShellKind::PowerShell => {
            "Histórico do PowerShell (PSReadLine ConsoleHost_history.txt) não encontrado.".into()
        }
        ShellKind::Cmd => {
            #[cfg(target_os = "windows")]
            {
                "O CMD nativo do Windows mantém histórico apenas em memória por sessão. Para histórico persistente em disco, instale o Clink ou utilize PowerShell/Bash/Zsh.".into()
            }
            #[cfg(not(target_os = "windows"))]
            {
                "O shell CMD está disponível apenas no Windows.".into()
            }
        }
    }
}

fn untimestamped_source_note(shell: ShellKind) -> String {
    match shell {
        ShellKind::Zsh => "Histórico do Zsh sem timestamps. Adicione `setopt EXTENDED_HISTORY` e `setopt INC_APPEND_HISTORY` no ~/.zshrc para filtrar por data.".into(),
        ShellKind::Bash => "Histórico do Bash sem timestamps. Adicione `export HISTTIMEFORMAT=\"%F %T \"` no ~/.bashrc para gravar a data de cada comando.".into(),
        ShellKind::PowerShell => "O PowerShell (PSReadLine) não grava data/hora por comando nativamente. Use \"Mostrar recentes sem data\" para importar do histórico recente.".into(),
        ShellKind::Cmd => "Histórico do CMD (Clink) sem timestamps. Ative `clink set history.time_stamp true` ou use \"Mostrar recentes sem data\".".into(),
        ShellKind::Fish => "Histórico do Fish sem timestamps detectados.".into(),
    }
}

fn parse_file_for_shell(shell: ShellKind, path: &Path) -> Result<ParsedHistory, String> {
    let raw = fs::read(path)
        .map_err(|e| format!("Falha ao ler histórico {}: {e}", path.to_string_lossy()))?;
    match shell {
        ShellKind::Zsh => Ok(parse_zsh_history(&raw)),
        ShellKind::Fish => Ok(parse_fish_history(&String::from_utf8_lossy(&raw))),
        ShellKind::Bash => Ok(parse_hash_timestamped_history(&String::from_utf8_lossy(&raw))),
        ShellKind::PowerShell => Ok(parse_powershell_history(&String::from_utf8_lossy(&raw))),
        ShellKind::Cmd => Ok(parse_hash_timestamped_history(&String::from_utf8_lossy(&raw))),
    }
}

fn filter_parsed_for_date(
    shell: ShellKind,
    parsed: &ParsedHistory,
    target_date: NaiveDate,
    id_counter: &mut usize,
) -> (Vec<ShellHistoryEntry>, Vec<ShellHistoryEntry>) {
    let mut matched = Vec::new();
    let mut untimestamped = Vec::new();

    for raw in &parsed.commands {
        if let Some(ts) = raw.timestamp {
            if let Some(dt) = Local.timestamp_opt(ts, 0).single() {
                if dt.date_naive() == target_date {
                    let id = format!("{}-{}", shell.as_str(), *id_counter);
                    *id_counter += 1;
                    matched.push(ShellHistoryEntry {
                        id,
                        shell: shell.as_str().to_string(),
                        command: raw.command.clone(),
                        timestamp: Some(ts),
                        time_label: Some(dt.format("%H:%M:%S").to_string()),
                        sensitive: is_potentially_sensitive(&raw.command),
                    });
                }
            }
        } else {
            untimestamped.push(raw.command.clone());
        }
    }

    let start_idx = untimestamped.len().saturating_sub(MAX_UNTIMESTAMPED_PER_SOURCE);
    let recent_untimestamped: Vec<ShellHistoryEntry> = untimestamped[start_idx..]
        .iter()
        .map(|cmd| {
            let id = format!("{}-u-{}", shell.as_str(), *id_counter);
            *id_counter += 1;
            ShellHistoryEntry {
                id,
                shell: shell.as_str().to_string(),
                command: cmd.clone(),
                timestamp: None,
                time_label: None,
                sensitive: is_potentially_sensitive(cmd),
            }
        })
        .collect();

    (matched, recent_untimestamped)
}

/// Lê o histórico de comandos filtrando pela data local (`YYYY-MM-DD`) e shell solicitado.
/// Quando `shell` é `None` ou vazio, utiliza automaticamente o shell padrão do usuário.
pub fn read_shell_history_for_date(
    date: &str,
    shell: Option<&str>,
) -> Result<ShellHistoryResponse, String> {
    let target_date = NaiveDate::parse_from_str(date.trim(), "%Y-%m-%d")
        .map_err(|_| format!("Data inválida '{date}'. Use o formato YYYY-MM-DD."))?;

    let default_shell = detect_default_shell();
    let trimmed_shell = shell.map(str::trim).filter(|s| !s.is_empty());

    let (requested_label, target_shells): (String, Vec<ShellKind>) = match trimmed_shell {
        None => (default_shell.as_str().to_string(), vec![default_shell]),
        Some(s) if s.eq_ignore_ascii_case("all") => ("all".to_string(), ShellKind::all().to_vec()),
        Some(s) => match normalize_shell_name(s) {
            Some(kind) => (kind.as_str().to_string(), vec![kind]),
            None => {
                return Err(format!(
                    "Shell não suportado: '{s}'. Use zsh, fish, bash, powershell, cmd ou all."
                ));
            }
        },
    };

    let mut all_entries = Vec::new();
    let mut all_untimestamped = Vec::new();
    let mut sources = Vec::new();
    let mut id_counter = 0usize;

    for kind in target_shells {
        let paths = discover_paths_for_shell(kind);
        if paths.is_empty() {
            sources.push(ShellSourceInfo {
                shell: kind.as_str().to_string(),
                path: None,
                detected: false,
                has_timestamps: false,
                matched_count: 0,
                untimestamped_count: 0,
                note: Some(missing_source_note(kind)),
            });
            continue;
        }

        for path in paths {
            match parse_file_for_shell(kind, &path) {
                Ok(parsed) => {
                    let (matched, untimestamped) =
                        filter_parsed_for_date(kind, &parsed, target_date, &mut id_counter);
                    let matched_count = matched.len();
                    let untimestamped_count = untimestamped.len();
                    let note = if !parsed.has_timestamps {
                        Some(untimestamped_source_note(kind))
                    } else {
                        None
                    };
                    all_entries.extend(matched);
                    all_untimestamped.extend(untimestamped);
                    sources.push(ShellSourceInfo {
                        shell: kind.as_str().to_string(),
                        path: Some(path.to_string_lossy().to_string()),
                        detected: true,
                        has_timestamps: parsed.has_timestamps,
                        matched_count,
                        untimestamped_count,
                        note,
                    });
                }
                Err(err) => {
                    sources.push(ShellSourceInfo {
                        shell: kind.as_str().to_string(),
                        path: Some(path.to_string_lossy().to_string()),
                        detected: true,
                        has_timestamps: false,
                        matched_count: 0,
                        untimestamped_count: 0,
                        note: Some(err),
                    });
                }
            }
        }
    }

    all_entries.sort_by_key(|e| e.timestamp.unwrap_or(0));

    Ok(ShellHistoryResponse {
        date: target_date.format("%Y-%m-%d").to_string(),
        os: current_os_name().to_string(),
        default_shell: default_shell.as_str().to_string(),
        requested_shell: requested_label,
        entries: all_entries,
        untimestamped_entries: all_untimestamped,
        sources,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn local_ts(year: i32, month: u32, day: u32, hour: u32, min: u32, sec: u32) -> i64 {
        Local
            .with_ymd_and_hms(year, month, day, hour, min, sec)
            .single()
            .expect("valid local datetime")
            .timestamp()
    }

    #[test]
    fn normalizes_shell_paths_and_names_cross_platform() {
        assert_eq!(normalize_shell_name("/bin/zsh"), Some(ShellKind::Zsh));
        assert_eq!(normalize_shell_name("-zsh"), Some(ShellKind::Zsh));
        assert_eq!(
            normalize_shell_name("/opt/homebrew/bin/fish"),
            Some(ShellKind::Fish)
        );
        assert_eq!(normalize_shell_name("/usr/bin/bash"), Some(ShellKind::Bash));
        assert_eq!(
            normalize_shell_name(r"C:\Program Files\PowerShell\7\pwsh.exe"),
            Some(ShellKind::PowerShell)
        );
        assert_eq!(
            normalize_shell_name(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"),
            Some(ShellKind::PowerShell)
        );
        assert_eq!(
            normalize_shell_name(r"C:\Windows\System32\cmd.exe"),
            Some(ShellKind::Cmd)
        );
        assert_eq!(normalize_shell_name("unknown_shell"), None);
    }

    #[test]
    fn unmetafies_zsh_utf8_characters() {
        // "ação" em UTF-8: a(0x61), ç(0xC3 0xA7), ã(0xC3 0xA3), o(0x6F)
        // Zsh metafica bytes 0x83..0xA2 ou similares; simulamos 0xA3 metaficado como 0x83 (0xA3 ^ 0x20 = 0x83)
        let metafied = vec![b'a', 0xC3, 0xA7, 0xC3, 0x83, 0xA3 ^ 0x20, b'o'];
        let decoded = unmetafy_zsh(&metafied);
        assert_eq!(String::from_utf8(decoded).unwrap(), "ação");
    }

    #[test]
    fn parses_zsh_extended_multiline_and_filters_by_local_date() {
        let ts_prev = local_ts(2026, 12, 26, 23, 59, 0);
        let ts_day1 = local_ts(2026, 12, 27, 9, 15, 30);
        let ts_day2 = local_ts(2026, 12, 27, 14, 42, 5);
        let ts_next = local_ts(2026, 12, 28, 0, 1, 0);

        let content = format!(
            ": {ts_prev}:0;git status\n\
             : {ts_day1}:2;echo \"linha 1\" \\\n\
             && echo \"linha 2\"\n\
             : {ts_day2}:0;cargo test\n\
             : {ts_next}:0;npm run build\n"
        );

        let parsed = parse_zsh_history(content.as_bytes());
        assert!(parsed.has_timestamps);
        assert_eq!(parsed.commands.len(), 4);
        assert_eq!(parsed.commands[1].command, "echo \"linha 1\" \n&& echo \"linha 2\"");

        let target = NaiveDate::from_ymd_opt(2026, 12, 27).unwrap();
        let mut id = 0;
        let (matched, untimestamped) =
            filter_parsed_for_date(ShellKind::Zsh, &parsed, target, &mut id);
        assert!(untimestamped.is_empty());
        assert_eq!(matched.len(), 2);
        assert_eq!(matched[0].time_label.as_deref(), Some("09:15:30"));
        assert_eq!(matched[1].command, "cargo test");
        assert_eq!(matched[1].time_label.as_deref(), Some("14:42:05"));
    }

    #[test]
    fn parses_fish_history_with_escapes() {
        let ts = local_ts(2026, 12, 27, 10, 0, 0);
        let content = format!(
            "- cmd: echo \"oi\"\\nprintf 'a\\\\b'\n  when: {ts}\n- cmd: ls -la\n  when: {}\n",
            local_ts(2026, 12, 26, 18, 0, 0)
        );
        let parsed = parse_fish_history(&content);
        assert!(parsed.has_timestamps);
        assert_eq!(parsed.commands.len(), 2);
        assert_eq!(parsed.commands[0].command, "echo \"oi\"\nprintf 'a\\b'");

        let target = NaiveDate::from_ymd_opt(2026, 12, 27).unwrap();
        let mut id = 0;
        let (matched, _) = filter_parsed_for_date(ShellKind::Fish, &parsed, target, &mut id);
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0].time_label.as_deref(), Some("10:00:00"));
    }

    #[test]
    fn parses_bash_and_clink_with_and_without_timestamps() {
        let ts1 = local_ts(2026, 12, 27, 11, 20, 0);
        let ts2 = local_ts(2026, 12, 27, 11, 25, 0);
        let with_ts = format!("#{ts1}\ngit pull\n#{ts2}\necho a\necho b\n");
        let parsed = parse_hash_timestamped_history(&with_ts);
        assert!(parsed.has_timestamps);
        assert_eq!(parsed.commands.len(), 2);
        assert_eq!(parsed.commands[0].command, "git pull");
        assert_eq!(parsed.commands[1].command, "echo a\necho b");

        let without_ts = "dir\ncls\nnpm test\n";
        let plain = parse_hash_timestamped_history(without_ts);
        assert!(!plain.has_timestamps);
        assert_eq!(plain.commands.len(), 3);
        assert_eq!(plain.commands[2].command, "npm test");
    }

    #[test]
    fn parses_powershell_history_with_backtick_continuations() {
        let content = "Get-Process `\n| Select-Object -First 5\nnpm run build\n";
        let parsed = parse_powershell_history(content);
        assert!(!parsed.has_timestamps);
        assert_eq!(parsed.commands.len(), 2);
        assert_eq!(
            parsed.commands[0].command,
            "Get-Process \n| Select-Object -First 5"
        );
        assert_eq!(parsed.commands[1].command, "npm run build");
    }

    #[test]
    fn flags_sensitive_commands_without_false_positives() {
        assert!(is_potentially_sensitive("export OPENAI_API_KEY=sk-1234567890abcdef1234567890"));
        assert!(is_potentially_sensitive(
            "curl -H 'Authorization: Bearer eyJhbGciOi...' https://api.example.com"
        ));
        assert!(is_potentially_sensitive(
            "git clone https://user:supersecret@github.com/org/repo.git"
        ));
        assert!(is_potentially_sensitive("DB_PASSWORD='minha_senha' psql"));

        assert!(!is_potentially_sensitive("git status"));
        assert!(!is_potentially_sensitive("cargo test --manifest-path src-tauri/Cargo.toml"));
        assert!(!is_potentially_sensitive("npm run tauri dev"));
    }
}
