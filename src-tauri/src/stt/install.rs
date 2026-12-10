//! Model installation: download the official sherpa-onnx archive and extract it.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use futures_util::StreamExt;

use crate::error::{Error, Result};
use sha2::Digest;

use super::engine;
use super::registry::Family;

/// Pause flags for in-flight archive downloads, by family.
static PAUSED: std::sync::LazyLock<
    std::sync::Mutex<std::collections::HashMap<Family, Arc<AtomicBool>>>,
> = std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

pub fn set_paused(family: Family, paused: bool) {
    paused_flag(family).store(paused, Ordering::Relaxed);
}

fn paused_flag(family: Family) -> Arc<AtomicBool> {
    PAUSED
        .lock()
        .expect("pause registry lock")
        .entry(family)
        .or_insert_with(|| Arc::new(AtomicBool::new(false)))
        .clone()
}

/// Download and unpack one model family. Returns the folder to point sherpa at.
///
/// Progress is reported as `(downloaded_bytes, total_bytes)`; the total is 0
/// when the server does not send a length.
pub async fn install(
    family: Family,
    models_root: &Path,
    on_progress: &(dyn Fn(u64, u64) + Send + Sync),
) -> Result<PathBuf> {
    let target = models_root.join(family.id());
    if engine::is_installed(&target, family) {
        return Ok(target);
    }
    set_paused(family, false);

    fs::create_dir_all(models_root)?;
    let archive = models_root.join(format!("{}.tar.bz2", family.id()));

    let client = reqwest::Client::builder()
        .user_agent("muesli/0.1")
        .build()?;
    let response = client.get(family.archive_url()).send().await?;
    if !response.status().is_success() {
        return Err(Error::Network(format!(
            "Download failed with HTTP {} for {}",
            response.status(),
            family.label()
        )));
    }

    let total = response.content_length().unwrap_or(0);
    let mut downloaded = 0u64;
    let mut hasher = sha2::Sha256::new();
    {
        let mut file = fs::File::create(&archive)?;
        let mut stream = response.bytes_stream();
        let paused = paused_flag(family);
        loop {
            while paused.load(Ordering::Relaxed) {
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                on_progress(downloaded, total);
            }
            let Some(chunk) = stream.next().await else {
                break;
            };
            let chunk = chunk?;
            file.write_all(&chunk)?;
            hasher.update(&chunk);
            downloaded += chunk.len() as u64;
            on_progress(downloaded, total);
        }
        file.flush()?;
    }
    let archive_sha256: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let expected = family.archive_sha256();
    if !expected.is_empty() && archive_sha256 != expected {
        let _ = fs::remove_file(&archive);
        return Err(Error::Model(format!(
            "Checksum mismatch for {}",
            family.label()
        )));
    }

    // List first, extract to staging, verify, then promote. A hostile
    // archive must never write outside the models root.
    if !archive_entries_inside(&archive, models_root) {
        let _ = fs::remove_file(&archive);
        return Err(Error::Model(format!(
            "Cannot extract the {} archive safely",
            family.label()
        )));
    }
    let staging = models_root.join(format!(".staging-{}", family.id()));
    if staging.exists() {
        let _ = fs::remove_dir_all(&staging);
    }
    fs::create_dir_all(&staging)?;
    // shortcut: uses the system tar, which exists on macOS/Linux. Swap for a
    // native decompressor when Windows support lands.
    let status = std::process::Command::new("tar")
        .arg("-xjf")
        .arg("--no-same-owner")
        .arg("--no-same-permissions")
        .arg(&archive)
        .arg("-C")
        .arg(&staging)
        .status()
        .map_err(|e| Error::Model(format!("Cannot run tar: {e}")))?;
    if !status.success() {
        let _ = fs::remove_dir_all(&staging);
        let _ = fs::remove_file(&archive);
        return Err(Error::Model(format!(
            "Cannot extract the {} archive",
            family.label()
        )));
    }
    let extracted = find_extracted(&staging, family).map_err(|error| {
        let _ = fs::remove_dir_all(&staging);
        let _ = fs::remove_file(&archive);
        error
    })?;
    if target.exists() {
        let _ = fs::remove_dir_all(&target);
    }
    fs::rename(&extracted, &target)?;
    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_file(&archive);

    engine::resolve(&target, family)?;
    on_progress(downloaded, downloaded);
    Ok(target)
}

/// True when every tar entry resolves inside `root`. Blocks `../` escapes
/// and absolute members before the renamed folder is trusted.
fn archive_entries_inside(archive: &Path, root: &Path) -> bool {
    let Ok(output) = std::process::Command::new("tar")
        .arg("-tjf")
        .arg(archive)
        .output()
    else {
        return false;
    };
    if !output.status.success() {
        return false;
    }
    let Ok(root) = root.canonicalize() else {
        return false;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    for line in text.lines() {
        let entry = line.trim();
        if entry.is_empty() {
            continue;
        }
        let candidate = root.join(entry);
        let Some(parent) = candidate.parent().map(|p| p.to_path_buf()) else {
            return false;
        };
        let mut ancestor = parent.as_path();
        loop {
            if ancestor.exists() {
                break;
            }
            let Some(next) = ancestor.parent() else {
                return false;
            };
            ancestor = next;
        }
        let Ok(real) = ancestor.canonicalize() else {
            return false;
        };
        if !real.starts_with(&root) {
            return false;
        }
    }
    true
}

/// Bytes used by a model folder. A missing folder counts as zero.
pub fn dir_size(path: &Path) -> u64 {
    fn walk(dir: &Path, total: &mut u64) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, total);
            } else if let Ok(meta) = entry.metadata() {
                *total += meta.len();
            }
        }
    }
    let mut total = 0;
    walk(path, &mut total);
    total
}

fn find_extracted(models_root: &Path, family: Family) -> Result<PathBuf> {
    for entry in fs::read_dir(models_root)? {
        let path = entry?.path();
        if !path.is_dir() {
            continue;
        }
        let name = match path.file_name().and_then(|n| n.to_str()) {
            Some(name) => name,
            None => continue,
        };
        if name.contains(family.id()) {
            return Ok(path);
        }
    }
    Err(Error::Model(format!(
        "The {} archive did not contain a model folder",
        family.label()
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_extracted_folder() {
        let root = tempfile::tempdir().unwrap();
        let folder = root
            .path()
            .join(format!("sherpa-onnx-{}", Family::Whisper.id()));
        fs::create_dir_all(&folder).unwrap();

        let found = find_extracted(root.path(), Family::Whisper).unwrap();
        assert_eq!(found, folder);
    }

    #[test]
    fn measures_a_model_folder() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("nested")).unwrap();
        fs::write(root.path().join("a.onnx"), vec![0u8; 100]).unwrap();
        fs::write(root.path().join("nested/b.txt"), vec![0u8; 50]).unwrap();

        assert_eq!(dir_size(root.path()), 150);
        assert_eq!(dir_size(&root.path().join("absent")), 0);
    }

    #[test]
    fn reports_a_missing_folder() {
        let root = tempfile::tempdir().unwrap();
        let error = find_extracted(root.path(), Family::SenseVoice).unwrap_err();
        assert!(error.to_string().contains("did not contain"));
    }
}
