//! ASR market: open-weight speech models listed from the Hugging Face Hub.
//!
//! The market only browses. Muesli installs the four sherpa-onnx families in
//! `registry`; other models link to their Hub page, where the license and
//! files live. An entry passes when it is not gated and its license tag names
//! a known open license.

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::stt::registry::Family;

const HUB_API: &str = "https://huggingface.co/api/models";
const HUB_PAGE: &str = "https://huggingface.co";

/// Licenses treated as open weight or FOSS. Hub tags carry them as
/// `license:<id>`; anything else, including `license:other`, stays out.
const OPEN_LICENSES: &[&str] = &[
    "mit",
    "apache-2.0",
    "bsd-3-clause",
    "bsd-2-clause",
    "cc-by-4.0",
    "cc-by-sa-4.0",
    "cc0-1.0",
    "isc",
    "mpl-2.0",
    "lgpl-3.0-only",
    "lgpl-3.0-or-later",
    "gpl-3.0-only",
    "gpl-3.0-or-later",
    "unlicense",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrMarketModel {
    pub id: String,
    pub author: String,
    pub name: String,
    pub downloads: u64,
    pub likes: u64,
    pub license: String,
    pub library: Option<String>,
    pub last_modified: Option<String>,
    pub created_at: Option<String>,
    pub trending_score: Option<f64>,
    pub url: String,
    pub size_bytes: u64,
    /// Hub organization or user avatar. The endpoint redirects to the image.
    pub avatar_url: String,
    /// sherpa-onnx can run this repo layout as-is.
    pub runnable: bool,
}

#[derive(Debug, Deserialize)]
struct HubModel {
    id: String,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    likes: u64,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default, rename = "library_name")]
    library_name: Option<String>,
    #[serde(default)]
    gated: Option<serde_json::Value>,
    #[serde(default, rename = "lastModified")]
    last_modified: Option<String>,
    #[serde(default, rename = "createdAt")]
    created_at: Option<String>,
    #[serde(default, rename = "trendingScore")]
    trending_score: Option<f64>,
    #[serde(default)]
    siblings: Vec<HubSibling>,
}

#[derive(Debug, Deserialize)]
struct HubSibling {
    #[serde(default)]
    rfilename: String,
    #[serde(default)]
    size: Option<u64>,
    #[serde(default)]
    lfs: Option<HubLfs>,
}

#[derive(Debug, Deserialize)]
struct HubLfs {
    #[serde(default)]
    size: Option<u64>,
}

fn license_of(tags: &[String]) -> Option<&str> {
    tags.iter()
        .find_map(|tag| tag.strip_prefix("license:"))
        .filter(|license| OPEN_LICENSES.contains(license))
}

fn is_gated(gated: &Option<serde_json::Value>) -> bool {
    match gated {
        None => false,
        Some(serde_json::Value::Bool(value)) => *value,
        Some(_) => true,
    }
}

/// Whether this app can run the repo as-is: a sherpa-onnx ONNX layout
/// (encoder and decoder, or one model file, plus tokens) or a ggml Whisper
/// binary. Safetensors repos stay downloadable references only.
fn runnable(siblings: &[HubSibling]) -> bool {
    let has_onnx = |needle: &str| {
        siblings.iter().any(|sibling| {
            let name = sibling.rfilename.to_lowercase();
            !name.contains('/') && name.ends_with(".onnx") && name.contains(needle)
        })
    };
    let has_tokens = siblings.iter().any(|sibling| {
        let name = sibling.rfilename.to_lowercase();
        !name.contains('/') && name.ends_with(".txt") && name.contains("token")
    });
    let has_ggml = siblings.iter().any(|sibling| {
        let name = sibling.rfilename.to_lowercase();
        !name.contains('/') && name.starts_with("ggml") && name.ends_with(".bin")
    });
    has_ggml || (has_tokens && ((has_onnx("encoder") && has_onnx("decoder")) || has_onnx("model")))
}

fn to_market(model: HubModel) -> Option<AsrMarketModel> {
    if is_gated(&model.gated) {
        return None;
    }
    let license = license_of(&model.tags)?.to_string();
    let (author, name) = match model.id.split_once('/') {
        Some((author, name)) => (author.to_string(), name.to_string()),
        None => (model.id.clone(), model.id.clone()),
    };
    let avatar_url = format!("{HUB_PAGE}/api/avatars/{author}");
    let url = format!("{HUB_PAGE}/{}", model.id);
    let size_bytes = model
        .siblings
        .iter()
        .filter_map(|sibling| {
            sibling
                .size
                .or_else(|| sibling.lfs.as_ref().and_then(|lfs| lfs.size))
        })
        .sum();
    Some(AsrMarketModel {
        id: model.id,
        author,
        name,
        downloads: model.downloads,
        likes: model.likes,
        license,
        last_modified: model.last_modified,
        created_at: model.created_at,
        trending_score: model.trending_score,
        library: model.library_name,
        url,
        size_bytes,
        avatar_url,
        runnable: runnable(&model.siblings),
    })
}

