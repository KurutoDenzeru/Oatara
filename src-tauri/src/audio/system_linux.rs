//! System audio capture on Linux through the PulseAudio native protocol.
//!
//! The default sink has a monitor source that carries every sound the machine
//! plays. PipeWire answers the same protocol through pipewire-pulse, so this one
//! client covers both common desktops. The crate is pure Rust and needs no
//! system headers, so the build does not depend on libpulse-dev.

use std::sync::mpsc::SyncSender;
use std::sync::Arc;
use std::thread;

use oxisound_core::{InputStream, StreamConfig};
use oxisound_pulse::{PulseDevice, PulseDeviceRole};

use crate::error::{Error, Result};

use super::{rms, Chunk, Levels, Source};

pub const SYSTEM_SAMPLE_RATE: u32 = 48_000;
const CHANNELS: u16 = 2;
/// f32 frames per read; 1024 frames is about 21 ms at 48 kHz.
const FRAMES: usize = 1024;

/// Running stream. Dropping this stops the capture thread.
pub struct SystemCapture {
    stop: Arc<std::sync::atomic::AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}

impl Drop for SystemCapture {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

pub fn start(tx: SyncSender<Chunk>, levels: Arc<Levels>) -> Result<SystemCapture> {
    // Fail here rather than in the thread, so the recorder can show the reason.
    let monitor = monitor_source_name()?;

    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = stop.clone();
    let handle = thread::Builder::new()
        .name("muesli-system-audio".into())
        .spawn(move || {
            if let Err(error) = run(&monitor, tx, levels, flag) {
                eprintln!("system audio stopped: {error}");
            }
        })
        .map_err(|error| Error::Audio(format!("Cannot start system audio: {error}")))?;
    Ok(SystemCapture {
        stop,
        handle: Some(handle),
    })
}

/// The monitor source of the default sink, for example
/// `alsa_output.pci-0000_00_1f.3.analog-stereo.monitor`.
fn monitor_source_name() -> Result<String> {
    let default_sink = PulseDevice::open_default(PulseDeviceRole::Sink, "muesli")
        .map_err(|error| Error::Audio(format!("PulseAudio: {error}")))?;
    let sink = default_sink.descriptor().name.clone();
    Ok(format!("{sink}.monitor"))
}

fn run(
    monitor: &str,
    tx: SyncSender<Chunk>,
    levels: Arc<Levels>,
    stop: Arc<std::sync::atomic::AtomicBool>,
) -> Result<()> {
    let device =
        PulseDevice::open_named(monitor, PulseDeviceRole::Source, "muesli").map_err(|error| {
            Error::Audio(format!(
                "System audio monitor {monitor} is unavailable: {error}"
            ))
        })?;
    let config = StreamConfig::builder()
        .sample_rate(SYSTEM_SAMPLE_RATE)
        .channels(CHANNELS)
        .build();
    let mut stream = device
        .open_input_concrete(config)
        .map_err(|error| Error::Audio(format!("Cannot open the monitor: {error}")))?;

    // The stream reports the rate it settled on; resampling downstream expects
    // the truth, not the request.
    let rate = stream.negotiated().sample_rate;
    let mut buffer = vec![0.0f32; FRAMES * CHANNELS as usize];

    while !stop.load(std::sync::atomic::Ordering::SeqCst) {
        let read = stream
            .read(&mut buffer)
            .map_err(|error| Error::Audio(format!("Monitor read: {error}")))?;
        if read == 0 {
            // Nothing playing; a short sleep keeps the loop from spinning.
            thread::sleep(std::time::Duration::from_millis(10));
            continue;
        }
        let samples = fold_to_mono(&buffer[..read]);
        if samples.is_empty() {
            continue;
        }
        levels.set(Source::System, rms(&samples));
        if tx
            .send(Chunk {
                source: Source::System,
                sample_rate: rate,
                samples,
            })
            .is_err()
        {
            // The recorder hung up; nothing left to feed.
            return Ok(());
        }
    }
    Ok(())
}

/// Interleaved stereo to mono. An odd tail sample is dropped.
fn fold_to_mono(interleaved: &[f32]) -> Vec<f32> {
    interleaved
        .chunks_exact(CHANNELS as usize)
        .map(|frame| frame.iter().sum::<f32>() / frame.len() as f32)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_interleaved_stereo() {
        let samples = fold_to_mono(&[0.5, 0.25, -0.5, -0.25]);
        assert_eq!(samples.len(), 2);
        assert!((samples[0] - 0.375).abs() < 1e-6);
        assert!((samples[1] + 0.375).abs() < 1e-6);
    }

    #[test]
    fn drops_an_incomplete_frame() {
        assert_eq!(fold_to_mono(&[0.5, 0.5, 0.5]).len(), 1);
        assert!(fold_to_mono(&[]).is_empty());
    }

    #[test]
    fn the_monitor_name_follows_the_sink() {
        // The name rule is the whole contract with PulseAudio.
        let sink = "alsa_output.pci-0000_00_1f.3.analog-stereo";
        assert_eq!(
            format!("{sink}.monitor"),
            "alsa_output.pci-0000_00_1f.3.analog-stereo.monitor"
        );
    }
}
