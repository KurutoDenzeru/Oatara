//! SQLite storage for meetings, transcript segments, and extracted items.

use std::collections::BTreeMap;
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{Error, Result};

pub const STATUS_RECORDING: &str = "recording";
pub const STATUS_RECORDED: &str = "recorded";
pub const STATUS_TRANSCRIBING: &str = "transcribing";
pub const STATUS_TRANSCRIBED: &str = "transcribed";
pub const STATUS_SUMMARIZING: &str = "summarizing";
pub const STATUS_READY: &str = "ready";
pub const STATUS_FAILED: &str = "failed";

/// A user-created collection of meetings.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    /// Hex swatch, or empty for the default ink.
    pub color: String,
    /// Manual order in the sidebar. Ties fall back to name.
    pub sort_order: i64,
    /// Meetings filed here.
    pub count: i64,
    /// Parent tag for one level of nesting; `None` is a top-level tag.
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingListItem {
    pub id: String,
    pub title: String,
    pub started_at: String,
    pub duration_ms: i64,
    pub language: String,
    pub status: String,
    pub has_summary: bool,
    pub segment_count: i64,
    pub preview: String,
    pub app: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    pub index: i64,
    pub start_ms: i64,
    pub end_ms: i64,
    pub speaker: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingItem {
    /// Database id, assigned on insert.
    pub id: i64,
    pub kind: String,
    pub text: String,
    pub owner: Option<String>,
    pub quote: Option<String>,
    pub done: bool,
}

/// Item about to be written. Ids come from the database.
#[derive(Debug, Clone)]
pub struct NewItem {
    pub kind: String,
    pub text: String,
    pub owner: Option<String>,
    pub quote: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingDetail {
    pub id: String,
    /// Folder the meeting is filed under, if any.
    pub folder_id: Option<String>,
    pub title: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub duration_ms: i64,
    pub language: String,
    pub model: Option<String>,
    pub status: String,
    pub summary: Option<String>,
    /// A second, richer note written from the same transcript. `None` until the
    /// user asks for it, so a meeting can show both variants side by side.
    pub enhanced_summary: Option<String>,
    pub error: Option<String>,
    pub app: Option<String>,
    /// Notes the user typed while the meeting ran.
    pub user_notes: String,
    /// Display names keyed by speaker label, for example "Speaker 1" -> "Ana".
    pub speakers: BTreeMap<String, String>,
    pub audio_present: bool,
    /// A crash left source audio behind that the app never mixed.
    pub can_recover: bool,
    pub segments: Vec<TranscriptSegment>,
    pub items: Vec<MeetingItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardStats {
    pub meetings: i64,
    pub total_ms: i64,
    pub words: i64,
    pub actions: i64,
    pub decisions: i64,
    pub languages: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct NewMeeting {
    pub id: String,
    pub title: String,
    pub started_at: String,
    pub language: String,
    pub dir: String,
    pub app: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryRow {
    pub id: String,
    pub title: String,
    pub summary: String,
}

/// A standalone note that is not tied to a meeting.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub title: String,
    pub body: String,
    pub created_at: String,
    pub updated_at: String,
    pub pinned: bool,
    /// Folder the note is filed under, if any.
    pub folder_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupItem {
    pub kind: String,
    pub text: String,
    pub owner: Option<String>,
    pub quote: Option<String>,
    pub done: bool,
}

/// A folder as it travels in a backup archive.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFolder {
    pub id: String,
    pub name: String,
    /// Hex swatch. Absent in archives written before tags had colors.
    #[serde(default)]
    pub color: String,
    /// Sidebar position. Absent archives fall back to the backup's own order.
    #[serde(default)]
    pub sort_order: i64,
    /// Parent tag. Absent archives are flat.
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupMeeting {
    pub id: String,
    /// Filed under this folder, when the archive has one.
    #[serde(default)]
    pub folder_id: Option<String>,
    pub title: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub duration_ms: i64,
    pub language: String,
    pub model: Option<String>,
    pub status: String,
    pub summary: Option<String>,
    pub error: Option<String>,
    pub app: Option<String>,
    pub user_notes: String,
    pub speakers: BTreeMap<String, String>,
    pub segments: Vec<TranscriptSegment>,
    pub items: Vec<BackupItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackupData {
    /// Archives written before folders existed leave this empty.
    #[serde(default)]
    pub folders: Vec<BackupFolder>,
    pub meetings: Vec<BackupMeeting>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOutcome {
    pub imported: usize,
    pub skipped: usize,
    #[serde(skip)]
    pub imported_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentHit {
    pub meeting_id: String,
    pub title: String,
    pub start_ms: i64,
    pub text: String,
}

/// A chunk of one meeting that the semantic index points at.
pub struct ChunkRow {
    pub id: i64,
    pub meeting_id: String,
    pub title: String,
    pub start_ms: Option<i64>,
    pub text: String,
}

pub struct Store {
    conn: Connection,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let store = Self { conn };
        store.migrate()?;
        Ok(store)
    }

    #[cfg(test)]
    pub fn in_memory() -> Result<Self> {
        let store = Self {
            conn: Connection::open_in_memory()?,
        };
        store.migrate()?;
        Ok(store)
    }

    fn migrate(&self) -> Result<()> {
        self.conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS meetings (
                id          TEXT PRIMARY KEY,
                title       TEXT NOT NULL,
                started_at  TEXT NOT NULL,
                ended_at    TEXT,
                duration_ms INTEGER NOT NULL DEFAULT 0,
                language    TEXT NOT NULL DEFAULT 'en',
                model       TEXT,
                status      TEXT NOT NULL,
                summary     TEXT,
                error       TEXT,
                dir         TEXT NOT NULL,
                app         TEXT
            );
            CREATE TABLE IF NOT EXISTS folders (
                id         TEXT PRIMARY KEY,
                name       TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notes (
                id         TEXT PRIMARY KEY,
                title      TEXT NOT NULL DEFAULT '',
                body       TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS segments (
                meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
                idx        INTEGER NOT NULL,
                start_ms   INTEGER NOT NULL,
                end_ms     INTEGER NOT NULL,
                speaker    TEXT NOT NULL,
                text       TEXT NOT NULL,
                PRIMARY KEY (meeting_id, idx)
            );
            CREATE TABLE IF NOT EXISTS chat_conversations (
                id         TEXT PRIMARY KEY,
                scope      TEXT NOT NULL,
                title      TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS chat_conversations_scope
                ON chat_conversations(scope, updated_at DESC);
            CREATE TABLE IF NOT EXISTS chat_turns (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                thread     TEXT NOT NULL,
                role       TEXT NOT NULL,
                content    TEXT NOT NULL,
                sources    TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS chat_turns_thread ON chat_turns(thread, id);
            CREATE TABLE IF NOT EXISTS items (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
                kind       TEXT NOT NULL,
                text       TEXT NOT NULL,
                owner      TEXT,
                quote      TEXT,
                done       INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS items_meeting ON items(meeting_id);
            CREATE TABLE IF NOT EXISTS chunks (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
                idx        INTEGER NOT NULL,
                start_ms   INTEGER,
                end_ms     INTEGER,
                text       TEXT NOT NULL,
                embedded   INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS chunks_meeting ON chunks(meeting_id);
            CREATE VIRTUAL TABLE IF NOT EXISTS segments_fts USING fts5(
                text,
                meeting_id UNINDEXED,
                idx UNINDEXED,
                tokenize = 'unicode61 remove_diacritics 2'
            );
            "#,
        )?;

        // Databases created before action checkboxes need the column.
        if !self.has_column("items", "done")? {
            self.conn.execute(
                "ALTER TABLE items ADD COLUMN done INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if !self.has_column("folders", "parent_id")? {
            self.conn
                .execute("ALTER TABLE folders ADD COLUMN parent_id TEXT", [])?;
        }
        if !self.has_column("meetings", "user_notes")? {
            self.conn.execute(
                "ALTER TABLE meetings ADD COLUMN user_notes TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        if !self.has_column("meetings", "enhanced_summary")? {
            self.conn
                .execute("ALTER TABLE meetings ADD COLUMN enhanced_summary TEXT", [])?;
        }
        if !self.has_column("meetings", "folder_id")? {
            self.conn
                .execute("ALTER TABLE meetings ADD COLUMN folder_id TEXT", [])?;
        }
        if !self.has_column("folders", "color")? {
            self.conn.execute(
                "ALTER TABLE folders ADD COLUMN color TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        if !self.has_column("folders", "sort_order")? {
            self.conn.execute(
                "ALTER TABLE folders ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if !self.has_column("chat_conversations", "pinned")? {
            self.conn.execute(
                "ALTER TABLE chat_conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if !self.has_column("chat_conversations", "folder_id")? {
            self.conn.execute(
                "ALTER TABLE chat_conversations ADD COLUMN folder_id TEXT",
                [],
            )?;
        }
        if !self.has_column("notes", "pinned")? {
            self.conn.execute(
                "ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if !self.has_column("notes", "folder_id")? {
            self.conn
                .execute("ALTER TABLE notes ADD COLUMN folder_id TEXT", [])?;
        }
        if !self.has_column("meetings", "speakers")? {
            self.conn.execute(
                "ALTER TABLE meetings ADD COLUMN speakers TEXT NOT NULL DEFAULT '{}'",
                [],
            )?;
        }

        // Databases created before the index need their segments copied once.
        let indexed: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM segments_fts", [], |row| row.get(0))?;
        let segments: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM segments", [], |row| row.get(0))?;
        if indexed == 0 && segments > 0 {
            self.conn.execute(
                "INSERT INTO segments_fts (text, meeting_id, idx)
                 SELECT text, meeting_id, idx FROM segments",
                [],
            )?;
        }
        Ok(())
    }

    fn has_column(&self, table: &str, column: &str) -> Result<bool> {
        let mut stmt = self.conn.prepare(&format!("PRAGMA table_info({table})"))?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
        for row in rows {
            if row? == column {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub fn insert_meeting(&self, meeting: &NewMeeting) -> Result<()> {
        self.conn.execute(
            "INSERT INTO meetings (id, title, started_at, language, status, dir, app)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                meeting.id,
                meeting.title,
                meeting.started_at,
                meeting.language,
                STATUS_RECORDING,
                meeting.dir,
                meeting.app,
            ],
        )?;
        Ok(())
    }

    pub fn finish_recording(&self, id: &str, ended_at: &str, duration_ms: i64) -> Result<()> {
        // Unconditional: a stop after a failed step must still land on a settled
        // status, or the row reads "recording" with nothing capturing.
        self.conn.execute(
            "UPDATE meetings SET ended_at = ?2, duration_ms = ?3, status = ?4, error = NULL
             WHERE id = ?1",
            params![id, ended_at, duration_ms, STATUS_RECORDED],
        )?;
        Ok(())
    }

    /// Settle a recording found on disk at startup. The end time comes from the
    /// start plus the recovered length, not from the launch time.
    pub fn finish_recovered(&self, id: &str, duration_ms: i64) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings
             SET ended_at = strftime('%Y-%m-%dT%H:%M:%SZ', started_at, '+' || ?2 || ' seconds'),
                 duration_ms = ?3, status = ?4, error = NULL
             WHERE id = ?1",
            params![id, duration_ms / 1000, duration_ms, STATUS_RECORDED],
        )?;
        Ok(())
    }

    /// Settle a row whose capture failed. Keeps the source audio recoverable.
    pub fn finish_failed(&self, id: &str, ended_at: &str, message: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET ended_at = ?2, status = ?3, error = ?4 WHERE id = ?1",
            params![id, ended_at, STATUS_FAILED, message],
        )?;
        Ok(())
    }

    pub fn rename_meeting(&self, id: &str, title: &str) -> Result<()> {
        let title = title.trim();
        if title.is_empty() {
            return Err(Error::Invalid("A meeting needs a title".into()));
        }
        self.conn.execute(
            "UPDATE meetings SET title = ?2 WHERE id = ?1",
            params![id, title],
        )?;
        Ok(())
    }

    pub fn set_user_notes(&self, id: &str, notes: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET user_notes = ?2 WHERE id = ?1",
            params![id, notes],
        )?;
        Ok(())
    }

    pub fn set_speakers(&self, id: &str, names: &BTreeMap<String, String>) -> Result<()> {
        let text = serde_json::to_string(names)?;
        self.conn.execute(
            "UPDATE meetings SET speakers = ?2 WHERE id = ?1",
            params![id, text],
        )?;
        Ok(())
    }

    pub fn set_item_done(&self, meeting_id: &str, item_id: i64, done: bool) -> Result<()> {
        let changed = self.conn.execute(
            "UPDATE items SET done = ?3 WHERE id = ?2 AND meeting_id = ?1",
            params![meeting_id, item_id, done as i64],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("Item {item_id} does not exist")));
        }
        Ok(())
    }

    pub fn set_status(&self, id: &str, status: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET status = ?2 WHERE id = ?1",
            params![id, status],
        )?;
        Ok(())
    }

    pub fn set_error(&self, id: &str, message: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET status = ?2, error = ?3 WHERE id = ?1",
            params![id, STATUS_FAILED, message],
        )?;
        Ok(())
    }

    pub fn set_model(&self, id: &str, model: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET model = ?2 WHERE id = ?1",
            params![id, model],
        )?;
        Ok(())
    }

    pub fn set_language(&self, id: &str, language: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET language = ?2 WHERE id = ?1",
            params![id, language],
        )?;
        Ok(())
    }

    pub fn replace_segments(&self, id: &str, segments: &[TranscriptSegment]) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM segments WHERE meeting_id = ?1", params![id])?;
        tx.execute(
            "DELETE FROM segments_fts WHERE meeting_id = ?1",
            params![id],
        )?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?;
            let mut index =
                tx.prepare("INSERT INTO segments_fts (text, meeting_id, idx) VALUES (?1, ?2, ?3)")?;
            for segment in segments {
                stmt.execute(params![
                    id,
                    segment.index,
                    segment.start_ms,
                    segment.end_ms,
                    segment.speaker,
                    segment.text
                ])?;
                index.execute(params![segment.text, id, segment.index])?;
            }
        }
        tx.execute(
            "UPDATE meetings SET status = ?2, error = NULL WHERE id = ?1",
            params![id, STATUS_TRANSCRIBED],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Meetings that have content but no embedded chunks yet.
    pub fn meetings_needing_chunks(&self) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT m.id FROM meetings m
             WHERE m.status != ?1
               AND (m.summary IS NOT NULL
                    OR m.user_notes != ''
                    OR EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = m.id))
               AND NOT EXISTS (
                 SELECT 1 FROM chunks c
                 WHERE c.meeting_id = m.id AND c.embedded = 1
               )
             ORDER BY m.started_at DESC",
        )?;
        let rows = stmt.query_map(params![STATUS_RECORDING], |row| row.get::<_, String>(0))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// Replace the chunks of one meeting and return the new row ids.
    pub fn replace_chunks(
        &self,
        meeting_id: &str,
        chunks: &[crate::semantic::Chunk],
    ) -> Result<Vec<i64>> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM chunks WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        let mut ids = Vec::with_capacity(chunks.len());
        {
            let mut stmt = tx.prepare(
                "INSERT INTO chunks (meeting_id, idx, start_ms, end_ms, text, embedded)
                 VALUES (?1, ?2, ?3, ?4, ?5, 0)",
            )?;
            for (index, chunk) in chunks.iter().enumerate() {
                stmt.execute(params![
                    meeting_id,
                    index as i64,
                    chunk.start_ms,
                    chunk.end_ms,
                    chunk.text
                ])?;
                ids.push(tx.last_insert_rowid());
            }
        }
        tx.commit()?;
        Ok(ids)
    }

    pub fn mark_chunks_embedded(&self, ids: &[i64]) -> Result<()> {
        for id in ids {
            self.conn
                .execute("UPDATE chunks SET embedded = 1 WHERE id = ?1", params![id])?;
        }
        Ok(())
    }

    pub fn embedded_chunk_count(&self) -> Result<usize> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM chunks WHERE embedded = 1",
            [],
            |row| row.get(0),
        )?;
        Ok(count as usize)
    }

    /// The graph is gone but the rows still say embedded; rebuild next time.
    pub fn reset_embedded(&self) -> Result<()> {
        self.conn.execute("UPDATE chunks SET embedded = 0", [])?;
        Ok(())
    }

    /// Remove the chunks of one meeting and return the ids to drop from the graph.
    pub fn invalidate_chunks(&self, meeting_id: &str) -> Result<Vec<i64>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM chunks WHERE meeting_id = ?1")?;
        let rows = stmt.query_map(params![meeting_id], |row| row.get::<_, i64>(0))?;
        let mut ids = Vec::new();
        for row in rows {
            ids.push(row?);
        }
        self.conn.execute(
            "DELETE FROM chunks WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        Ok(ids)
    }

    pub fn chunk_rows(&self, ids: &[i64], folder: Option<&str>) -> Result<Vec<ChunkRow>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let placeholders = (1..=ids.len())
            .map(|index| format!("?{index}"))
            .collect::<Vec<_>>()
            .join(", ");
        let folder_index = ids.len() + 1;
        let sql = format!(
            "SELECT c.id, c.meeting_id, m.title, c.start_ms, c.text
             FROM chunks c JOIN meetings m ON m.id = c.meeting_id
             WHERE c.id IN ({placeholders})
               AND (?{folder_index} IS NULL OR m.folder_id = ?{folder_index})"
        );
        let mut values: Vec<rusqlite::types::Value> = ids
            .iter()
            .map(|id| rusqlite::types::Value::Integer(*id))
            .collect();
        values.push(match folder {
            Some(folder) => rusqlite::types::Value::Text(folder.to_string()),
            None => rusqlite::types::Value::Null,
        });
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(values.iter()), |row| {
            Ok(ChunkRow {
                id: row.get(0)?,
                meeting_id: row.get(1)?,
                title: row.get(2)?,
                start_ms: row.get(3)?,
                text: row.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn replace_items(&self, id: &str, items: &[NewItem]) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM items WHERE meeting_id = ?1", params![id])?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO items (meeting_id, kind, text, owner, quote, done)
                 VALUES (?1, ?2, ?3, ?4, ?5, 0)",
            )?;
            for item in items {
                stmt.execute(params![id, item.kind, item.text, item.owner, item.quote])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn set_summary(&self, id: &str, summary: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET summary = ?2, status = ?3, error = NULL WHERE id = ?1",
            params![id, summary, STATUS_READY],
        )?;
        Ok(())
    }

    /// Store the Enhanced note. The first note and the items stay untouched, so
    /// the meeting keeps both variants.
    pub fn set_enhanced_summary(&self, id: &str, summary: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE meetings SET enhanced_summary = ?2 WHERE id = ?1",
            params![id, summary],
        )?;
        Ok(())
    }

    pub fn delete_meeting(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM segments_fts WHERE meeting_id = ?1",
            params![id],
        )?;
        self.conn
            .execute("DELETE FROM meetings WHERE id = ?1", params![id])?;
        // A meeting's chat has no foreign key, so it would outlive the meeting
        // and show an empty thread in the list. Turns are keyed by conversation
        // id, so the ids come from the scope first.
        let scope = format!("meeting:{id}");
        let ids: Vec<String> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id FROM chat_conversations WHERE scope = ?1")?;
            let rows = stmt.query_map(params![scope], |row| row.get::<_, String>(0))?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            out
        };
        for conversation in &ids {
            self.conn.execute(
                "DELETE FROM chat_turns WHERE thread = ?1",
                params![conversation],
            )?;
        }
        self.conn.execute(
            "DELETE FROM chat_conversations WHERE scope = ?1",
            params![scope],
        )?;
        Ok(())
    }

    pub fn meeting_dir(&self, id: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT dir FROM meetings WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn list_meetings(&self, query: &str, folder: Option<&str>) -> Result<Vec<MeetingListItem>> {
        let needle = format!("%{}%", query.trim());
        let mut stmt = self.conn.prepare(
            r#"
            SELECT m.id, m.title, m.started_at, m.duration_ms, m.language, m.status,
                   m.summary IS NOT NULL,
                   (SELECT COUNT(*) FROM segments s WHERE s.meeting_id = m.id),
                   COALESCE((SELECT s.text FROM segments s WHERE s.meeting_id = m.id
                             ORDER BY s.idx LIMIT 1), ''),
                   m.app
            FROM meetings m
            WHERE (?2 IS NULL OR m.folder_id = ?2)
              AND (?1 = '%%'
               OR m.title LIKE ?1
               OR COALESCE(m.summary, '') LIKE ?1
               OR EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = m.id AND s.text LIKE ?1))
            ORDER BY m.started_at DESC
            "#,
        )?;
        let rows = stmt.query_map(params![needle, folder], |row| {
            Ok(MeetingListItem {
                id: row.get(0)?,
                title: row.get(1)?,
                started_at: row.get(2)?,
                duration_ms: row.get(3)?,
                language: row.get(4)?,
                status: row.get(5)?,
                has_summary: row.get(6)?,
                segment_count: row.get(7)?,
                preview: row.get(8)?,
                app: row.get(9)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn list_folders(&self) -> Result<Vec<Folder>> {
        let mut stmt = self.conn.prepare(
            "SELECT f.id, f.name, f.color, f.sort_order,
                    (SELECT COUNT(*) FROM meetings m WHERE m.folder_id = f.id),
                    f.parent_id
             FROM folders f ORDER BY f.sort_order, f.name COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Folder {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                sort_order: row.get(3)?,
                count: row.get(4)?,
                parent_id: row.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn create_folder(&self, name: &str, color: &str, parent: Option<&str>) -> Result<Folder> {
        let name = name.trim();
        if name.is_empty() {
            return Err(Error::Invalid("Give the tag a name".into()));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let created = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        // New tags land at the end of the list.
        let next: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM folders",
            [],
            |row| row.get(0),
        )?;
        if let Some(parent) = parent {
            let exists: bool = self
                .conn
                .query_row(
                    "SELECT 1 FROM folders WHERE id = ?1",
                    params![parent],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false);
            if !exists {
                return Err(Error::NotFound("That parent tag is gone".into()));
            }
        }
        self.conn.execute(
            "INSERT INTO folders (id, name, color, sort_order, created_at, parent_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id, name, safe_color(color), next, created, parent],
        )?;
        Ok(Folder {
            id,
            name: name.to_string(),
            color: safe_color(color).to_string(),
            sort_order: next,
            count: 0,
            parent_id: parent.map(str::to_string),
        })
    }

    pub fn set_folder_color(&self, id: &str, color: &str) -> Result<()> {
        let changed = self.conn.execute(
            "UPDATE folders SET color = ?2 WHERE id = ?1",
            params![id, safe_color(color)],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("Tag {id} does not exist")));
        }
        Ok(())
    }

    /// Move a tag one slot up or down, swapping sort order with its neighbour.
    pub fn move_folder(&self, id: &str, up: bool) -> Result<()> {
        let mut stmt = self.conn.prepare(
            "SELECT id, sort_order FROM folders ORDER BY sort_order, name COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })?;
        let mut ordered = Vec::new();
        for row in rows {
            ordered.push(row?);
        }
        let Some(index) = ordered.iter().position(|(entry, _)| entry == id) else {
            return Err(Error::NotFound(format!("Tag {id} does not exist")));
        };
        let target = if up {
            index.checked_sub(1)
        } else {
            Some(index + 1).filter(|next| *next < ordered.len())
        };
        let Some(target) = target else {
            return Ok(());
        };
        let (other, _) = ordered[target].clone();
        // Rewrite the whole order so duplicates from older files collapse.
        let mut ids: Vec<String> = ordered.iter().map(|(entry, _)| entry.clone()).collect();
        ids.swap(index, target);
        let tx = self.conn.unchecked_transaction()?;
        for (slot, entry) in ids.iter().enumerate() {
            tx.execute(
                "UPDATE folders SET sort_order = ?2 WHERE id = ?1",
                params![entry, slot as i64],
            )?;
        }
        tx.commit()?;
        let _ = other;
        Ok(())
    }

    /// Rewrite the sidebar order from a drag. Unknown ids are ignored, and
    /// tags the caller did not mention keep their place at the end.
    pub fn reorder_folders(&self, ids: &[String]) -> Result<()> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM folders ORDER BY sort_order, name COLLATE NOCASE")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut known = Vec::new();
        for row in rows {
            known.push(row?);
        }
        let mut order: Vec<String> = Vec::with_capacity(known.len());
        for id in ids {
            if known.iter().any(|entry| entry == id) && !order.iter().any(|entry| entry == id) {
                order.push(id.clone());
            }
        }
        for id in known {
            if !order.iter().any(|entry| entry == &id) {
                order.push(id);
            }
        }
        let tx = self.conn.unchecked_transaction()?;
        for (slot, id) in order.iter().enumerate() {
            tx.execute(
                "UPDATE folders SET sort_order = ?2 WHERE id = ?1",
                params![id, slot as i64],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn rename_folder(&self, id: &str, name: &str) -> Result<()> {
        let name = name.trim();
        if name.is_empty() {
            return Err(Error::Invalid("Give the tag a name".into()));
        }
        let changed = self.conn.execute(
            "UPDATE folders SET name = ?2 WHERE id = ?1",
            params![id, name],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("Tag {id} does not exist")));
        }
        Ok(())
    }

    /// Remove the folder. Its meetings stay in the library, unfiled.
    pub fn delete_folder(&self, id: &str) -> Result<()> {
        // Every descendant loses its parent, not only the direct children, so a
        // deep chain never keeps a dangling parent.
        let mut descendants = vec![id.to_string()];
        let mut cursor = 0;
        while cursor < descendants.len() {
            let current = descendants[cursor].clone();
            cursor += 1;
            let mut stmt = self
                .conn
                .prepare("SELECT id FROM folders WHERE parent_id = ?1")?;
            let rows = stmt.query_map(params![current], |row| row.get::<_, String>(0))?;
            for row in rows {
                let child = row?;
                if !descendants.contains(&child) {
                    descendants.push(child);
                }
            }
        }
        descendants.remove(0);

        let tx = self.conn.unchecked_transaction()?;
        tx.execute(
            "UPDATE meetings SET folder_id = NULL WHERE folder_id = ?1",
            params![id],
        )?;
        for child in &descendants {
            tx.execute(
                "UPDATE folders SET parent_id = NULL WHERE id = ?1",
                params![child],
            )?;
        }
        tx.execute("DELETE FROM folders WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(())
    }

    /// Move a tag under another, or back to the top level. Any depth is
    /// allowed; a cycle is not.
    pub fn set_folder_parent(&self, id: &str, parent: Option<&str>) -> Result<()> {
        if let Some(parent) = parent {
            if parent == id {
                return Err(Error::Invalid("A tag cannot contain itself".into()));
            }
            if !self.folder_exists(parent)? {
                return Err(Error::NotFound("That parent tag is gone".into()));
            }
            if self.folder_descends_from(parent, id)? {
                return Err(Error::Invalid(
                    "A tag cannot move under its own child".into(),
                ));
            }
        }
        let changed = self.conn.execute(
            "UPDATE folders SET parent_id = ?2 WHERE id = ?1",
            params![id, parent],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("Tag {id} does not exist")));
        }
        Ok(())
    }

    fn folder_exists(&self, id: &str) -> Result<bool> {
        Ok(self
            .conn
            .query_row("SELECT 1 FROM folders WHERE id = ?1", params![id], |_| {
                Ok(true)
            })
            .optional()?
            .unwrap_or(false))
    }

    /// True when `child` sits anywhere under `ancestor`. The walk is bounded by
    /// the number of tags, so a corrupt cycle cannot loop forever.
    fn folder_descends_from(&self, child: &str, ancestor: &str) -> Result<bool> {
        let total: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM folders", [], |row| row.get(0))?;
        let mut cursor = Some(child.to_string());
        for _ in 0..=total {
            let Some(current) = cursor else {
                return Ok(false);
            };
            let next: Option<Option<String>> = self
                .conn
                .query_row(
                    "SELECT parent_id FROM folders WHERE id = ?1",
                    params![current],
                    |row| row.get(0),
                )
                .optional()?;
            match next {
                None => return Ok(false),
                Some(next) => {
                    if next.as_deref() == Some(ancestor) {
                        return Ok(true);
                    }
                    cursor = next;
                }
            }
        }
        Ok(true)
    }

    pub fn set_folder(&self, meeting_id: &str, folder: Option<&str>) -> Result<()> {
        let changed = self.conn.execute(
            "UPDATE meetings SET folder_id = ?2 WHERE id = ?1",
            params![meeting_id, folder],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!(
                "Meeting {meeting_id} does not exist"
            )));
        }
        Ok(())
    }

    pub fn detail(&self, id: &str) -> Result<MeetingDetail> {
        let base = self
            .conn
            .query_row(
                "SELECT id, title, started_at, ended_at, duration_ms, language, model, status,
                        summary, enhanced_summary, error, dir, app, user_notes, speakers
                 FROM meetings WHERE id = ?1",
                params![id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, String>(7)?,
                        row.get::<_, Option<String>>(8)?,
                        row.get::<_, Option<String>>(9)?,
                        row.get::<_, Option<String>>(10)?,
                        row.get::<_, String>(11)?,
                        row.get::<_, Option<String>>(12)?,
                        row.get::<_, String>(13)?,
                        row.get::<_, String>(14)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| Error::NotFound(format!("Meeting {id} does not exist")))?;

        let folder_id: Option<String> = self
            .conn
            .query_row(
                "SELECT folder_id FROM meetings WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let dir = base.11.clone();
        let status = base.7.clone();
        let recoverable = can_recover(&dir, &status);
        let mut detail = MeetingDetail {
            id: base.0,
            folder_id,
            title: base.1,
            started_at: base.2,
            ended_at: base.3,
            duration_ms: base.4,
            language: base.5,
            model: base.6,
            status,
            summary: base.8,
            enhanced_summary: base.9,
            error: base.10,
            app: base.12,
            user_notes: base.13,
            speakers: parse_speakers(&base.14),
            audio_present: Path::new(&dir).join("mixed.wav").exists(),
            can_recover: recoverable,
            segments: Vec::new(),
            items: Vec::new(),
        };

        let mut stmt = self.conn.prepare(
            "SELECT idx, start_ms, end_ms, speaker, text FROM segments
             WHERE meeting_id = ?1 ORDER BY idx",
        )?;
        let rows = stmt.query_map(params![id], |row| {
            Ok(TranscriptSegment {
                index: row.get(0)?,
                start_ms: row.get(1)?,
                end_ms: row.get(2)?,
                speaker: row.get(3)?,
                text: row.get(4)?,
            })
        })?;
        for row in rows {
            detail.segments.push(row?);
        }

        let mut stmt = self.conn.prepare(
            "SELECT kind, text, owner, quote, id, done
             FROM items WHERE meeting_id = ?1 ORDER BY id",
        )?;
        let rows = stmt.query_map(params![id], |row| {
            Ok(MeetingItem {
                kind: row.get(0)?,
                text: row.get(1)?,
                owner: row.get(2)?,
                quote: row.get(3)?,
                id: row.get(4)?,
                done: row.get::<_, i64>(5)? != 0,
            })
        })?;
        for row in rows {
            detail.items.push(row?);
        }

        Ok(detail)
    }

    pub fn list_notes(&self) -> Result<Vec<Note>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, title, body, created_at, updated_at, pinned, folder_id
             FROM notes ORDER BY pinned DESC, updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Note {
                id: row.get(0)?,
                title: row.get(1)?,
                body: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
                pinned: row.get::<_, i64>(5)? != 0,
                folder_id: row.get(6)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn upsert_note(&self, note: &Note) -> Result<Note> {
        if note.id.trim().is_empty() {
            return Err(Error::Invalid("A note needs an id".into()));
        }
        self.conn.execute(
            "INSERT INTO notes (id, title, body, created_at, updated_at, pinned, folder_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               body = excluded.body,
               updated_at = excluded.updated_at,
               pinned = excluded.pinned,
               folder_id = excluded.folder_id",
            params![
                note.id,
                note.title,
                note.body,
                note.created_at,
                note.updated_at,
                note.pinned as i64,
                note.folder_id
            ],
        )?;
        Ok(note.clone())
    }

    pub fn set_note_title(&self, id: &str, title: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE notes SET title = ?2 WHERE id = ?1",
            params![id, title],
        )?;
        Ok(())
    }

    pub fn set_note_pinned(&self, id: &str, pinned: bool) -> Result<()> {
        self.conn.execute(
            "UPDATE notes SET pinned = ?2 WHERE id = ?1",
            params![id, pinned as i64],
        )?;
        Ok(())
    }

    pub fn set_note_folder(&self, id: &str, folder_id: Option<&str>) -> Result<()> {
        self.conn.execute(
            "UPDATE notes SET folder_id = ?2 WHERE id = ?1",
            params![id, folder_id],
        )?;
        Ok(())
    }

    pub fn delete_note(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM notes WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// Every meeting with its transcript, items, and notes, for a backup.
    pub fn export_backup(&self) -> Result<BackupData> {
        let mut ids = Vec::new();
        {
            let mut stmt = self
                .conn
                .prepare("SELECT id FROM meetings ORDER BY started_at")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            for row in rows {
                ids.push(row?);
            }
        }

        let mut meetings = Vec::with_capacity(ids.len());
        for id in ids {
            let detail = self.detail(&id)?;
            meetings.push(BackupMeeting {
                id: detail.id,
                folder_id: detail.folder_id,
                title: detail.title,
                started_at: detail.started_at,
                ended_at: detail.ended_at,
                duration_ms: detail.duration_ms,
                language: detail.language,
                model: detail.model,
                status: detail.status,
                summary: detail.summary,
                error: detail.error,
                app: detail.app,
                user_notes: detail.user_notes,
                speakers: detail.speakers,
                segments: detail.segments,
                items: detail
                    .items
                    .into_iter()
                    .map(|item| BackupItem {
                        kind: item.kind,
                        text: item.text,
                        owner: item.owner,
                        quote: item.quote,
                        done: item.done,
                    })
                    .collect(),
            });
        }
        let folders = self
            .list_folders()?
            .into_iter()
            .map(|folder| BackupFolder {
                id: folder.id,
                name: folder.name,
                color: folder.color,
                sort_order: folder.sort_order,
                parent_id: folder.parent_id,
            })
            .collect();

        Ok(BackupData { folders, meetings })
    }

    /// Add meetings that are missing. Existing ids are left untouched.
    pub fn import_backup(&self, data: &BackupData, meetings_root: &Path) -> Result<ImportOutcome> {
        // Meeting ids become folder names. A backup is untrusted input, so
        // reject anything that is not a UUID before writing rows or folders.
        if data
            .meetings
            .iter()
            .any(|meeting| Uuid::parse_str(&meeting.id).is_err())
        {
            return Err(Error::Invalid(
                "The backup contains an invalid meeting id".into(),
            ));
        }
        if data
            .folders
            .iter()
            .any(|folder| Uuid::parse_str(&folder.id).is_err())
        {
            return Err(Error::Invalid(
                "The backup contains an invalid folder id".into(),
            ));
        }

        let tx = self.conn.unchecked_transaction()?;

        // Folders come first so a meeting can point at one on insert.
        let created = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        // A pre-tags-color archive has zeros everywhere; keep its own order
        // instead of stacking every tag at the top.
        let unordered = data.folders.iter().all(|folder| folder.sort_order == 0);
        for (position, folder) in data.folders.iter().enumerate() {
            let order = if unordered {
                position as i64
            } else {
                folder.sort_order
            };
            tx.execute(
                "INSERT OR IGNORE INTO folders (id, name, color, sort_order, created_at, parent_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    folder.id,
                    folder.name,
                    safe_color(&folder.color),
                    order,
                    created,
                    folder.parent_id
                ],
            )?;
        }

        let mut imported = 0;
        let mut skipped = 0;
        let mut imported_ids = Vec::new();

        for meeting in &data.meetings {
            let exists: bool = tx
                .query_row(
                    "SELECT 1 FROM meetings WHERE id = ?1",
                    params![meeting.id],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false);
            if exists {
                skipped += 1;
                continue;
            }

            let dir = meetings_root.join(&meeting.id);
            let speakers = serde_json::to_string(&meeting.speakers)?;
            tx.execute(
                "INSERT INTO meetings
                 (id, title, started_at, ended_at, duration_ms, language, model, status,
                  summary, error, dir, app, user_notes, speakers, folder_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                params![
                    meeting.id,
                    meeting.title,
                    meeting.started_at,
                    meeting.ended_at,
                    meeting.duration_ms,
                    meeting.language,
                    meeting.model,
                    meeting.status,
                    meeting.summary,
                    meeting.error,
                    dir.to_string_lossy(),
                    meeting.app,
                    meeting.user_notes,
                    speakers,
                    meeting.folder_id,
                ],
            )?;

            {
                let mut segment = tx.prepare(
                    "INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )?;
                let mut index = tx.prepare(
                    "INSERT INTO segments_fts (text, meeting_id, idx) VALUES (?1, ?2, ?3)",
                )?;
                for entry in &meeting.segments {
                    segment.execute(params![
                        meeting.id,
                        entry.index,
                        entry.start_ms,
                        entry.end_ms,
                        entry.speaker,
                        entry.text
                    ])?;
                    index.execute(params![entry.text, meeting.id, entry.index])?;
                }
            }

            {
                let mut item = tx.prepare(
                    "INSERT INTO items (meeting_id, kind, text, owner, quote, done)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )?;
                for entry in &meeting.items {
                    item.execute(params![
                        meeting.id,
                        entry.kind,
                        entry.text,
                        entry.owner,
                        entry.quote,
                        entry.done as i64
                    ])?;
                }
            }

            imported += 1;
            imported_ids.push(meeting.id.clone());
        }

        tx.commit()?;
        Ok(ImportOutcome {
            imported,
            skipped,
            imported_ids,
        })
    }

    /// Summaries for the most recent meetings, for a library-wide question.
    pub fn recent_summaries(&self, limit: usize, folder: Option<&str>) -> Result<Vec<SummaryRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, title, summary FROM meetings
             WHERE summary IS NOT NULL AND TRIM(summary) <> ''
               AND (?2 IS NULL OR folder_id = ?2)
             ORDER BY started_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64, folder], |row| {
            Ok(SummaryRow {
                id: row.get(0)?,
                title: row.get(1)?,
                summary: row.get(2)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// Transcript lines that contain any of the words, ranked by relevance.
    ///
    /// The full text index handles the normal path. A query that the index
    /// rejects falls back to a substring scan, so a stray character never
    /// breaks the answer.
    pub fn segment_matches(
        &self,
        words: &[String],
        limit: usize,
        folder: Option<&str>,
    ) -> Result<Vec<SegmentHit>> {
        if let Some(expression) = fts_query(words) {
            if let Ok(hits) = self.segment_matches_indexed(&expression, limit, folder) {
                return Ok(hits);
            }
        }
        self.segment_matches_scan(words, limit, folder)
    }

    fn segment_matches_indexed(
        &self,
        expression: &str,
        limit: usize,
        folder: Option<&str>,
    ) -> Result<Vec<SegmentHit>> {
        let mut stmt = self.conn.prepare(
            "SELECT f.meeting_id, m.title, s.start_ms, f.text
             FROM segments_fts f
             JOIN meetings m ON m.id = f.meeting_id
             JOIN segments s ON s.meeting_id = f.meeting_id AND s.idx = f.idx
             WHERE segments_fts MATCH ?1
               AND (?3 IS NULL OR m.folder_id = ?3)
             ORDER BY rank
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![expression, limit as i64, folder], |row| {
            Ok(SegmentHit {
                meeting_id: row.get(0)?,
                title: row.get(1)?,
                start_ms: row.get(2)?,
                text: row.get(3)?,
            })
        })?;
        let mut hits = Vec::new();
        for row in rows {
            hits.push(row?);
        }
        Ok(hits)
    }

    fn segment_matches_scan(
        &self,
        words: &[String],
        limit: usize,
        folder: Option<&str>,
    ) -> Result<Vec<SegmentHit>> {
        let mut hits: Vec<SegmentHit> = Vec::new();
        let mut stmt = self.conn.prepare(
            "SELECT s.meeting_id, m.title, s.start_ms, s.text
             FROM segments s JOIN meetings m ON m.id = s.meeting_id
             WHERE s.text LIKE ?1
               AND (?3 IS NULL OR m.folder_id = ?3)
             ORDER BY m.started_at DESC, s.idx
             LIMIT ?2",
        )?;
        for word in words {
            let needle = format!("%{}%", word.trim());
            if word.trim().len() < 3 {
                continue;
            }
            let rows = stmt.query_map(params![needle, limit as i64, folder], |row| {
                Ok(SegmentHit {
                    meeting_id: row.get(0)?,
                    title: row.get(1)?,
                    start_ms: row.get(2)?,
                    text: row.get(3)?,
                })
            })?;
            for row in rows {
                let hit = row?;
                if !hits.iter().any(|existing| {
                    existing.meeting_id == hit.meeting_id && existing.start_ms == hit.start_ms
                }) {
                    hits.push(hit);
                }
            }
        }
        Ok(hits)
    }

    pub fn stats(&self) -> Result<DashboardStats> {
        let (meetings, total_ms): (i64, i64) = self.conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(duration_ms), 0) FROM meetings",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let words: i64 = self.conn.query_row(
            "SELECT COALESCE(SUM(LENGTH(TRIM(text)) - LENGTH(REPLACE(TRIM(text), ' ', '')) + 1), 0)
             FROM segments",
            [],
            |row| row.get(0),
        )?;
        let (actions, decisions): (i64, i64) = self.conn.query_row(
            "SELECT
                COALESCE(SUM(CASE WHEN kind = 'action' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN kind = 'decision' THEN 1 ELSE 0 END), 0)
             FROM items",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;

        let mut stmt = self
            .conn
            .prepare("SELECT DISTINCT language FROM meetings ORDER BY language")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut languages = Vec::new();
        for row in rows {
            languages.push(row?);
        }

        Ok(DashboardStats {
            meetings,
            total_ms,
            words,
            actions,
            decisions,
            languages,
        })
    }

    pub fn unfinished(&self) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM meetings WHERE status IN (?1, ?2, ?3)")?;
        let rows = stmt.query_map(
            params![STATUS_RECORDING, STATUS_TRANSCRIBING, STATUS_SUMMARIZING],
            |row| row.get::<_, String>(0),
        )?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }
}

/// Only a plain hex swatch is stored; anything else clears the color.
fn safe_color(color: &str) -> &str {
    let trimmed = color.trim();
    let valid = trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit());
    if valid {
        trimmed
    } else {
        ""
    }
}

/// FTS5 expression: each word as a prefix, joined with OR.
fn fts_query(words: &[String]) -> Option<String> {
    let terms: Vec<String> = words
        .iter()
        .filter(|word| !word.is_empty() && word.chars().all(|c| c.is_alphanumeric()))
        .map(|word| format!("\"{word}\"*"))
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" OR "))
    }
}

fn parse_speakers(text: &str) -> BTreeMap<String, String> {
    let parsed: BTreeMap<String, String> = serde_json::from_str(text).unwrap_or_default();
    parsed
        .into_iter()
        .filter(|(label, name)| !label.trim().is_empty() && !name.trim().is_empty())
        .collect()
}

fn can_recover(dir: &str, status: &str) -> bool {
    if status != STATUS_FAILED && status != STATUS_RECORDING {
        return false;
    }
    let root = Path::new(dir);
    let mixed = root.join("mixed.wav");
    if mixed.exists() {
        // A kill during the final mix leaves zero sizes; the header is repairable.
        return crate::audio::wav::declared_data_bytes(&mixed)
            .map(|bytes| bytes == 0)
            .unwrap_or(false);
    }
    root.join("mic.wav").exists() || root.join("system.wav").exists()
}

/// One stored chat message. `sources` travels as JSON so a saved thread can
/// still show where an answer came from.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTurn {
    pub id: i64,
    pub thread: String,
    pub role: String,
    pub content: String,
    pub sources: Option<String>,
    pub created_at: String,
}

impl Store {
    /// Append one message to a thread. Threads are named by the caller.
    pub fn append_chat_turn(
        &self,
        thread: &str,
        role: &str,
        content: &str,
        sources: Option<&str>,
    ) -> Result<StoredTurn> {
        let created = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        self.conn.execute(
            "INSERT INTO chat_turns (thread, role, content, sources, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![thread, role, content, sources, created],
        )?;
        Ok(StoredTurn {
            id: self.conn.last_insert_rowid(),
            thread: thread.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            sources: sources.map(str::to_string),
            created_at: created,
        })
    }

    /// The newest turns of one thread, oldest first, so a page can replay it.
    pub fn chat_thread(&self, thread: &str, limit: i64) -> Result<Vec<StoredTurn>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, thread, role, content, sources, created_at
             FROM chat_turns WHERE thread = ?1 ORDER BY id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![thread, limit], |row| {
            Ok(StoredTurn {
                id: row.get(0)?,
                thread: row.get(1)?,
                role: row.get(2)?,
                content: row.get(3)?,
                sources: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        out.reverse();
        Ok(out)
    }

    /// Drop every turn from `keep` onward. Editing a question or retrying an
    /// answer leaves one branch, not the old answer under the new one.
    pub fn truncate_chat_thread(&self, thread: &str, keep: usize) -> Result<()> {
        let ids: Vec<i64> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id FROM chat_turns WHERE thread = ?1 ORDER BY id")?;
            let rows = stmt.query_map(params![thread], |row| row.get(0))?;
            let mut ids = Vec::new();
            for row in rows {
                ids.push(row?);
            }
            ids
        };
        let Some(first) = ids.get(keep) else {
            return Ok(());
        };
        self.conn.execute(
            "DELETE FROM chat_turns WHERE thread = ?1 AND id >= ?2",
            params![thread, first],
        )?;
        self.conn.execute(
            "UPDATE chat_conversations SET updated_at = ?2 WHERE id = ?1",
            params![
                thread,
                chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
            ],
        )?;
        Ok(())
    }
}

/// A chat title is a label, not a sentence: first line, six words, 48 chars.
fn concise_title(question: &str) -> String {
    let line = question.lines().next().unwrap_or("").trim();
    let mut title = line
        .split_whitespace()
        .take(6)
        .collect::<Vec<_>>()
        .join(" ");
    if title.chars().count() > 48 {
        title = title.chars().take(48).collect();
    }
    title
        .trim_end_matches(['.', ',', '?', '!', ';', ':'])
        .trim()
        .to_string()
}

/// One saved conversation, as a history list needs it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub scope: String,
    pub title: String,
    pub updated_at: String,
    pub pinned: bool,
    /// Folder the chat is filed under, if any.
    pub folder_id: Option<String>,
}

impl Store {
    /// Start a conversation. The first question becomes its title.
    pub fn create_conversation(&self, scope: &str, title: &str) -> Result<Conversation> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let title = concise_title(title);
        let title = if title.is_empty() {
            "New chat".to_string()
        } else {
            title
        };
        self.conn.execute(
            "INSERT INTO chat_conversations (id, scope, title, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)",
            params![id, scope, title, now],
        )?;
        Ok(Conversation {
            id,
            scope: scope.to_string(),
            title,
            updated_at: now,
            pinned: false,
            folder_id: None,
        })
    }

    /// Conversations for one scope, newest first.
    pub fn conversations(&self, scope: &str, limit: i64) -> Result<Vec<Conversation>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, scope, title, updated_at, pinned, folder_id
             FROM chat_conversations
             WHERE scope = ?1 ORDER BY pinned DESC, updated_at DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![scope, limit], |row| {
            Ok(Conversation {
                id: row.get(0)?,
                scope: row.get(1)?,
                title: row.get(2)?,
                updated_at: row.get(3)?,
                pinned: row.get::<_, i64>(4)? != 0,
                folder_id: row.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// Renaming keeps the sort position: a title edit is not activity.
    pub fn rename_conversation(&self, id: &str, title: &str) -> Result<()> {
        let title = concise_title(title);
        self.conn.execute(
            "UPDATE chat_conversations SET title = ?2 WHERE id = ?1",
            params![id, title],
        )?;
        Ok(())
    }

    pub fn set_conversation_pinned(&self, id: &str, pinned: bool) -> Result<()> {
        self.conn.execute(
            "UPDATE chat_conversations SET pinned = ?2 WHERE id = ?1",
            params![id, pinned as i64],
        )?;
        Ok(())
    }

    pub fn set_conversation_folder(&self, id: &str, folder_id: Option<&str>) -> Result<()> {
        self.conn.execute(
            "UPDATE chat_conversations SET folder_id = ?2 WHERE id = ?1",
            params![id, folder_id],
        )?;
        Ok(())
    }

    /// Touch a conversation so the newest one sorts first.
    pub fn touch_conversation(&self, id: &str) -> Result<()> {
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        self.conn.execute(
            "UPDATE chat_conversations SET updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
        Ok(())
    }

    pub fn delete_conversation(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM chat_turns WHERE thread = ?1", params![id])?;
        self.conn
            .execute("DELETE FROM chat_conversations WHERE id = ?1", params![id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_meeting(id: &str) -> NewMeeting {
        NewMeeting {
            id: id.to_string(),
            title: "Design review".into(),
            started_at: "2026-01-10T10:00:00Z".into(),
            language: "en".into(),
            dir: "/tmp/meetings".into(),
            app: Some("Zoom".into()),
        }
    }

    fn segment(index: i64, text: &str) -> TranscriptSegment {
        TranscriptSegment {
            index,
            start_ms: index * 1000,
            end_ms: index * 1000 + 1000,
            speaker: "Speaker 1".into(),
            text: text.into(),
        }
    }

    #[test]
    fn stores_and_reads_a_meeting() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .finish_recording("m1", "2026-01-10T10:30:00Z", 1_800_000)
            .unwrap();
        store
            .replace_segments("m1", &[segment(0, "We ship the beta on Friday.")])
            .unwrap();

        let detail = store.detail("m1").unwrap();
        assert_eq!(detail.title, "Design review");
        assert_eq!(detail.duration_ms, 1_800_000);
        assert_eq!(detail.status, STATUS_TRANSCRIBED);
        assert_eq!(detail.segments.len(), 1);
        assert!(!detail.audio_present);
    }

    #[test]
    fn search_matches_title_and_transcript() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .insert_meeting(&NewMeeting {
                title: "Budget".into(),
                ..sample_meeting("m2")
            })
            .unwrap();
        store
            .replace_segments("m1", &[segment(0, "The rollout needs legal review.")])
            .unwrap();

        assert_eq!(store.list_meetings("", None).unwrap().len(), 2);
        assert_eq!(store.list_meetings("design", None).unwrap().len(), 1);
        let hits = store.list_meetings("legal", None).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "m1");
        assert!(store
            .list_meetings("nothing here", None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn replacing_segments_drops_old_rows() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_segments("m1", &[segment(0, "first"), segment(1, "second")])
            .unwrap();
        store.replace_segments("m1", &[segment(0, "only")]).unwrap();
        let detail = store.detail("m1").unwrap();
        assert_eq!(detail.segments.len(), 1);
        assert_eq!(detail.segments[0].text, "only");
    }

    #[test]
    fn summary_and_items_mark_the_meeting_ready() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_items(
                "m1",
                &[
                    NewItem {
                        kind: "action".into(),
                        text: "Send the spec".into(),
                        owner: Some("Ana".into()),
                        quote: Some("I will send the spec".into()),
                    },
                    NewItem {
                        kind: "decision".into(),
                        text: "Ship on Friday".into(),
                        owner: None,
                        quote: None,
                    },
                ],
            )
            .unwrap();
        store.set_summary("m1", "The team agreed to ship.").unwrap();

        let detail = store.detail("m1").unwrap();
        assert_eq!(detail.status, STATUS_READY);
        assert_eq!(detail.items.len(), 2);
        assert_eq!(store.stats().unwrap().actions, 1);
        assert_eq!(store.stats().unwrap().decisions, 1);
    }

    #[test]
    fn stores_user_notes_and_speaker_names() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .set_user_notes("m1", "Ask legal about the license.")
            .unwrap();
        store
            .set_speakers(
                "m1",
                &BTreeMap::from([("Speaker 1".to_string(), "Ana".to_string())]),
            )
            .unwrap();

        let detail = store.detail("m1").unwrap();
        assert_eq!(detail.user_notes, "Ask legal about the license.");
        assert_eq!(
            detail.speakers.get("Speaker 1").map(String::as_str),
            Some("Ana")
        );
    }

    #[test]
    fn the_index_follows_segment_writes() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_segments(
                "m1",
                &[
                    segment(0, "The budget needs legal review."),
                    segment(1, "Ship it."),
                ],
            )
            .unwrap();

        let hits = store
            .segment_matches(&["legal".to_string()], 10, None)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].text, "The budget needs legal review.");

        // Replacing the transcript updates the index without stale rows.
        store
            .replace_segments("m1", &[segment(0, "Only this remains.")])
            .unwrap();
        assert!(store
            .segment_matches(&["legal".to_string()], 10, None)
            .unwrap()
            .is_empty());
        assert_eq!(
            store
                .segment_matches(&["remain".to_string()], 10, None)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn deleting_a_meeting_clears_its_index_rows() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_segments("m1", &[segment(0, "We ship on Friday.")])
            .unwrap();
        store.delete_meeting("m1").unwrap();

        assert!(store
            .segment_matches(&["friday".to_string()], 10, None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn bad_index_input_falls_back_to_a_scan() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_segments("m1", &[segment(0, "legal review")])
            .unwrap();

        // Punctuation keeps the word out of the index expression; the scan
        // then searches the literal text and finds nothing.
        assert!(fts_query(&["legal!".to_string()]).is_none());
        assert!(store
            .segment_matches(&["legal!".to_string()], 10, None)
            .unwrap()
            .is_empty());
        assert_eq!(
            store
                .segment_matches(&["legal".to_string()], 10, None)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn chat_helpers_find_summaries_and_segments() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_segments("m1", &[segment(0, "The budget needs legal review.")])
            .unwrap();
        store
            .set_summary("m1", "We cut the tooling budget.")
            .unwrap();

        let summaries = store.recent_summaries(10, None).unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].title, "Design review");

        let hits = store
            .segment_matches(&["legal".to_string()], 10, None)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].meeting_id, "m1");
        assert!(store
            .segment_matches(&["absent".to_string()], 10, None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn renames_a_meeting() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();

        store.rename_meeting("m1", "  Budget review ").unwrap();
        assert_eq!(store.detail("m1").unwrap().title, "Budget review");
        assert!(store.rename_meeting("m1", "   ").is_err());
    }

    #[test]
    fn action_items_can_be_checked_off() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_items(
                "m1",
                &[NewItem {
                    kind: "action".into(),
                    text: "Send the spec".into(),
                    owner: None,
                    quote: None,
                }],
            )
            .unwrap();

        let item = store.detail("m1").unwrap().items[0].clone();
        assert!(!item.done);
        store.set_item_done("m1", item.id, true).unwrap();
        assert!(store.detail("m1").unwrap().items[0].done);
        store.set_item_done("m1", item.id, false).unwrap();
        assert!(!store.detail("m1").unwrap().items[0].done);
        assert!(store.set_item_done("m1", 9_999, true).is_err());
    }

    #[test]
    fn a_failed_note_settles_the_row() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .finish_recording("m1", "2026-01-10T10:30:00Z", 1_000)
            .unwrap();
        store.set_status("m1", STATUS_SUMMARIZING).unwrap();

        store
            .set_error("m1", "The agent returned an empty answer")
            .unwrap();
        let detail = store.detail("m1").unwrap();
        assert_eq!(detail.status, STATUS_FAILED);
        assert!(store.unfinished().unwrap().is_empty());
    }

    #[test]
    fn chunks_round_trip_and_invalidate() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store.set_summary("m1", "Ship on Friday.").unwrap();

        let chunks = vec![
            crate::semantic::Chunk {
                start_ms: None,
                end_ms: None,
                text: "Design review\nShip on Friday.".into(),
            },
            crate::semantic::Chunk {
                start_ms: Some(65_000),
                end_ms: Some(70_000),
                text: "[1:05] Speaker 1: I will send the spec.".into(),
            },
        ];
        let ids = store.replace_chunks("m1", &chunks).unwrap();
        assert_eq!(ids.len(), 2);
        assert_eq!(store.embedded_chunk_count().unwrap(), 0);
        assert_eq!(
            store.meetings_needing_chunks().unwrap(),
            vec!["m1".to_string()]
        );

        store.mark_chunks_embedded(&ids).unwrap();
        assert_eq!(store.embedded_chunk_count().unwrap(), 2);
        assert!(store.meetings_needing_chunks().unwrap().is_empty());

        let rows = store.chunk_rows(&ids, None).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].start_ms, Some(65_000));
        assert_eq!(rows[1].title, "Design review");

        store.reset_embedded().unwrap();
        assert_eq!(store.embedded_chunk_count().unwrap(), 0);

        let stale = store.invalidate_chunks("m1").unwrap();
        assert_eq!(stale, ids);
        assert!(store.chunk_rows(&ids, None).unwrap().is_empty());
    }

    #[test]
    fn keeps_the_meeting_language_after_a_recovery() {
        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                language: "es".into(),
                ..sample_meeting("m1")
            })
            .unwrap();
        store.finish_recovered("m1", 5_000).unwrap();
        assert_eq!(store.detail("m1").unwrap().language, "es");
    }

    #[test]
    fn unfinished_lists_recording_rows() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .insert_meeting(&NewMeeting {
                id: "m2".into(),
                ..sample_meeting("m2")
            })
            .unwrap();
        store
            .finish_recording("m2", "2026-01-10T10:30:00Z", 1_000)
            .unwrap();

        let ids = store.unfinished().unwrap();
        assert_eq!(ids, vec!["m1".to_string()]);
    }

    #[test]
    fn detects_source_audio_left_by_a_crash() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("mic.wav"), b"stub").unwrap();

        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                dir: dir.path().to_string_lossy().into_owned(),
                ..sample_meeting("m1")
            })
            .unwrap();

        assert!(store.detail("m1").unwrap().can_recover);
        store
            .finish_recording("m1", "2026-01-10T10:30:00Z", 1_000)
            .unwrap();
        assert!(!store.detail("m1").unwrap().can_recover);
    }

    #[test]
    fn deleting_a_meeting_removes_its_chat() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                dir: dir.path().to_string_lossy().into_owned(),
                ..sample_meeting("m1")
            })
            .unwrap();
        let chat = store
            .create_conversation("meeting:m1", "What happened?")
            .unwrap();
        store
            .append_chat_turn(&chat.id, "user", "What happened?", None)
            .unwrap();

        store.delete_meeting("m1").unwrap();
        assert!(store.conversations("meeting:m1", 20).unwrap().is_empty());
        assert!(store.chat_thread(&chat.id, 20).unwrap().is_empty());
    }

    #[test]
    fn truncating_a_thread_keeps_the_edited_prefix() {
        let store = Store::in_memory().unwrap();
        let chat = store.create_conversation("library", "Q1").unwrap();
        for (role, text) in [
            ("user", "Q1"),
            ("assistant", "A1"),
            ("user", "Q2"),
            ("assistant", "A2"),
        ] {
            store.append_chat_turn(&chat.id, role, text, None).unwrap();
        }

        // Editing Q2 keeps Q1 and A1 only.
        store.truncate_chat_thread(&chat.id, 2).unwrap();
        let left = store.chat_thread(&chat.id, 20).unwrap();
        assert_eq!(left.len(), 2);
        assert_eq!(left[1].content, "A1");

        // Keeping everything is a no-op, not a wipe.
        store.truncate_chat_thread(&chat.id, 99).unwrap();
        assert_eq!(store.chat_thread(&chat.id, 20).unwrap().len(), 2);
    }

    #[test]
    fn a_chat_title_is_short_and_labelled() {
        let store = Store::in_memory().unwrap();
        let chat = store
            .create_conversation(
                "library",
                "Can you show me every decision we made about the launch plan?",
            )
            .unwrap();
        assert_eq!(chat.title, "Can you show me every decision");
        assert!(!chat.title.ends_with('?'));

        let chat = store
            .create_conversation(
                "library",
                "One longwordthatneedsatrimbecauseitiswiderthanfortyeightcharacters",
            )
            .unwrap();
        assert!(chat.title.chars().count() <= 48);
    }

    #[test]
    fn pinned_chats_and_notes_sort_first_and_keep_their_tag() {
        let store = Store::in_memory().unwrap();
        let first = store.create_conversation("library", "First").unwrap();
        let second = store.create_conversation("library", "Second").unwrap();
        store.set_conversation_pinned(&first.id, true).unwrap();
        let list = store.conversations("library", 20).unwrap();
        assert_eq!(list[0].id, first.id);
        assert!(list[0].pinned);

        store
            .set_conversation_folder(&first.id, Some("tag-1"))
            .unwrap();
        store.rename_conversation(&first.id, "Renamed").unwrap();
        let list = store.conversations("library", 20).unwrap();
        assert_eq!(list[0].folder_id.as_deref(), Some("tag-1"));
        assert_eq!(list[0].title, "Renamed");
        assert_eq!(list[1].id, second.id);

        let note = |id: &str, title: &str| crate::store::Note {
            id: id.to_string(),
            title: title.to_string(),
            body: String::new(),
            created_at: "2026-12-01T10:00:00Z".to_string(),
            updated_at: "2026-12-01T10:00:00Z".to_string(),
            pinned: false,
            folder_id: None,
        };
        store.upsert_note(&note("a", "A")).unwrap();
        store.upsert_note(&note("b", "B")).unwrap();
        store.set_note_pinned("a", true).unwrap();
        store.set_note_folder("a", Some("tag-1")).unwrap();
        let notes = store.list_notes().unwrap();
        assert_eq!(notes[0].id, "a");
        assert!(notes[0].pinned);
        assert_eq!(notes[0].folder_id.as_deref(), Some("tag-1"));
    }

    #[test]
    fn conversations_list_newest_first_and_delete_their_turns() {
        let store = Store::in_memory().unwrap();
        let first = store
            .create_conversation("library", "What did we ship?")
            .unwrap();
        let second = store
            .create_conversation("library", "Who owns the beta?")
            .unwrap();
        store.touch_conversation(&first.id).unwrap();
        store
            .append_chat_turn(&first.id, "user", "Question", None)
            .unwrap();

        let list = store.conversations("library", 20).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, first.id, "touched conversation sorts first");
        assert_eq!(list[1].id, second.id);
        assert!(store.conversations("meeting:x", 20).unwrap().is_empty());

        store.delete_conversation(&first.id).unwrap();
        assert!(store.chat_thread(&first.id, 50).unwrap().is_empty());
        assert_eq!(store.conversations("library", 20).unwrap().len(), 1);
    }

    #[test]
    fn a_chat_thread_replays_in_order_and_clears() {
        let store = Store::in_memory().unwrap();
        store
            .append_chat_turn("home", "user", "What did we ship?", None)
            .unwrap();
        store
            .append_chat_turn(
                "home",
                "assistant",
                "The beta.",
                Some("[{\"title\":\"Sync\"}]"),
            )
            .unwrap();
        let turns = store.chat_thread("home", 50).unwrap();
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[0].role, "user");
        assert_eq!(turns[1].content, "The beta.");
        assert!(turns[1].sources.is_some());
        store.delete_conversation("home").unwrap();
        assert!(store.chat_thread("home", 50).unwrap().is_empty());
    }

    #[test]
    fn a_backup_written_before_folders_still_parses() {
        let data: BackupData = serde_json::from_str(r#"{"meetings":[]}"#).unwrap();
        assert!(data.folders.is_empty());
    }

    #[test]
    fn tags_keep_their_color_and_order_through_a_backup() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        let design = store.create_folder("Design", "#8aa891", None).unwrap();
        let ops = store.create_folder("Ops", "#b8807a", None).unwrap();
        assert!(design.sort_order < ops.sort_order);
        store.move_folder(&ops.id, true).unwrap();
        let ordered: Vec<String> = store
            .list_folders()
            .unwrap()
            .into_iter()
            .map(|folder| folder.name)
            .collect();
        assert_eq!(ordered, vec!["Ops", "Design"]);

        let data = store.export_backup().unwrap();
        let restored = Store::in_memory().unwrap();
        restored.import_backup(&data, dir.path()).unwrap();
        let tags = restored.list_folders().unwrap();
        assert_eq!(tags[0].name, "Ops");
        assert_eq!(tags[0].color, "#b8807a");
        assert_eq!(tags[1].color, "#8aa891");
    }

    #[test]
    fn tags_nest_to_any_depth_and_refuse_a_cycle() {
        let store = Store::in_memory().unwrap();
        let work = store.create_folder("Work", "", None).unwrap();
        let clients = store.create_folder("Clients", "", Some(&work.id)).unwrap();
        let acme = store.create_folder("Acme", "", Some(&clients.id)).unwrap();
        assert_eq!(acme.parent_id.as_deref(), Some(clients.id.as_str()));

        // A tag cannot move under itself or under its own descendant.
        assert!(store.set_folder_parent(&work.id, Some(&work.id)).is_err());
        assert!(store.set_folder_parent(&work.id, Some(&acme.id)).is_err());
        let work_after = store
            .list_folders()
            .unwrap()
            .into_iter()
            .find(|folder| folder.id == work.id)
            .unwrap();
        assert!(work_after.parent_id.is_none());

        // A sibling can move under a deeper tag.
        let other = store.create_folder("Other", "", None).unwrap();
        store.set_folder_parent(&other.id, Some(&acme.id)).unwrap();

        // Moving back to the top level works from any depth.
        store.set_folder_parent(&acme.id, None).unwrap();
        store.delete_folder(&work.id).unwrap();
        let after = store.list_folders().unwrap();
        assert_eq!(after.len(), 3);
        let parent_of = |id: &str| {
            after
                .iter()
                .find(|folder| folder.id == id)
                .and_then(|folder| folder.parent_id.clone())
        };
        // Deleting Work orphans the whole subtree below it.
        assert_eq!(parent_of(&clients.id), None);
        // `other` moved under Acme, which is untouched by that delete.
        assert_eq!(parent_of(&other.id).as_deref(), Some(acme.id.as_str()));
    }

    #[test]
    fn a_drag_rewrites_the_whole_tag_order() {
        let store = Store::in_memory().unwrap();
        let a = store.create_folder("A", "", None).unwrap();
        let b = store.create_folder("B", "", None).unwrap();
        let c = store.create_folder("C", "", None).unwrap();

        store
            .reorder_folders(&[c.id.clone(), a.id.clone(), b.id.clone()])
            .unwrap();
        let names: Vec<String> = store
            .list_folders()
            .unwrap()
            .into_iter()
            .map(|folder| folder.name)
            .collect();
        assert_eq!(names, vec!["C", "A", "B"]);

        // A partial list keeps the unmentioned tag instead of dropping it.
        store.reorder_folders(&[b.id]).unwrap();
        let names: Vec<String> = store
            .list_folders()
            .unwrap()
            .into_iter()
            .map(|folder| folder.name)
            .collect();
        assert_eq!(names, vec!["B", "C", "A"]);
    }

    #[test]
    fn an_archive_without_tag_colors_keeps_its_order() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        let first = uuid::Uuid::new_v4().to_string();
        let second = uuid::Uuid::new_v4().to_string();
        let data: BackupData = serde_json::from_value(serde_json::json!({
            "meetings": [],
            "folders": [
                { "id": first, "name": "One" },
                { "id": second, "name": "Two" }
            ]
        }))
        .unwrap();
        store.import_backup(&data, dir.path()).unwrap();
        let tags = store.list_folders().unwrap();
        assert_eq!(tags[0].name, "One");
        assert_eq!(tags[0].color, "");
        assert_eq!(tags[1].name, "Two");
    }

    #[test]
    fn folders_file_meetings_and_keep_them_on_delete() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                dir: dir.path().to_string_lossy().into_owned(),
                ..sample_meeting("m1")
            })
            .unwrap();

        let folder = store.create_folder("Customers", "", None).unwrap();
        assert_eq!(store.list_folders().unwrap()[0].count, 0);

        store.set_folder("m1", Some(&folder.id)).unwrap();
        assert_eq!(store.list_folders().unwrap()[0].count, 1);
        assert_eq!(store.list_meetings("", Some(&folder.id)).unwrap().len(), 1);
        assert_eq!(store.list_meetings("", None).unwrap().len(), 1);

        store.delete_folder(&folder.id).unwrap();
        assert!(store.list_folders().unwrap().is_empty());
        assert_eq!(store.list_meetings("", None).unwrap().len(), 1);
        assert!(store.detail("m1").unwrap().folder_id.is_none());
    }

    #[test]
    fn a_recovered_recording_settles_from_its_own_length() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                dir: dir.path().to_string_lossy().into_owned(),
                ..sample_meeting("m1")
            })
            .unwrap();

        store.finish_recovered("m1", 90_000).unwrap();
        let detail = store.detail("m1").unwrap();
        assert_eq!(detail.status, "recorded");
        assert_eq!(detail.duration_ms, 90_000);
        assert_eq!(
            detail.ended_at.as_deref(),
            Some("2026-01-10T10:01:30Z"),
            "end time must be start plus length, not launch time"
        );
        assert!(!detail.can_recover);
    }

    #[test]
    fn offers_recovery_for_a_mix_a_kill_left_unfinished() {
        let dir = tempfile::tempdir().unwrap();
        let mixed = dir.path().join("mixed.wav");
        crate::audio::wav::write_mono(&mixed, 16_000, &[0.1, 0.2]).unwrap();

        use std::io::{Seek, SeekFrom, Write};
        let mut file = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&mixed)
            .unwrap();
        file.seek(SeekFrom::Start(4)).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.seek(SeekFrom::Start(40)).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();

        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                dir: dir.path().to_string_lossy().into_owned(),
                ..sample_meeting("m1")
            })
            .unwrap();
        assert!(store.detail("m1").unwrap().can_recover);

        crate::audio::wav::repair_header(&mixed).unwrap();
        assert!(!store.detail("m1").unwrap().can_recover);
    }

    #[test]
    fn deletes_meetings_and_their_rows() {
        let store = Store::in_memory().unwrap();
        store.insert_meeting(&sample_meeting("m1")).unwrap();
        store
            .replace_segments("m1", &[segment(0, "hello")])
            .unwrap();
        store.delete_meeting("m1").unwrap();
        assert!(store.detail("m1").is_err());
        assert_eq!(store.stats().unwrap().meetings, 0);
    }

    #[test]
    fn missing_meeting_reports_not_found() {
        let store = Store::in_memory().unwrap();
        let error = store.detail("nope").unwrap_err();
        assert!(matches!(error, Error::NotFound(_)));
    }
}
