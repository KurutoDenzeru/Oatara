//! System audio capture through the Windows audio session loopback.
//!
//! A render endpoint opened in the capture direction returns every sound the
//! machine plays, including calls, browsers, and music. No per-app hook is
//! needed, and no extra permission prompt appears.

use std::sync::mpsc::SyncSender;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use wasapi::{get_default_device, AudioClient, Direction, SampleType, StreamMode, WaveFormat};

use crate::error::{Error, Result};

use super::{rms, Chunk, Levels, Source};

pub const SYSTEM_SAMPLE_RATE: u32 = 48_000;
const CHANNELS: usize = 2;
/// Frames per read. 20 ms at 48 kHz keeps latency low and the chunks small.
const FRAMES: usize = 960;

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
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = stop.clone();
    let handle = thread::Builder::new()
        .name("muesli-system-audio".into())
        .spawn(move || {
            if let Err(error) = run(tx, levels, flag) {
                eprintln!("system audio stopped: {error}");
            }
        })
        .map_err(|error| Error::Audio(format!("Cannot start system audio: {error}")))?;
    Ok(SystemCapture {
        stop,
        handle: Some(handle),
    })
}

fn run(
    tx: SyncSender<Chunk>,
    levels: Arc<Levels>,
    stop: Arc<std::sync::atomic::AtomicBool>,
) -> Result<()> {
    // COM is per thread; the capture loop owns this one. A call from an
    // apartment already initialized returns an HRESULT we can ignore.
    let _ = wasapi::initialize_mta();

    // A render device captured in the other direction is the loopback.
    let device = get_default_device(&Direction::Render)
        .map_err(|error| Error::Audio(format!("No playback device for system audio: {error}")))?;
    let mut client = device
        .get_iaudioclient()
        .map_err(|error| Error::Audio(format!("Windows audio: {error}")))?;

    let format = WaveFormat::new(
        32,
        32,
        &SampleType::Float,
        SYSTEM_SAMPLE_RATE as usize,
        CHANNELS,
        None,
    );
    let (_, min_time) = client
        .get_device_period()
        .map_err(|error| Error::Audio(format!("Windows audio: {error}")))?;
    let mode = StreamMode::EventsShared {
        autoconvert: true,
        buffer_duration_hns: min_time,
    };
    client
        .initialize_client(&format, &Direction::Capture, &mode)
        .map_err(|error| Error::Audio(format!("Cannot open system audio: {error}")))?;
    let event = client
        .set_get_eventhandle()
        .map_err(|error| Error::Audio(format!("Windows audio: {error}")))?;
    let capture = client
        .get_audiocaptureclient()
        .map_err(|error| Error::Audio(format!("Windows audio: {error}")))?;
    client
        .start_stream()
        .map_err(|error| Error::Audio(format!("Cannot start system audio: {error}")))?;

    let mut queue: std::collections::VecDeque<u8> = std::collections::VecDeque::new();
    while !stop.load(std::sync::atomic::Ordering::SeqCst) {
        capture
            .read_from_device_to_deque(&mut queue)
            .map_err(|error| Error::Audio(format!("System audio read: {error}")))?;
        let frame_bytes = 4 * CHANNELS;
        while queue.len() >= frame_bytes * FRAMES {
            let samples = take_frames(&mut queue, FRAMES);
            levels.set(Source::System, rms(&samples));
            if tx
                .send(Chunk {
                    source: Source::System,
                    sample_rate: SYSTEM_SAMPLE_RATE,
                    samples,
                })
                .is_err()
            {
                // The recorder hung up; nothing left to feed.
                let _ = client.stop_stream();
                return Ok(());
            }
        }
        // Event mode blocks until the engine has data; the timeout keeps the
        // stop flag responsive when the machine goes silent.
        let _ = event.wait_for_event(100);
        thread::sleep(Duration::from_millis(1));
    }
    let _ = client.stop_stream();
    Ok(())
}

/// Pull `frames` stereo frames out of the byte queue and fold them to mono.
fn take_frames(queue: &mut std::collections::VecDeque<u8>, frames: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(frames);
    for _ in 0..frames {
        let mut sum = 0.0f32;
        for _ in 0..CHANNELS {
            // The stream is float32 little endian after autoconvert.
            let mut bytes = [0u8; 4];
            for byte in bytes.iter_mut() {
                *byte = queue.pop_front().unwrap_or(0);
            }
            sum += f32::from_le_bytes(bytes);
        }
        out.push(sum / CHANNELS as f32);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_stereo_to_mono() {
        let mut queue = std::collections::VecDeque::new();
        for value in [0.5f32, 0.25, -0.5, -0.25] {
            queue.extend(value.to_le_bytes());
        }
        let samples = take_frames(&mut queue, 2);
        assert_eq!(samples.len(), 2);
        assert!((samples[0] - 0.375).abs() < 1e-6);
        assert!((samples[1] + 0.375).abs() < 1e-6);
        assert!(queue.is_empty());
    }
}
