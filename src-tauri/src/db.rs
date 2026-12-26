use crate::vault::{extract_app_mentions, extract_tags, list_disk_note_dates, read_note_file};
use chrono::Local;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub date: String,
    pub title: String,
    pub preview: String,
    pub tags: Vec<String>,
    pub apps: Vec<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    pub tag: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppCount {
    pub app: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NoteFilter {
    pub query: Option<String>,
    pub tag: Option<String>,
    pub app: Option<String>,
    pub year: Option<i32>,
    pub month: Option<u32>,
}

pub struct IndexDb {
    conn: Connection,
}

impl IndexDb {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Falha ao criar pasta do banco: {e}"))?;
        }
        let conn =
            Connection::open(db_path).map_err(|e| format!("Falha ao abrir índice SQLite: {e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS notes (
                date TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS note_tags (
                date TEXT NOT NULL,
                tag TEXT NOT NULL,
                PRIMARY KEY (date, tag),
                FOREIGN KEY (date) REFERENCES notes(date) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS note_apps (
                date TEXT NOT NULL,
                app TEXT NOT NULL,
                PRIMARY KEY (date, app),
                FOREIGN KEY (date) REFERENCES notes(date) ON DELETE CASCADE
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                date UNINDEXED,
                content
            );
            ",
        )
        .map_err(|e| format!("Falha ao inicializar tabelas SQLite: {e}"))?;
        Ok(Self { conn })
    }

    pub fn reindex_vault(&mut self, vault_root: &Path) -> Result<usize, String> {
        let dates = list_disk_note_dates(vault_root)?;
        self.conn
            .execute_batch(
                "DELETE FROM note_tags; DELETE FROM note_apps; DELETE FROM notes_fts; DELETE FROM notes;",
            )
            .map_err(|e| format!("Falha ao limpar índice: {e}"))?;

        for date in &dates {
            let content = read_note_file(vault_root, date)?;
            self.upsert_note(date, &content)?;
        }
        Ok(dates.len())
    }

    pub fn upsert_note(&mut self, date: &str, content: &str) -> Result<(), String> {
        let updated_at = Local::now().to_rfc3339();
        let tags = extract_tags(content);
        let apps = extract_app_mentions(content);

        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("Falha ao iniciar transação: {e}"))?;

        tx.execute(
            "INSERT INTO notes (date, content, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(date) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
            params![date, content, updated_at],
        )
        .map_err(|e| format!("Falha ao atualizar nota no índice: {e}"))?;

        tx.execute("DELETE FROM note_tags WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        for tag in &tags {
            tx.execute(
                "INSERT OR IGNORE INTO note_tags (date, tag) VALUES (?1, ?2)",
                params![date, tag],
            )
            .map_err(|e| e.to_string())?;
        }

        tx.execute("DELETE FROM note_apps WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        for app in &apps {
            tx.execute(
                "INSERT OR IGNORE INTO note_apps (date, app) VALUES (?1, ?2)",
                params![date, app],
            )
            .map_err(|e| e.to_string())?;
        }

        tx.execute("DELETE FROM notes_fts WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO notes_fts (date, content) VALUES (?1, ?2)",
            params![date, content],
        )
        .map_err(|e| e.to_string())?;

        tx.commit()
            .map_err(|e| format!("Falha ao confirmar transação: {e}"))?;
        Ok(())
    }

    pub fn delete_note(&mut self, date: &str) -> Result<(), String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("Falha ao iniciar transação: {e}"))?;
        tx.execute("DELETE FROM note_tags WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM note_apps WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM notes_fts WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM notes WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        tx.commit()
            .map_err(|e| format!("Falha ao confirmar exclusão: {e}"))?;
        Ok(())
    }

    pub fn list_years(&self) -> Result<Vec<i32>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT DISTINCT substr(date, 1, 4) AS yr FROM notes ORDER BY yr DESC")
            .map_err(|e| format!("Erro ao listar anos: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut years = Vec::new();
        for row in rows {
            if let Ok(s) = row {
                if let Ok(y) = s.parse::<i32>() {
                    years.push(y);
                }
            }
        }
        Ok(years)
    }

    pub fn list_notes(&self, filter: &NoteFilter) -> Result<Vec<NoteSummary>, String> {
        let mut sql = String::from(
            "SELECT DISTINCT n.date, n.content, n.updated_at FROM notes n WHERE 1=1",
        );
        let mut bind_values: Vec<String> = Vec::new();

        if let Some(tag) = filter.tag.as_deref().filter(|s| !s.trim().is_empty()) {
            sql.push_str(
                " AND EXISTS (SELECT 1 FROM note_tags nt WHERE nt.date = n.date AND nt.tag = ?)",
            );
            bind_values.push(tag.trim().trim_start_matches('#').to_lowercase());
        }

        if let Some(app) = filter.app.as_deref().filter(|s| !s.trim().is_empty()) {
            sql.push_str(
                " AND EXISTS (SELECT 1 FROM note_apps na WHERE na.date = n.date AND na.app = ?)",
            );
            bind_values.push(app.trim().to_string());
        }

        if let Some(year) = filter.year {
            if let Some(month) = filter.month {
                sql.push_str(" AND n.date LIKE ?");
                bind_values.push(format!("{year:04}-{month:02}-%"));
            } else {
                sql.push_str(" AND n.date LIKE ?");
                bind_values.push(format!("{year:04}-%"));
            }
        }

        if let Some(q) = filter.query.as_deref().filter(|s| !s.trim().is_empty()) {
            sql.push_str(" AND (n.content LIKE ? OR n.date LIKE ?)");
            let pattern = format!("%{}%", q.trim());
            bind_values.push(pattern.clone());
            bind_values.push(pattern);
        }

        sql.push_str(" ORDER BY n.date DESC");

        let mut stmt = self
            .conn
            .prepare(&sql)
            .map_err(|e| format!("Erro na consulta de notas: {e}"))?;

        let rows = stmt
            .query_map(rusqlite::params_from_iter(bind_values.iter()), |row| {
                let date: String = row.get(0)?;
                let content: String = row.get(1)?;
                let updated_at: String = row.get(2)?;
                Ok((date, content, updated_at))
            })
            .map_err(|e| format!("Erro ao ler notas: {e}"))?;

        let mut results = Vec::new();
        for row in rows {
            let (date, content, updated_at) = row.map_err(|e| e.to_string())?;
            let (title, preview) = extract_title_and_preview(&content);
            let tags = self.tags_for_date(&date)?;
            let apps = self.apps_for_date(&date)?;
            results.push(NoteSummary {
                date,
                title,
                preview,
                tags,
                apps,
                updated_at,
            });
        }
        Ok(results)
    }

    pub fn query_notes_for_report(
        &self,
        start_date: &str,
        end_date: &str,
        tags: &[String],
        apps: &[String],
    ) -> Result<Vec<(String, String, Vec<String>, Vec<String>)>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT date, content FROM notes WHERE date >= ?1 AND date <= ?2 ORDER BY date ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![start_date, end_date], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;

        let normalized_tags: Vec<String> = tags
            .iter()
            .map(|t| t.trim().trim_start_matches('#').to_lowercase())
            .filter(|t| !t.is_empty())
            .collect();
        let normalized_apps: Vec<String> = apps
            .iter()
            .map(|a| a.trim().to_lowercase())
            .filter(|a| !a.is_empty())
            .collect();

        let mut out = Vec::new();
        for row in rows {
            let (date, content) = row.map_err(|e| e.to_string())?;
            if content.trim().is_empty() {
                continue;
            }
            let note_tags = self.tags_for_date(&date)?;
            let note_apps = self.apps_for_date(&date)?;

            if !normalized_tags.is_empty()
                && !normalized_tags.iter().any(|t| note_tags.contains(t))
            {
                continue;
            }

            if !normalized_apps.is_empty()
                && !normalized_apps
                    .iter()
                    .any(|a| note_apps.iter().any(|na| na.to_lowercase() == *a))
            {
                continue;
            }

            out.push((date, content, note_tags, note_apps));
        }
        Ok(out)
    }

    pub fn tags_for_date(&self, date: &str) -> Result<Vec<String>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT tag FROM note_tags WHERE date = ?1 ORDER BY tag ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![date], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn apps_for_date(&self, date: &str) -> Result<Vec<String>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT app FROM note_apps WHERE date = ?1 ORDER BY app ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![date], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn list_all_tags(&self) -> Result<Vec<TagCount>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT tag, COUNT(*) as cnt FROM note_tags GROUP BY tag ORDER BY cnt DESC, tag ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(TagCount {
                    tag: row.get(0)?,
                    count: row.get(1)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn list_all_apps(&self) -> Result<Vec<AppCount>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT app, COUNT(*) as cnt FROM note_apps GROUP BY app ORDER BY cnt DESC, app ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(AppCount {
                    app: row.get(0)?,
                    count: row.get(1)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }
}

pub fn extract_title_and_preview(content: &str) -> (String, String) {
    let mut title: Option<String> = None;
    let mut preview_lines: Vec<String> = Vec::new();
    let mut in_fence = false;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence || trimmed.is_empty() || trimmed.starts_with("![") {
            continue;
        }
        let clean = trimmed
            .trim_start_matches('#')
            .trim_start_matches(|c: char| c == '-' || c == '*' || c == '>')
            .trim()
            .replace("**", "")
            .replace("__", "");
        if clean.is_empty() {
            continue;
        }
        if title.is_none() {
            title = Some(clean.chars().take(72).collect());
        } else {
            preview_lines.push(clean);
            if preview_lines.len() >= 3 {
                break;
            }
        }
    }

    let final_title = title.unwrap_or_else(|| "Sem título".to_string());
    let final_preview = if preview_lines.is_empty() {
        String::new()
    } else {
        preview_lines
            .join(" · ")
            .chars()
            .take(150)
            .collect()
    };
    (final_title, final_preview)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indexes_and_filters_notes_by_tag_and_app() {
        let tmp = tempfile::tempdir().unwrap();
        let mut db = IndexDb::open(&tmp.path().join("index.sqlite")).unwrap();

        db.upsert_note(
            "2026-12-23",
            "Reunião de planejamento #homeoffice usando @app[Zoom].",
        )
        .unwrap();
        db.upsert_note(
            "2026-12-24",
            "Implementação do parser #dev com @app[Visual Studio Code].",
        )
        .unwrap();

        let by_tag = db
            .list_notes(&NoteFilter {
                tag: Some("homeoffice".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_tag.len(), 1);
        assert_eq!(by_tag[0].date, "2026-12-23");

        let by_app = db
            .list_notes(&NoteFilter {
                app: Some("Visual Studio Code".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_app.len(), 1);
        assert_eq!(by_app[0].date, "2026-12-24");

        let report = db
            .query_notes_for_report("2026-12-01", "2026-12-31", &["dev".into()], &[])
            .unwrap();
        assert_eq!(report.len(), 1);
        assert_eq!(report[0].0, "2026-12-24");

        let dec_2026 = db
            .list_notes(&NoteFilter {
                year: Some(2026),
                month: Some(12),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(dec_2026.len(), 2);
        assert_eq!(dec_2026[0].title, "Implementação do parser #dev com @app[Visual Studio Code].");

        let nov_2026 = db
            .list_notes(&NoteFilter {
                year: Some(2026),
                month: Some(11),
                ..Default::default()
            })
            .unwrap();
        assert!(nov_2026.is_empty());

        let years = db.list_years().unwrap();
        assert_eq!(years, vec![2026]);
    }
}
