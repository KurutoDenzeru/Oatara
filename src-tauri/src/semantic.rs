//! Local semantic search: multilingual E5 embeddings and a usearch HNSW graph.
//!
//! Both the model and the index live in the app data folder. A question is
//! embedded on this Mac, the graph returns nearby transcript chunks, and chat
//! fuses those with the keyword hits it already had.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use fastembed::{EmbeddingModel, TextEmbedding, TextInitOptions};
use usearch::{Index, IndexOptions, MetricKind, ScalarKind};

use crate::error::{Error, Result};
use crate::export::timestamp;
use crate::store::MeetingDetail;

/// Multilingual E5 small.
pub const DIM: usize = 384;

/// Target characters in one chunk. The model truncates at 512 tokens, so a
/// chunk stays well below that.
const CHUNK_CHARS: usize = 900;
const CHUNK_OVERLAP_CHARS: usize = 160;
const BATCH: usize = 16;
const CONNECTIVITY: usize = 16;
const EXPANSION_ADD: usize = 128;
const EXPANSION_SEARCH: usize = 96;

/// The multilingual E5 small files fastembed reads, plus the ONNX external
/// weights it expects beside the graph.
const MODEL_REPO: &str = "intfloat/multilingual-e5-small";
const MODEL_FILES: [&str; 5] = [
    "onnx/model.onnx",
    "tokenizer.json",
    "config.json",
    "special_tokens_map.json",
    "tokenizer_config.json",
];

#[derive(Debug, Clone, PartialEq)]
pub struct Chunk {
    pub start_ms: Option<i64>,
    pub end_ms: Option<i64>,
    pub text: String,
}

/// Bytes flowing into the progress struct. `total` resets per file, and the
/// meeting counter is untouched.
struct HubProgress<'a> {
    semantic: &'a Semantic,
    total: u64,
}

impl hf_hub::api::Progress for HubProgress<'_> {
    fn init(&mut self, size: usize, filename: &str) {
        let size = size as u64;
        self.total = size;
        if let Ok(mut sizes) = self.semantic.download_sizes.lock() {
            sizes.insert(filename.to_string(), size);
        }
        let current = self.semantic.progress().download_done;
        let total: u64 = self
            .semantic
            .download_sizes
            .lock()
            .map(|sizes| sizes.values().sum())
            .unwrap_or(size);
        self.semantic.report_download(current, total);
    }

    fn update(&mut self, size: usize) {
        let done = self.semantic.progress().download_done + size as u64;
        let total: u64 = self
            .semantic
            .download_sizes
            .lock()
            .map(|sizes| sizes.values().sum())
            .unwrap_or(self.total);
        self.semantic.report_download(done, total);
    }

    fn finish(&mut self) {}
}

pub struct Semantic {
    dir: PathBuf,
    index: Mutex<Option<Index>>,
    embedder: Mutex<Option<TextEmbedding>>,
    /// Meetings still waiting to be embedded, and the total in this pass.
    progress: Mutex<Progress>,
    /// Byte notices during the model download, drained by the caller that owns
    /// the app handle.
    download_events: Mutex<Option<std::sync::mpsc::Sender<(u64, u64)>>>,
    download_sizes: std::sync::Mutex<std::collections::HashMap<String, u64>>,
}

/// What the settings page shows while the index catches up.
#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub running: bool,
    pub done: usize,
    pub total: usize,
    pub detail: String,
    /// Bytes fetched for the embedding model on the first run.
    pub download_done: u64,
    pub download_total: u64,
}

impl Semantic {
    pub fn new(dir: &Path) -> Self {
        Self {
            dir: dir.to_path_buf(),
            index: Mutex::new(None),
            embedder: Mutex::new(None),
            progress: Mutex::new(Progress::default()),
            download_events: Mutex::new(None),
            download_sizes: Mutex::new(std::collections::HashMap::new()),
        }
    }

    /// Send byte counts to `sink` while the model downloads.
    pub fn watch_download(&self, sink: Option<std::sync::mpsc::Sender<(u64, u64)>>) {
        if let Ok(mut slot) = self.download_events.lock() {
            *slot = sink;
        }
    }

