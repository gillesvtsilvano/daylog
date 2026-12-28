use crate::vault::validate_date;
use chrono::{DateTime, Days, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::Command;

const MAX_PATH_SUGGESTIONS: usize = 40;
const COMMON_PROJECT_DIRS: &[&str] = &[
    "Projetos",
    "Projects",
    "Dev",
    "Code",
    "Workspace",
    "Work",
    "Repos",
    "Repositories",
    "src",
    "Documents",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitPathSuggestion {
    pub path: String,
    pub resolved_path: String,
    pub name: String,
    pub is_git_repo: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitItem {
    pub hash: String,
    pub short_hash: String,
    pub date_iso: String,
    pub time_hm: String,
    pub timestamp: String,
    pub author_name: String,
    pub author_email: String,
    pub subject: String,
    pub is_merge: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitsResult {
    pub repo_root: String,
    pub project_name: String,
    pub current_user_email: Option<String>,
    pub date: String,
    pub commits: Vec<GitCommitItem>,
}

fn new_git_command() -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new("git");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn expand_tilde_with_home(raw: &str, home_dir: Option<&Path>) -> (PathBuf, bool) {
    let trimmed = raw.trim();
    if trimmed == "~" {
        if let Some(home) = home_dir {
            return (home.to_path_buf(), true);
        }
    }
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        if let Some(home) = home_dir {
            return (home.join(rest), true);
        }
    }
    (PathBuf::from(trimmed), false)
}

fn is_explicit_path_input(input: &str) -> bool {
    if input.starts_with('~')
        || input.starts_with('/')
        || input.starts_with('\\')
        || input.starts_with("./")
        || input.starts_with("../")
        || input.starts_with(".\\")
        || input.starts_with("..\\")
        || input.contains('/')
        || input.contains('\\')
    {
        return true;
    }
    let bytes = input.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

fn is_git_repo_dir(path: &Path) -> bool {
    path.join(".git").exists()
}

fn format_suggestion_path(
    path: &Path,
    prefer_tilde: bool,
    home_dir: Option<&Path>,
    trailing_sep: bool,
) -> String {
    let sep = if cfg!(target_os = "windows") {
        '\\'
    } else {
        '/'
    };
    let mut out = if prefer_tilde {
        if let Some(home) = home_dir {
            if let Ok(rel) = path.strip_prefix(home) {
                if rel.as_os_str().is_empty() {
                    format!("~{sep}")
                } else {
                    format!("~{sep}{}", rel.to_string_lossy())
                }
            } else {
                path.to_string_lossy().to_string()
            }
        } else {
            path.to_string_lossy().to_string()
        }
    } else {
        path.to_string_lossy().to_string()
    };

    if trailing_sep && !out.ends_with('/') && !out.ends_with('\\') {
        out.push(sep);
    }
    out
}

fn is_common_project_dir_name(name: &str) -> bool {
    COMMON_PROJECT_DIRS
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(name))
}

fn dir_name_string(path: &Path) -> String {
    path.file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn entry_is_dir(entry: &fs::DirEntry) -> bool {
    match entry.file_type() {
        Ok(ft) if ft.is_dir() => true,
        Ok(ft) if ft.is_symlink() => entry.path().is_dir(),
        _ => false,
    }
}

pub fn complete_git_path(input: &str) -> Vec<GitPathSuggestion> {
    let home = dirs::home_dir();
    complete_git_path_with_home(input, home.as_deref())
}

fn complete_git_path_with_home(input: &str, home_dir: Option<&Path>) -> Vec<GitPathSuggestion> {
    let trimmed = input.trim();
    let mut seen: HashSet<PathBuf> = HashSet::new();
    // (is_exact_repo, is_git_repo, match_rank, is_common_dir, name_lower, suggestion)
    let mut scored: Vec<(bool, bool, u8, bool, String, GitPathSuggestion)> = Vec::new();

    let mut push_dir = |dir_path: PathBuf,
                        prefer_tilde: bool,
                        is_exact_repo: bool,
                        match_rank: u8| {
        if !seen.insert(dir_path.clone()) {
            return;
        }
        let is_git_repo = is_git_repo_dir(&dir_path);
        let name = dir_name_string(&dir_path);
        let name_lower = name.to_lowercase();
        let common = is_common_project_dir_name(&name);
        let display_path = format_suggestion_path(&dir_path, prefer_tilde, home_dir, !is_git_repo);
        let resolved_path = dir_path.to_string_lossy().to_string();
        scored.push((
            is_exact_repo,
            is_git_repo,
            match_rank,
            common,
            name_lower,
            GitPathSuggestion {
                path: display_path,
                resolved_path,
                name,
                is_git_repo,
            },
        ));
    };

    if trimmed.is_empty() {
        if let Some(home) = home_dir {
            if let Ok(entries) = fs::read_dir(home) {
                for entry in entries.flatten() {
                    if !entry_is_dir(&entry) {
                        continue;
                    }
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.starts_with('.') {
                        continue;
                    }
                    push_dir(entry.path(), true, false, 0);
                }
            }
        }
    } else if is_explicit_path_input(trimmed) {
        let (expanded, prefer_tilde) = expand_tilde_with_home(trimmed, home_dir);
        let ends_with_sep = trimmed == "~" || trimmed.ends_with('/') || trimmed.ends_with('\\');

        let (parent_dir, partial) = if ends_with_sep {
            if expanded.is_dir() && is_git_repo_dir(&expanded) {
                push_dir(expanded.clone(), prefer_tilde, true, 0);
            }
            (Some(expanded.as_path()), String::new())
        } else {
            if expanded.is_dir() && is_git_repo_dir(&expanded) {
                push_dir(expanded.clone(), prefer_tilde, true, 0);
            }
            let partial = expanded
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            (expanded.parent(), partial)
        };

        let partial_lower = partial.to_lowercase();
        let show_hidden = partial.starts_with('.');

        if let Some(parent) = parent_dir {
            if parent.is_dir() {
                if let Ok(entries) = fs::read_dir(parent) {
                    for entry in entries.flatten() {
                        if !entry_is_dir(&entry) {
                            continue;
                        }
                        let name = entry.file_name().to_string_lossy().to_string();
                        if !show_hidden && name.starts_with('.') {
                            continue;
                        }
                        let name_lower = name.to_lowercase();
                        let rank = if partial_lower.is_empty() || name_lower.starts_with(&partial_lower) {
                            0
                        } else if name_lower.contains(&partial_lower) {
                            1
                        } else {
                            continue;
                        };
                        push_dir(entry.path(), prefer_tilde, false, rank);
                    }
                }
            }
        }
    } else {
        // Termo curto sem barra (ex.: "daylog"): pesquisa em $HOME e pastas comuns de projetos
        let query_lower = trimmed.to_lowercase();
        let show_hidden = trimmed.starts_with('.');

        if let Some(home) = home_dir {
            let mut search_roots: Vec<PathBuf> = vec![home.to_path_buf()];
            for common_name in COMMON_PROJECT_DIRS {
                let candidate = home.join(common_name);
                if candidate.is_dir() {
                    search_roots.push(candidate);
                }
            }

            for root in search_roots {
                if let Ok(entries) = fs::read_dir(&root) {
                    for entry in entries.flatten() {
                        if !entry_is_dir(&entry) {
                            continue;
                        }
                        let name = entry.file_name().to_string_lossy().to_string();
                        if !show_hidden && name.starts_with('.') {
                            continue;
                        }
                        let name_lower = name.to_lowercase();
                        let rank = if name_lower.starts_with(&query_lower) {
                            0
                        } else if name_lower.contains(&query_lower) {
                            1
                        } else {
                            continue;
                        };
                        push_dir(entry.path(), true, false, rank);
                    }
                }
            }
        }
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.cmp(&a.1))
            .then_with(|| a.2.cmp(&b.2))
            .then_with(|| b.3.cmp(&a.3))
            .then_with(|| a.4.cmp(&b.4))
    });

    scored
        .into_iter()
        .take(MAX_PATH_SUGGESTIONS)
        .map(|entry| entry.5)
        .collect()
}

pub fn list_git_commits_for_date(
    repo_path_raw: &str,
    date: &str,
    all_branches: bool,
) -> Result<GitCommitsResult, String> {
    validate_date(date)?;
    let target_date = NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map_err(|_| format!("Data inválida '{date}'. Esperado formato YYYY-MM-DD."))?;

    let home = dirs::home_dir();
    let (repo_path, _) = expand_tilde_with_home(repo_path_raw, home.as_deref());
    if !repo_path.exists() || !repo_path.is_dir() {
        return Err(format!(
            "Diretório não encontrado: {}",
            repo_path.to_string_lossy()
        ));
    }

    let rev_output = new_git_command()
        .arg("-C")
        .arg(&repo_path)
        .args(["rev-parse", "--show-toplevel"])
        .output()
        .map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                "Git não encontrado no sistema. Instale o Git para usar o comando @git."
                    .to_string()
            } else {
                format!("Falha ao executar Git: {e}")
            }
        })?;

    if !rev_output.status.success() {
        return Err("O diretório selecionado não é um repositório Git.".to_string());
    }

    let repo_root_str = String::from_utf8_lossy(&rev_output.stdout)
        .trim()
        .to_string();
    if repo_root_str.is_empty() {
        return Err("Não foi possível identificar a raiz do repositório Git.".to_string());
    }
    let repo_root_path = PathBuf::from(&repo_root_str);
    let project_name = repo_root_path
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("repositorio")
        .to_string();

    let current_user_email = new_git_command()
        .arg("-C")
        .arg(&repo_root_path)
        .args(["config", "user.email"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());

    let prev_day = target_date.checked_sub_days(Days::new(1)).unwrap_or(target_date);
    let next_day = target_date.checked_add_days(Days::new(1)).unwrap_or(target_date);

    let mut log_cmd = new_git_command();
    log_cmd.arg("-C").arg(&repo_root_path).arg("log");
    if all_branches {
        log_cmd.arg("--all");
    }
    log_cmd
        .arg(format!("--since={} 00:00:00", prev_day.format("%Y-%m-%d")))
        .arg(format!("--until={} 23:59:59", next_day.format("%Y-%m-%d")))
        .arg("--format=%H%x1f%h%x1f%aI%x1f%an%x1f%ae%x1f%s%x1f%P%x1e");

    let log_output = log_cmd
        .output()
        .map_err(|e| format!("Falha ao consultar commits do Git: {e}"))?;

    if !log_output.status.success() {
        let stderr = String::from_utf8_lossy(&log_output.stderr);
        let lower = stderr.to_lowercase();
        if lower.contains("does not have any commits yet")
            || lower.contains("bad default revision")
            || lower.contains("your current branch")
        {
            return Ok(GitCommitsResult {
                repo_root: repo_root_str,
                project_name,
                current_user_email,
                date: date.to_string(),
                commits: Vec::new(),
            });
        }
        return Err(format!("Erro ao ler histórico Git: {}", stderr.trim()));
    }

    let stdout = String::from_utf8_lossy(&log_output.stdout);
    let mut seen_hashes: HashSet<String> = HashSet::new();
    let mut timed_commits: Vec<(i64, GitCommitItem)> = Vec::new();

    for raw_record in stdout.split('\x1e') {
        let record = raw_record.trim_matches(|c| c == '\n' || c == '\r');
        if record.is_empty() {
            continue;
        }
        let fields: Vec<&str> = record.split('\x1f').collect();
        if fields.len() < 7 {
            continue;
        }
        let hash = fields[0].trim().to_string();
        if hash.is_empty() || !seen_hashes.insert(hash.clone()) {
            continue;
        }
        let short_hash = fields[1].trim().to_string();
        let author_iso = fields[2].trim();
        let author_name = fields[3].trim().to_string();
        let author_email = fields[4].trim().to_string();
        let subject = fields[5].trim().to_string();
        let parents = fields[6].trim();
        let is_merge = parents.split_whitespace().count() > 1;

        let parsed_dt = match DateTime::parse_from_rfc3339(author_iso) {
            Ok(dt) => dt.with_timezone(&Local),
            Err(_) => continue,
        };

        let local_date_iso = parsed_dt.format("%Y-%m-%d").to_string();
        if local_date_iso != date {
            continue;
        }

        let time_hm = parsed_dt.format("%H:%M").to_string();
        let timestamp = parsed_dt.to_rfc3339();
        let unix_ts = parsed_dt.timestamp();

        timed_commits.push((
            unix_ts,
            GitCommitItem {
                hash,
                short_hash,
                date_iso: local_date_iso,
                time_hm,
                timestamp,
                author_name,
                author_email,
                subject,
                is_merge,
            },
        ));
    }

    timed_commits.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.hash.cmp(&b.1.hash)));
    let commits = timed_commits.into_iter().map(|(_, item)| item).collect();

    Ok(GitCommitsResult {
        repo_root: repo_root_str,
        project_name,
        current_user_email,
        date: date.to_string(),
        commits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Offset;

    fn run_git(repo: &Path, args: &[&str], envs: &[(&str, &str)]) {
        let mut cmd = new_git_command();
        cmd.arg("-C").arg(repo).args(args);
        for (k, v) in envs {
            cmd.env(k, v);
        }
        let out = cmd.output().expect("git command should run");
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    }

    #[test]
    fn completes_directories_and_prioritizes_git_repositories() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let projetos = home.join("Projetos");
        fs::create_dir_all(projetos.join("alpha-notes")).unwrap();
        fs::create_dir_all(projetos.join("daylog").join(".git")).unwrap();
        fs::create_dir_all(projetos.join(".hidden-repo").join(".git")).unwrap();
        fs::write(projetos.join("README.md"), "not a dir").unwrap();

        let suggestions = complete_git_path_with_home("~/Projetos/", Some(home));
        let names: Vec<&str> = suggestions.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["daylog", "alpha-notes"]);
        assert!(suggestions[0].is_git_repo);
        assert!(!suggestions[1].is_git_repo);
        assert!(suggestions[1].path.ends_with('/') || suggestions[1].path.ends_with('\\'));
        assert!(!suggestions[0].path.ends_with('/'));

        // Short search finds repos inside ~/Projetos automatically
        let quick = complete_git_path_with_home("day", Some(home));
        assert_eq!(quick.len(), 1);
        assert_eq!(quick[0].name, "daylog");
        assert!(quick[0].is_git_repo);
        assert!(quick[0].path.starts_with("~/") || quick[0].path.starts_with("~\\"));
    }

    #[test]
    fn lists_commits_for_exact_note_date_across_branches_and_handles_edge_cases() {
        let tmp = tempfile::tempdir().unwrap();
        let non_git = tmp.path().join("nao-git");
        fs::create_dir_all(&non_git).unwrap();

        let err = list_git_commits_for_date(&non_git.to_string_lossy(), "2026-12-27", true)
            .unwrap_err();
        assert!(err.contains("não é um repositório Git"));

        let repo = tmp.path().join("meu-projeto");
        fs::create_dir_all(repo.join("src")).unwrap();
        run_git(&repo, &["init"], &[]);
        run_git(&repo, &["config", "user.name", "Alice Dev"], &[]);
        run_git(&repo, &["config", "user.email", "alice@example.com"], &[]);

        // Empty repo should return 0 commits without error
        let empty_res =
            list_git_commits_for_date(&repo.to_string_lossy(), "2026-12-27", true).unwrap();
        assert_eq!(empty_res.project_name, "meu-projeto");
        assert!(empty_res.commits.is_empty());

        let local_offset = Local::now().offset().fix().to_string();
        let day_prev = format!("2026-12-26T22:15:00{local_offset}");
        let day_target_1 = format!("2026-12-27T09:10:00{local_offset}");
        let day_target_2 = format!("2026-12-27T15:45:00{local_offset}");

        fs::write(repo.join("a.txt"), "1").unwrap();
        run_git(&repo, &["add", "."], &[]);
        run_git(
            &repo,
            &["commit", "-m", "chore: commit de ontem"],
            &[
                ("GIT_AUTHOR_DATE", &day_prev),
                ("GIT_COMMITTER_DATE", &day_prev),
            ],
        );

        fs::write(repo.join("b.txt"), "2").unwrap();
        run_git(&repo, &["add", "."], &[]);
        run_git(
            &repo,
            &["commit", "-m", "feat: suporte a @git | \"especial\""],
            &[
                ("GIT_AUTHOR_DATE", &day_target_1),
                ("GIT_COMMITTER_DATE", &day_target_1),
            ],
        );

        // Commit on a secondary branch on the same day
        run_git(&repo, &["checkout", "-b", "feature/extra"], &[]);
        fs::write(repo.join("c.txt"), "3").unwrap();
        run_git(&repo, &["add", "."], &[]);
        run_git(
            &repo,
            &["commit", "-m", "fix: ajuste em outra branch"],
            &[
                ("GIT_AUTHOR_DATE", &day_target_2),
                ("GIT_COMMITTER_DATE", &day_target_2),
                ("GIT_AUTHOR_NAME", "Bob Team"),
                ("GIT_AUTHOR_EMAIL", "bob@example.com"),
            ],
        );
        // Switch back to first branch so HEAD only has 1 commit on target date
        run_git(&repo, &["checkout", "-"], &[]);

        // Querying from a subdirectory resolves repo root and returns both commits with --all
        let sub_res = list_git_commits_for_date(
            &repo.join("src").to_string_lossy(),
            "2026-12-27",
            true,
        )
        .unwrap();
        assert_eq!(sub_res.project_name, "meu-projeto");
        assert_eq!(sub_res.current_user_email.as_deref(), Some("alice@example.com"));
        assert_eq!(sub_res.commits.len(), 2);
        assert_eq!(sub_res.commits[0].time_hm, "09:10");
        assert_eq!(sub_res.commits[0].subject, "feat: suporte a @git | \"especial\"");
        assert_eq!(sub_res.commits[1].time_hm, "15:45");
        assert_eq!(sub_res.commits[1].author_name, "Bob Team");

        // Querying with all_branches = false returns only HEAD branch's commit on that day
        let head_res =
            list_git_commits_for_date(&repo.to_string_lossy(), "2026-12-27", false).unwrap();
        assert_eq!(head_res.commits.len(), 1);
        assert_eq!(head_res.commits[0].time_hm, "09:10");
    }
}
