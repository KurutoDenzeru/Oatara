//! System audio capture through ScreenCaptureKit (macOS 13+).
//!
//! Audio only: the video configuration is a 2x2 placeholder because
//! ScreenCaptureKit requires one, and the handler drops every frame that is not
//! audio. Screen Recording permission covers this capture.

use std::sync::mpsc::SyncSender;
use std::sync::Arc;

#[cfg(target_os = "macos")]
use screencapturekit::cm::{AudioBufferList, CMSampleBuffer};
#[cfg(target_os = "macos")]
use screencapturekit::prelude::*;

use crate::error::{Error, Result};

#[cfg(target_os = "macos")]
use super::{rms, Source};
use super::{Chunk, Levels};

pub const SYSTEM_SAMPLE_RATE: u32 = 48_000;
const CHANNELS: usize = 2;

/// Running stream. Dropping this stops capture.
#[cfg(target_os = "macos")]
pub struct SystemCapture {
    _stream: SCStream,
}

#[cfg(target_os = "macos")]
pub fn start(tx: SyncSender<Chunk>, levels: Arc<Levels>) -> Result<SystemCapture> {
    let content = SCShareableContent::get().map_err(|e| {
        Error::Permission(format!(
            "Screen Recording permission is required for system audio ({e})"
        ))
    })?;
    let display = content
        .displays()
        .into_iter()
        .next()
        .ok_or_else(|| Error::Audio("No display available for audio capture".into()))?;

    let filter = SCContentFilter::create()
        .with_display(&display)
        .with_excluding_windows(&[])
        .build()
        .map_err(|e| Error::Audio(format!("Cannot build audio filter: {e}")))?;

    let config = SCStreamConfiguration::new()
        .with_captures_audio(true)
        .with_excludes_current_process_audio(true)
        .with_sample_rate(SYSTEM_SAMPLE_RATE as i32)
        .with_channel_count(CHANNELS as i32)
        .with_width(2)
        .with_height(2);

    let mut stream = SCStream::new(&filter, &config)
        .map_err(|e| Error::Audio(format!("Cannot create audio stream: {e}")))?;

    stream
        .add_output_handler(
            move |sample: CMSampleBuffer, output: SCStreamOutputType| {
                if output != SCStreamOutputType::Audio {
                    return;
                }
                let Ok(buffers) = sample.audio_buffer_list() else {
                    return;
                };
                let mono = downmix(&buffers);
                if mono.is_empty() {
                    return;
                }
                levels.set(Source::System, rms(&mono));
                let _ = tx.try_send(Chunk {
                    source: Source::System,
                    sample_rate: SYSTEM_SAMPLE_RATE,
                    samples: mono,
                });
            },
            SCStreamOutputType::Audio,
        )
        .map_err(|e| Error::Audio(format!("Cannot attach audio handler: {e}")))?;

    stream
        .start_capture()
        .map_err(|e| Error::Permission(format!("Cannot start system audio capture: {e}")))?;

    Ok(SystemCapture { _stream: stream })
}

/// ScreenCaptureKit delivers planar float32 for stereo, and interleaved
/// float32 when the framework collapses the planes.
#[cfg(target_os = "macos")]
pub fn downmix(buffers: &AudioBufferList) -> Vec<f32> {
    match buffers.num_buffers() {
        0 => Vec::new(),
        1 => {
            let bytes = match buffers.get(0) {
                Some(buffer) => buffer.data(),
                None => return Vec::new(),
            };
            let samples = bytes_to_f32(bytes);
            samples
                .chunks(CHANNELS)
                .map(|frame| frame.iter().sum::<f32>() / frame.len() as f32)
                .collect()
        }
        count => {
            let planes: Vec<Vec<f32>> = (0..count)
                .filter_map(|i| buffers.get(i))
                .map(|buffer| bytes_to_f32(buffer.data()))
                .collect();
            let len = planes.iter().map(|p| p.len()).min().unwrap_or(0);
            (0..len)
                .map(|i| planes.iter().map(|p| p[i]).sum::<f32>() / planes.len() as f32)
                .collect()
        }
    }
}

#[cfg(target_os = "macos")]
fn bytes_to_f32(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect()
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn converts_little_endian_floats() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&0.5f32.to_le_bytes());
        bytes.extend_from_slice(&(-0.25f32).to_le_bytes());
        assert_eq!(bytes_to_f32(&bytes), vec![0.5, -0.25]);
    }

    #[test]
    fn ignores_partial_samples() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&0.5f32.to_le_bytes());
        bytes.push(0);
        bytes.push(0);
        assert_eq!(bytes_to_f32(&bytes).len(), 1);
    }
}

#[cfg(windows)]
#[path = "system_windows.rs"]
mod windows;
#[cfg(windows)]
pub use windows::{start, SystemCapture};

#[cfg(target_os = "linux")]
#[path = "system_linux.rs"]
mod linux;
#[cfg(target_os = "linux")]
pub use linux::{start, SystemCapture};

/// Any other platform: there is no loopback client yet, so the microphone
/// carries the meeting.
#[cfg(all(not(target_os = "macos"), not(windows), not(target_os = "linux")))]
pub struct SystemCapture;

#[cfg(all(not(target_os = "macos"), not(windows), not(target_os = "linux")))]
pub fn start(_tx: SyncSender<Chunk>, _levels: Arc<Levels>) -> Result<SystemCapture> {
    Err(Error::Audio(
        "System audio capture is not available on this platform yet; the microphone still records"
            .into(),
    ))
}
