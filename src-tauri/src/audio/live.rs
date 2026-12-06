//! Live transcript: read the growing source files in windows, mix them, and
//! decode each window while the meeting still runs.
//!
//! The preview is best-effort. Windows overlap and the seam text is deduped, so
//! the preview does not repeat itself; a slow model can still fall behind, so
//! the final transcript after the meeting stays the source of truth.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use serde::Serialize;

use crate::audio::wav::data_offset;
use crate::error::Result;
use crate::stt::engine::{LiveSession, ModelFiles};
use crate::stt::registry::Family;

use super::TARGET_RATE;

const WINDOW_SECONDS: u64 = 8;
const OVERLAP_SECONDS: u64 = 2;
const MIN_TAIL_SECONDS: u64 = 2;
/// A slow model must not fall minutes behind the room. One window of slack
/// keeps the preview near live; anything older is skipped and marked.
const MAX_BACKLOG_WINDOWS: u64 = 1;
const POLL: Duration = Duration::from_millis(500);

pub struct LiveOptions {
    pub files: ModelFiles,
    pub family: Family,
    pub language: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    /// Audio skipped before this window because the model fell behind.
    pub skipped_ms: u64,
}

/// Run on its own thread. `emit` receives finished windows in order.
pub fn run(
    mic: Option<PathBuf>,
    system: Option<PathBuf>,
    options: LiveOptions,
    gain: f32,
    stop: Arc<AtomicBool>,
    emit: Arc<dyn Fn(LiveSegment) + Send + Sync>,
) -> Result<()> {
    let window = WINDOW_SECONDS * TARGET_RATE as u64;
    let step = window - OVERLAP_SECONDS * TARGET_RATE as u64;
    let minimum = MIN_TAIL_SECONDS * TARGET_RATE as u64;
    let mut next = 0u64;
    let mut previous = String::new();
    let mut session: Option<LiveSession> = None;
    let mut failures = 0;
    let mut skipped_ms = 0u64;

    loop {
        // The writer buffers its header, so the first probes can fail while the
        // file is still being created.
        let probe = (|| -> Result<(u64, u64)> {
            let mic_len = mic.as_deref().map(pcm_len).transpose()?.unwrap_or(0);
            let system_len = system.as_deref().map(pcm_len).transpose()?.unwrap_or(0);
            Ok((mic_len, system_len))
        })();
        let (mic_len, system_len) = match probe {
            Ok(lengths) => {
                failures = 0;
                lengths
            }
            Err(error) => {
                failures += 1;
                if stop.load(Ordering::SeqCst) || failures > 10 {
                    return Err(error);
                }
                thread::sleep(POLL);
                continue;
            }
        };
        let available = mic_len.max(system_len);
        let stopping = stop.load(Ordering::SeqCst);
        let remaining = available.saturating_sub(next);

        if remaining >= window || (stopping && remaining >= minimum) {
            // A slow model falls behind; keep the newest windows of the preview.
            let take = remaining.min(window);
            let mic_window = read_window(mic.as_deref(), next, take as usize)?;
            let system_window = read_window(system.as_deref(), next, take as usize)?;
            let mixed = mix(&mic_window, &system_window, gain);

            if session.is_none() {
                session = Some(LiveSession::open(
                    &options.files,
                    options.family,
                    &options.language,
                )?);
            }
            if let Some(text) = session.as_mut().and_then(|live| live.decode(&mixed)) {
                let text = crate::stt::engine::trim_leading_overlap(&previous, &text);
                if !text.trim().is_empty() {
                    previous = text.clone();
                    emit(LiveSegment {
                        start_ms: next * 1000 / TARGET_RATE as u64,
                        end_ms: (next + take as u64) * 1000 / TARGET_RATE as u64,
                        text,
                        skipped_ms: std::mem::take(&mut skipped_ms),
                    });
                }
            }
            next += if take as u64 >= window {
                step
            } else {
                take as u64
            };

            if let Some(target) = skip_target(next, available, window) {
                // The final transcript still covers this audio; the preview
                // records the gap instead of riding the backlog forever.
                skipped_ms += (target - next) * 1000 / TARGET_RATE as u64;
                next = target;
                previous.clear();
            }
            continue;
        }

        if stopping {
            break;
        }
        thread::sleep(POLL);
    }

    Ok(())
}