fn sort_trending(models: &mut [AsrMarketModel]) {
    models.sort_by(|a, b| {
        b.trending_score
            .partial_cmp(&a.trending_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
}

/// Notable open-weight models the download ranking misses. Each id is
/// fetched on its own and merged in; a failed fetch never blocks the list.
const CURATED: &[&str] = &[
    "CohereLabs/cohere-transcribe-2.0",
    "CohereLabs/cohere-transcribe-arabic-07-2026",
    "CohereLabs/cohere-transcribe-2.0-nano",
    "CohereLabs/cohere-transcribe-03-2026",
    "nvidia/canary-180m-flash",
    "Qwen/Qwen3-ASR-1.7B",
];

/// Fetch trending open-weight ASR models from the Hub.
pub async fn fetch_market(
    query: Option<&str>,
    root: &std::path::Path,
) -> Result<Vec<AsrMarketModel>> {
    let client = reqwest::Client::builder()
        .user_agent("muesli/0.1")
        .build()?;
    // No `sort` param: the Hub default order is trending, and explicit
    // sorts reject `trending` and drop the score. `full=true` carries
    // lastModified, gated, and trendingScore.
    let mut request = client.get(HUB_API).query(&[
        ("pipeline_tag", "automatic-speech-recognition"),
        ("limit", "100"),
        ("full", "true"),
    ]);
    if let Some(query) = query.map(str::trim).filter(|value| !value.is_empty()) {
        request = request.query(&[("search", query)]);
    }
    let response = request.send().await?;
    if !response.status().is_success() {
        return Err(Error::Model(format!(
            "Hub model listing failed with HTTP {}",
            response.status()
        )));
    }
    let models: Vec<HubModel> = response.json().await?;
    let mut market: Vec<AsrMarketModel> = models.into_iter().filter_map(to_market).collect();

    for id in CURATED {
        if market.iter().any(|model| model.id == *id) {
            continue;
        }
        let Ok(response) = client
            .get(format!("{HUB_API}/{id}"))
            .query(&[("full", "true")])
            .send()
            .await
        else {
            continue;
        };
        if !response.status().is_success() {
            continue;
        }
        let Ok(model) = response.json::<HubModel>().await else {
            continue;
        };
        if let Some(model) = to_market(model) {
            market.push(model);
        }
    }
    // Only repos sherpa-onnx can run belong in the list. A downloaded repo
    // stays listed so its row can remove the files.
    let downloaded: std::collections::HashSet<String> = downloaded_ids(root).into_iter().collect();
    market.retain(|model| listed(model, &downloaded));
    sort_trending(&mut market);
    Ok(market)
}

fn listed(model: &AsrMarketModel, downloaded: &std::collections::HashSet<String>) -> bool {
    model.runnable || downloaded.contains(&model.id)
}

/// Folder for one downloaded market repo: `market/<author>/<name>`.
pub fn market_dir(root: &std::path::Path, id: &str) -> Result<std::path::PathBuf> {
    let (author, name) = id
        .split_once('/')
        .ok_or_else(|| Error::Invalid(format!("Invalid model id: {id}")))?;
    for part in [author, name] {
        if part.is_empty()
            || part == "."
            || part == ".."
            || !part
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'))
        {
            return Err(Error::Invalid(format!("Invalid model id: {id}")));
        }
    }
    Ok(root.join("market").join(author).join(name))
}

/// Repo ids with files on disk, as `author/name`.
pub fn downloaded_ids(root: &std::path::Path) -> Vec<String> {
    let mut ids = Vec::new();
    let Ok(authors) = std::fs::read_dir(root.join("market")) else {
        return ids;
    };
    for author in authors.flatten() {
        let Ok(names) = std::fs::read_dir(author.path()) else {
            continue;
        };
        for name in names.flatten() {
            if name.path().is_dir() {
                if let (Some(author_name), Some(model_name)) =
                    (author.file_name().to_str(), name.file_name().to_str())
                {
                    ids.push(format!("{author_name}/{model_name}"));
                }
            }
        }
    }
    ids.sort();
    ids
}

/// Whether a Hub repo name belongs to a family the engine can run.
fn matches_family(family: Family, name: &str) -> bool {
    match family {
        Family::Parakeet => name.contains("parakeet") && !name.contains("-v2"),
        Family::ParakeetV2 => name.contains("parakeet") && name.contains("-v2"),
        Family::SenseVoice => name.contains("sensevoice"),
        Family::Whisper => name.starts_with("whisper-small") || name == "whisper",
        Family::WhisperMedium => name.starts_with("whisper-medium"),
        Family::WhisperTiny => name.starts_with("whisper-tiny"),
        Family::WhisperBase => name.starts_with("whisper-base"),
        Family::WhisperLarge => name == "whisper-large-v3",
        Family::WhisperTurbo => {
            name.contains("whisper-large-v3-turbo") || name.starts_with("whisper-turbo")
        }
        Family::DistilWhisper => name.contains("distil-whisper"),
        Family::CohereTranscribe => name.contains("cohere"),
        Family::CanaryFlash => name.contains("canary-180m-flash"),
        Family::MoonshineTiny => name.contains("moonshine-tiny"),
        Family::Qwen3Asr => name.contains("qwen3-asr") || name.contains("qwen3_asr"),
    }
}

/// Downloaded market folders whose repo a family can run.
pub fn family_dirs(root: &std::path::Path, family: Family) -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    let Ok(authors) = std::fs::read_dir(root.join("market")) else {
        return dirs;
    };
    for author in authors.flatten() {
        let Ok(repos) = std::fs::read_dir(author.path()) else {
            continue;
        };
        for repo in repos.flatten() {
            if repo.path().is_dir()
                && repo
                    .file_name()
                    .to_str()
                    .is_some_and(|name| matches_family(family, &name.to_lowercase()))
            {
                dirs.push(repo.path());
            }
        }
    }
    dirs.sort();
    dirs
}

#[derive(Debug, Deserialize)]
struct HubTreeEntry {
    path: String,
    #[serde(default)]
    size: Option<u64>,
    #[serde(default)]
    lfs: Option<HubLfs>,
}

/// File sizes from the tree endpoint. The single-model endpoint omits
/// sizes, so progress needs this upfront total to stay accurate.
async fn repo_sizes(client: &reqwest::Client, id: &str) -> std::collections::HashMap<String, u64> {
    let mut sizes = std::collections::HashMap::new();
    let Ok(response) = client
        .get(format!("{HUB_API}/{id}/tree/main"))
        .query(&[("recursive", "true")])
        .send()
        .await
    else {
        return sizes;
    };
    if !response.status().is_success() {
        return sizes;
    }
    let Ok(entries) = response.json::<Vec<HubTreeEntry>>().await else {
        return sizes;
    };
    for entry in entries {
        if let Some(size) = entry
            .size
            .or_else(|| entry.lfs.as_ref().and_then(|lfs| lfs.size))
        {
            sizes.insert(entry.path, size);
        }
    }
    sizes
}

static PAUSED: std::sync::LazyLock<
    std::sync::Mutex<
        std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>,
    >,
> = std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

fn paused_flag(id: &str) -> std::sync::Arc<std::sync::atomic::AtomicBool> {
    PAUSED
        .lock()
        .expect("pause registry lock")
        .entry(id.to_string())
        .or_insert_with(|| std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)))
        .clone()
}