    fn report_download(&self, done: u64, total: u64) {
        self.set_download(done, total);
        if let Ok(slot) = self.download_events.lock() {
            if let Some(sink) = slot.as_ref() {
                let _ = sink.send((done, total));
            }
        }
    }

    pub fn progress(&self) -> Progress {
        self.progress
            .lock()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    pub fn set_progress(&self, running: bool, done: usize, total: usize, detail: &str) {
        if let Ok(mut value) = self.progress.lock() {
            value.running = running;
            value.done = done;
            value.total = total;
            value.detail = detail.to_string();
        }
    }

    /// Byte counts while the embedding model downloads. Reported separately so
    /// the meeting counter never jumps backwards.
    pub fn set_download(&self, done: u64, total: u64) {
        if let Ok(mut value) = self.progress.lock() {
            value.download_done = done;
            value.download_total = total;
        }
    }

    fn index_path(&self) -> PathBuf {
        self.dir.join("semantic.usearch")
    }

    fn open_index(&self) -> Result<Index> {
        let path = self.index_path();
        if path.is_file() {
            match Index::restore(&path.to_string_lossy()) {
                Ok(index) => return Ok(index),
                Err(_) => {
                    // A half-written index costs a rebuild, not a broken chat.
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
        let options = IndexOptions {
            dimensions: DIM,
            metric: MetricKind::Cos,
            quantization: ScalarKind::F32,
            connectivity: CONNECTIVITY,
            expansion_add: EXPANSION_ADD,
            expansion_search: EXPANSION_SEARCH,
            multi: false,
        };
        Index::new(&options).map_err(|error| Error::Model(format!("Vector index: {error}")))
    }

    fn with_index<T>(&self, run: impl FnOnce(&Index) -> Result<T>) -> Result<T> {
        let mut guard = self
            .index
            .lock()
            .map_err(|_| Error::Invalid("The vector index lock was poisoned".into()))?;
        if guard.is_none() {
            *guard = Some(self.open_index()?);
        }
        run(guard.as_ref().expect("index just opened"))
    }

    fn with_embedder<T>(&self, run: impl FnOnce(&mut TextEmbedding) -> Result<T>) -> Result<T> {
        let mut guard = self
            .embedder
            .lock()
            .map_err(|_| Error::Invalid("The embedding lock was poisoned".into()))?;
        if guard.is_none() {
            // fastembed's own downloader prints to stdout and reports nothing to
            // the UI, so the files come down here first with byte counts.
            self.download_model()?;
            self.set_download(0, 0);
            let options = TextInitOptions::new(EmbeddingModel::MultilingualE5Small)
                .with_cache_dir(self.dir.join("embedding-model"))
                .with_show_download_progress(false)
                .with_intra_threads(2);
            let model = TextEmbedding::try_new(options)
                .map_err(|error| Error::Model(format!("Embedding model: {error}")))?;
            *guard = Some(model);
        }
        run(guard.as_mut().expect("embedder just opened"))
    }

    /// Fetch the model files into the folder fastembed reads. A file already on
    /// disk is skipped, so this is a no-op after the first run.
    fn download_model(&self) -> Result<()> {
        let cache = self.dir.join("embedding-model");
        std::fs::create_dir_all(&cache)?;
        // fastembed reads from `Cache::new(dir/embedding-model)`, so the files
        // must land in that same hub layout or fastembed downloads them again.
        let api = hf_hub::api::sync::ApiBuilder::new()
            .with_cache_dir(cache)
            .with_progress(false)
            .build()
            .map_err(|error| Error::Model(format!("Model download: {error}")))?;
        let repo = api.model(MODEL_REPO.to_string());
        for file in MODEL_FILES {
            let progress = HubProgress {
                semantic: self,
                total: 0,
            };
            repo.download_with_progress(file, progress)
                .map_err(|error| Error::Model(format!("Model download {file}: {error}")))?;
        }
        Ok(())
    }

    pub fn embed(&self, texts: Vec<String>) -> Result<Vec<Vec<f32>>> {
        self.with_embedder(|model| {
            model
                .embed(texts, Some(BATCH))
                .map_err(|error| Error::Model(format!("Embedding failed: {error}")))
        })
    }

    /// Add or replace chunks by row id. The graph is saved after the batch so a
    /// restart does not re-embed the library.
    pub fn add(&self, items: &[(i64, Chunk)]) -> Result<()> {
        if items.is_empty() {
            return Ok(());
        }
        let texts: Vec<String> = items.iter().map(|(_, chunk)| chunk.text.clone()).collect();
        let vectors = self.embed(texts)?;
        if vectors.len() != items.len() {
            return Err(Error::Model("Embedding count mismatch".into()));
        }
        self.with_index(|index| {
            let needed = index.size() + items.len();
            index
                .reserve(needed)
                .map_err(|error| Error::Model(format!("Vector reserve: {error}")))?;
            for ((id, _), vector) in items.iter().zip(vectors.iter()) {
                if vector.len() != DIM {
                    return Err(Error::Model(format!(
                        "Embedding has {} dimensions, expected {DIM}",
                        vector.len()
                    )));
                }
                let _ = index.remove(*id as u64);
                index
                    .add(*id as u64, vector.as_slice())
                    .map_err(|error| Error::Model(format!("Vector add: {error}")))?;
            }
            index
                .save(&self.index_path().to_string_lossy())
                .map_err(|error| Error::Model(format!("Vector save: {error}")))
        })
    }

    pub fn remove(&self, ids: &[i64]) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        self.with_index(|index| {
            for id in ids {
                let _ = index.remove(*id as u64);
            }
            index
                .save(&self.index_path().to_string_lossy())
                .map_err(|error| Error::Model(format!("Vector save: {error}")))
        })
    }

    pub fn size(&self) -> Result<usize> {
        self.with_index(|index| Ok(index.size()))
    }

    /// Nearest chunks, best first. Similarity is `1 - cosine distance`.
    pub fn search(&self, question: &str, count: usize) -> Result<Vec<(i64, f32)>> {
        let mut vectors = self.embed(vec![question.to_string()])?;
        let Some(vector) = vectors.pop() else {
            return Ok(Vec::new());
        };
        self.with_index(|index| {
            if index.size() == 0 {
                return Ok(Vec::new());
            }
            let matches = index
                .search(vector.as_slice(), count)
                .map_err(|error| Error::Model(format!("Vector search: {error}")))?;
            Ok(matches
                .keys
                .iter()
                .zip(matches.distances.iter())
                .map(|(key, distance)| (*key as i64, 1.0 - distance))
                .collect())
        })
    }
}

fn tail_chars(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_string();
    }
    let skip = count - max;
    text.chars().skip(skip).collect()
}

/// Turn one meeting into overlapping chunks. The header (title, summary, notes)
/// comes first with no transcript time; the transcript keeps the first segment
/// time of each chunk so a chat source can jump back to it.
pub fn meeting_chunks(detail: &MeetingDetail) -> Vec<Chunk> {
    let mut out: Vec<Chunk> = Vec::new();

    let mut header = format!("{}\n", detail.title.trim());
    if let Some(summary) = detail.summary.as_deref().map(str::trim) {
        if !summary.is_empty() {
            header.push_str("\nSummary:\n");
            header.push_str(summary);
            header.push('\n');
        }
    }
    let notes = detail.user_notes.trim();
    if !notes.is_empty() {
        header.push_str("\nNotes:\n");
        header.push_str(notes);
        header.push('\n');
    }
    if !header.trim().is_empty() {
        out.push(Chunk {
            start_ms: None,
            end_ms: None,
            text: header.trim().to_string(),
        });
    }

    let mut current = String::new();
    let mut start: Option<i64> = None;
    let mut end: Option<i64> = None;

    for segment in &detail.segments {
        let speaker = detail
            .speakers
            .get(&segment.speaker)
            .map(|name| name.as_str())
            .unwrap_or(segment.speaker.as_str());
        let line = format!(
            "[{}] {speaker}: {}\n",
            timestamp(segment.start_ms.max(0) as u64),
            segment.text.trim()
        );
        if !current.trim().is_empty()
            && current.chars().count() + line.chars().count() > CHUNK_CHARS
        {
            out.push(Chunk {
                start_ms: start,
                end_ms: end,
                text: current.trim().to_string(),
            });
            current = tail_chars(&current, CHUNK_OVERLAP_CHARS);
            start = Some(segment.start_ms);
            end = Some(segment.end_ms);
        } else {
            if start.is_none() {
                start = Some(segment.start_ms);
            }
            end = Some(segment.end_ms);
        }
        current.push_str(&line);
    }

    if !current.trim().is_empty() {
        out.push(Chunk {
            start_ms: start,
            end_ms: end,
            text: current.trim().to_string(),
        });
    }

    out.retain(|chunk| !chunk.text.trim().is_empty());
    out
}

#[cfg(test)]
mod download_tests {
    use super::{MODEL_FILES, MODEL_REPO};

    /// Manual check against the live hub. Run with:
    /// cargo test semantic::download_tests -- --ignored --nocapture
    #[test]
    #[ignore]
    fn every_listed_file_exists_in_the_repo() {
        let url = format!("https://huggingface.co/api/models/{MODEL_REPO}");
        // A tiny blocking fetch keeps the test out of the async runtime.
        let output = std::process::Command::new("curl")
            .args(["-fsSL", &url])
            .output()
            .expect("curl");
        assert!(output.status.success(), "curl failed: {url}");
        let body = String::from_utf8_lossy(&output.stdout).to_string();
        for file in MODEL_FILES {
            assert!(
                body.contains(&format!("\"{file}\"")),
                "{MODEL_REPO} has no {file}"
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::TranscriptSegment;
    use std::collections::BTreeMap;

    fn detail(segments: Vec<TranscriptSegment>) -> MeetingDetail {
        MeetingDetail {
            id: "m1".into(),
            folder_id: None,
            title: "Q3 planning".into(),
            started_at: "2026-03-04T09:30:00Z".into(),
            ended_at: None,
            duration_ms: 600_000,
            language: "en".into(),
            model: None,
            status: "ready".into(),
            summary: Some("The team agreed to ship on Friday.".into()),
            enhanced_summary: None,
            error: None,
            app: None,
            user_notes: "Bring the migration note.".into(),
            speakers: BTreeMap::new(),
            audio_present: false,
            can_recover: false,
            segments,
            items: Vec::new(),
        }
    }

    fn segment(index: i64, start_ms: i64, text: &str) -> TranscriptSegment {
        TranscriptSegment {
            index,
            start_ms,
            end_ms: start_ms + 10_000,
            speaker: "Speaker 1".into(),
            text: text.into(),
        }
    }

    #[test]
    fn header_and_transcript_become_chunks() {
        let chunks = meeting_chunks(&detail(vec![
            segment(0, 0, "We start with scope."),
            segment(1, 10_000, "Legal needs the migration note."),
        ]));
        assert_eq!(chunks.len(), 2);
        assert!(chunks[0].text.contains("The team agreed to ship"));
        assert!(chunks[0].text.contains("Bring the migration note"));
        assert_eq!(chunks[1].start_ms, Some(0));
        assert!(chunks[1].text.contains("Legal needs the migration note"));
    }

    #[test]
    fn long_transcripts_overlap() {
        let segments: Vec<TranscriptSegment> = (0..40)
            .map(|index| {
                segment(
                    index,
                    index * 20_000,
                    "The team reviewed the release plan and the remaining risks.",
                )
            })
            .collect();
        let chunks = meeting_chunks(&detail(segments));
        assert!(chunks.len() > 2);
        assert!(chunks
            .iter()
            .all(|chunk| chunk.text.chars().count() < 1_100));
        let last = chunks.last().unwrap();
        assert!(last.end_ms.unwrap() > 700_000);
    }

    #[test]
    fn a_meeting_without_a_transcript_still_has_a_header() {
        let chunks = meeting_chunks(&detail(Vec::new()));
        assert_eq!(chunks.len(), 1);
        assert!(chunks[0].text.contains("Q3 planning"));
        assert_eq!(chunks[0].start_ms, None);
    }
}