/// Where the preview resumes when the model fell behind. `Some` jumps to the
/// newest full window; `None` means the backlog is short enough to keep reading
/// in order.
fn skip_target(next: u64, available: u64, window: u64) -> Option<u64> {
    let backlog = available.saturating_sub(next);
    if backlog <= MAX_BACKLOG_WINDOWS * window {
        return None;
    }
    let target = available.saturating_sub(window);
    (target > next).then_some(target)
}

/// Number of samples in a WAV being written. The header's size field is only
/// patched when the writer finishes, so the length comes from the file size
/// minus the data chunk offset.
fn pcm_len(path: &Path) -> Result<u64> {
    let mut file = File::open(path)?;
    let offset = data_offset(&mut file)?;
    let total = file.metadata()?.len();
    Ok(total.saturating_sub(offset) / 2)
}

fn read_window(path: Option<&Path>, start: u64, len: usize) -> Result<Vec<f32>> {
    let Some(path) = path else {
        return Ok(vec![0.0; len]);
    };
    let mut file = File::open(path)?;
    let offset = data_offset(&mut file)?;
    file.seek(SeekFrom::Start(offset + start * 2))?;
    let mut bytes = vec![0u8; len * 2];
    let mut filled = 0;
    while filled < bytes.len() {
        let read = file.read(&mut bytes[filled..])?;
        if read == 0 {
            break;
        }
        filled += read;
    }
    bytes.truncate(filled - filled % 2);
    let mut samples: Vec<f32> = bytes
        .chunks_exact(2)
        .map(|pair| i16::from_le_bytes([pair[0], pair[1]]) as f32 / 32_768.0)
        .collect();
    samples.resize(len, 0.0);
    Ok(samples)
}

fn mix(first: &[f32], second: &[f32], gain: f32) -> Vec<f32> {
    let len = first.len().max(second.len());
    (0..len)
        .map(|index| {
            let a = first.get(index).copied().unwrap_or(0.0) * gain;
            let b = second.get(index).copied().unwrap_or(0.0) * gain;
            (a + b).clamp(-1.0, 1.0)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::wav;

    #[test]
    fn reads_windows_from_a_growing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mic.wav");
        let samples: Vec<f32> = (0..1_600)
            .map(|index| (index as f32 * 0.01).sin() * 0.5)
            .collect();
        wav::write_mono(&path, TARGET_RATE, &samples).unwrap();

        assert_eq!(pcm_len(&path).unwrap(), 1_600);
        let window = read_window(Some(&path), 100, 50).unwrap();
        assert_eq!(window.len(), 50);
        assert!((window[0] - samples[100]).abs() < 1e-3);
    }

    #[test]
    fn missing_source_reads_as_silence() {
        let window = read_window(None, 0, 4).unwrap();
        assert_eq!(window, vec![0.0; 4]);
    }

    #[test]
    fn a_short_backlog_keeps_reading_in_order() {
        let window = 1_000;
        // One window of slack: a single buffered window stays in order.
        assert_eq!(skip_target(0, 1_000, window), None);
        assert_eq!(skip_target(500, 1_000, window), None);
    }

    #[test]
    fn a_long_backlog_jumps_to_the_newest_window() {
        let window = 1_000;
        // 5 windows behind: resume one window before the write head.
        assert_eq!(skip_target(0, 5_000, window), Some(4_000));
        // Already at the head: nothing to skip.
        assert_eq!(skip_target(4_000, 5_000, window), None);
    }

    #[test]
    fn mix_pads_the_shorter_window() {
        let mixed = mix(&[0.5], &[0.25, 0.25], 1.0);
        assert_eq!(mixed, vec![0.75, 0.25]);
        let clipped = mix(&[1.0], &[1.0], 1.0);
        assert_eq!(clipped[0], 1.0);
    }

    #[test]
    fn rejects_a_file_that_is_not_wav() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("raw.wav");
        std::fs::write(&path, b"not a wav file").unwrap();
        assert!(pcm_len(&path).is_err());
    }
}
