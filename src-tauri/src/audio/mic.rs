//! Microphone capture through `cpal` (Core Audio on macOS).

use std::sync::mpsc::SyncSender;
use std::sync::Arc;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use crate::error::{Error, Result};

use super::{rms, Chunk, Levels, Source};

/// Open input stream. Dropping this stops capture.
pub struct MicCapture {
    _stream: cpal::Stream,
}

/// Names of every real input device on this Mac, sorted for the picker.
///
/// macOS lists virtual output devices (Teams, Steam) as inputs. A device with no
/// input config cannot record, so drop it here instead of showing a dead entry.
pub fn input_devices() -> Vec<String> {
    let host = cpal::default_host();
    let mut names: Vec<String> = match host.input_devices() {
        Ok(devices) => devices
            .filter(|device| device.default_input_config().is_ok())
            .map(|device| device.to_string())
            .collect(),
        Err(_) => Vec::new(),
    };
    names.sort();
    names.dedup();
    names
}

pub fn start(
    tx: SyncSender<Chunk>,
    levels: Arc<Levels>,
    preferred: Option<&str>,
) -> Result<MicCapture> {
    let host = cpal::default_host();
    // A saved device can disappear; fall back to the system default.
    let device = preferred
        .and_then(|name| {
            host.input_devices()
                .ok()
                .and_then(|mut devices| devices.find(|device| device.to_string() == name))
        })
        .or_else(|| host.default_input_device())
        .ok_or_else(|| Error::Audio("No microphone found".into()))?;
    let supported = device
        .default_input_config()
        .map_err(|e| Error::Audio(format!("Microphone unavailable: {e}")))?;

    let channels = supported.channels() as usize;
    let rate = supported.sample_rate();
    let config = cpal::StreamConfig {
        channels: supported.channels(),
        sample_rate: supported.sample_rate(),
        buffer_size: cpal::BufferSize::Default,
    };

    let stream = device
        .build_input_stream::<f32, _, _>(
            config,
            move |data: &[f32], _| {
                if channels == 0 {
                    return;
                }
                let mono: Vec<f32> = data
                    .chunks(channels)
                    .map(|frame| frame.iter().sum::<f32>() / channels as f32)
                    .collect();
                levels.set(Source::Mic, rms(&mono));
                // A full queue means the writer is behind; dropping a block beats
                // stalling the audio thread.
                let _ = tx.try_send(Chunk {
                    source: Source::Mic,
                    sample_rate: rate,
                    samples: mono,
                });
            },
            |_err| {},
            None,
        )
        .map_err(|e| Error::Audio(format!("Cannot open microphone: {e}")))?;

    stream
        .play()
        .map_err(|e| Error::Audio(format!("Cannot start microphone: {e}")))?;

    Ok(MicCapture { _stream: stream })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enumerates_input_devices_without_panicking() {
        let names = input_devices();
        assert!(names.len() < 64, "unexpected device count: {}", names.len());
        let mut sorted = names.clone();
        sorted.sort();
        assert_eq!(names, sorted);
    }
}
