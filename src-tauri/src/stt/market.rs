//! ASR market: open-weight speech models listed from the Hugging Face Hub.
//!
//! The market only browses. Muesli installs the four sherpa-onnx families in
//! `registry`; other models link to their Hub page, where the license and
//! files live. An entry passes when it is not gated and its license tag names
//! a known open license.

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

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
pub async fn fetch_market(query: Option<&str>) -> Result<Vec<AsrMarketModel>> {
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
    sort_trending(&mut market);
    Ok(market)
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
}