pub fn set_paused(id: &str, paused: bool) {
    paused_flag(id).store(paused, std::sync::atomic::Ordering::Relaxed);
}

/// Download every repo file (except test wavs) into the market folder.
pub async fn download_repo(
    root: &std::path::Path,
    id: &str,
    on_progress: &(dyn Fn(u64, u64) + Send + Sync),
) -> Result<()> {
    use futures_util::StreamExt;
    use std::io::Write;

    let dir = market_dir(root, id)?;
    let client = reqwest::Client::builder()
        .user_agent("muesli/0.1")
        .build()?;
    let info: HubModel = client
        .get(format!("{HUB_API}/{id}"))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let files: Vec<&HubSibling> = info
        .siblings
        .iter()
        .filter(|sibling| {
            !sibling.rfilename.is_empty()
                && !sibling.rfilename.starts_with("test_wavs/")
                && sibling.rfilename != ".gitattributes"
                && !sibling.rfilename.split('/').any(|part| part == "..")
        })
        .collect();
    let sizes = repo_sizes(&client, id).await;
    let mut total: u64 = files
        .iter()
        .filter_map(|sibling| {
            sizes.get(&sibling.rfilename).copied().or_else(|| {
                sibling
                    .size
                    .or_else(|| sibling.lfs.as_ref().and_then(|lfs| lfs.size))
            })
        })
        .sum();
    let mut done: u64 = 0;
    let paused = paused_flag(id);
    std::fs::create_dir_all(&dir)?;
    for sibling in files {
        while paused.load(std::sync::atomic::Ordering::Relaxed) {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
        let path = dir.join(&sibling.rfilename);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let url = format!("{HUB_PAGE}/{id}/resolve/main/{}", sibling.rfilename);
        let response = client.get(&url).send().await?.error_for_status()?;
        let known = sizes.get(&sibling.rfilename).copied().or_else(|| {
            sibling
                .size
                .or_else(|| sibling.lfs.as_ref().and_then(|lfs| lfs.size))
        });
        if known.is_none() {
            if let Some(len) = response.content_length() {
                total += len;
            }
        }
        on_progress(done, total);
        let mut stream = response.bytes_stream();
        let mut file = std::fs::File::create(&path)?;
        loop {
            while paused.load(std::sync::atomic::Ordering::Relaxed) {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            }
            match stream.next().await {
                None => break,
                Some(chunk) => {
                    let chunk = chunk?;
                    file.write_all(&chunk)?;
                    done += chunk.len() as u64;
                    on_progress(done, total);
                }
            }
        }
    }
    on_progress(done, done.max(total));
    Ok(())
}

/// Delete one downloaded market repo folder.
pub fn remove_repo(root: &std::path::Path, id: &str) -> Result<()> {
    let dir = market_dir(root, id)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    if let Some(author) = dir.parent() {
        let _ = std::fs::remove_dir(author);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hub(tags: &[&str], gated: Option<serde_json::Value>) -> HubModel {
        HubModel {
            id: "openai/whisper-small".into(),
            downloads: 10,
            likes: 2,
            tags: tags.iter().map(|tag| tag.to_string()).collect(),
            library_name: Some("transformers".into()),
            gated,
            last_modified: Some("2026-01-01T00:00:00.000Z".into()),
            created_at: Some("2025-01-01T00:00:00.000Z".into()),
            trending_score: Some(12.0),
            siblings: Vec::new(),
        }
    }

    #[test]
    fn open_license_passes() {
        let model = to_market(hub(&["license:mit"], None)).expect("open model");
        assert_eq!(model.license, "mit");
        assert_eq!(model.author, "openai");
        assert_eq!(model.name, "whisper-small");
        assert_eq!(
            model.avatar_url,
            "https://huggingface.co/api/avatars/openai"
        );
    }

    #[test]
    fn gated_and_unknown_license_stay_out() {
        assert!(to_market(hub(&["license:mit"], Some(serde_json::json!(true)))).is_none());
        assert!(to_market(hub(&["license:mit"], Some(serde_json::json!("auto")))).is_none());
        assert!(to_market(hub(&["license:other"], None)).is_none());
        assert!(to_market(hub(&[], None)).is_none());
    }

    #[test]
    fn trending_sort_puts_highest_first_and_missing_last() {
        let mut low = to_market(hub(&["license:mit"], None)).unwrap();
        low.id = "a/low".into();
        low.trending_score = Some(1.0);
        let mut high = to_market(hub(&["license:mit"], None)).unwrap();
        high.id = "b/high".into();
        high.trending_score = Some(99.0);
        let mut none = to_market(hub(&["license:mit"], None)).unwrap();
        none.id = "c/none".into();
        none.trending_score = None;
        let mut models = vec![low, none, high];
        sort_trending(&mut models);
        let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["b/high", "a/low", "c/none"]);
    }

    #[test]
    fn pause_flag_toggles_per_model() {
        set_paused("a/low", true);
        assert!(paused_flag("a/low").load(std::sync::atomic::Ordering::Relaxed));
        assert!(!paused_flag("b/high").load(std::sync::atomic::Ordering::Relaxed));
        set_paused("a/low", false);
        assert!(!paused_flag("a/low").load(std::sync::atomic::Ordering::Relaxed));
    }

    fn sibling(name: &str) -> HubSibling {
        HubSibling {
            rfilename: name.into(),
            size: Some(1),
            lfs: None,
        }
    }

    #[test]
    fn runnable_needs_onnx_and_tokens() {
        let onnx = vec![
            sibling("encoder.onnx"),
            sibling("decoder.onnx"),
            sibling("tokens.txt"),
        ];
        assert!(runnable(&onnx));
        assert!(runnable(&[sibling("model.onnx"), sibling("tokens.txt")]));
        assert!(runnable(&[sibling("ggml-tiny.bin")]));
        assert!(!runnable(&[
            sibling("model.safetensors"),
            sibling("tokenizer.json"),
        ]));
        assert!(!runnable(&[
            sibling("encoder.onnx"),
            sibling("decoder.onnx")
        ]));
        assert!(!runnable(&[]));
    }

    #[test]
    fn listed_keeps_runnable_or_downloaded() {
        let mut model = to_market(hub(&["license:mit"], None)).unwrap();
        let empty = std::collections::HashSet::new();
        assert!(!listed(&model, &empty));
        model.runnable = true;
        assert!(listed(&model, &empty));
        model.runnable = false;
        let downloaded: std::collections::HashSet<String> =
            [model.id.clone()].into_iter().collect();
        assert!(listed(&model, &downloaded));
    }
}
