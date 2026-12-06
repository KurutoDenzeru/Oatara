//! Audio capture: microphone plus system audio, resampled and written to disk.

pub mod live;
pub mod mic;
pub mod mix;
pub mod recorder;
pub mod resample;
pub mod system;
pub mod wav;

use std::sync::atomic::{AtomicU32, Ordering};

/// Everything downstream works at this rate, including sherpa-onnx.
pub const TARGET_RATE: u32 = 16_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Mic,
    System,
}

/// One block from a capture stream, already mixed to mono but still at the
/// device rate.
#[derive(Debug)]
pub struct Chunk {
    pub source: Source,
    pub sample_rate: u32,
    pub samples: Vec<f32>,
}

/// Latest energy per source, read by the recording indicator.
#[derive(Debug, Default)]
pub struct Levels {
    mic: AtomicU32,
    system: AtomicU32,
}

impl Levels {
    pub fn set(&self, source: Source, value: f32) {
        let cell = match source {
            Source::Mic => &self.mic,
            Source::System => &self.system,
        };
        cell.store(value.to_bits(), Ordering::Relaxed);
    }

    pub fn get(&self) -> (f32, f32) {
        (
            f32::from_bits(self.mic.load(Ordering::Relaxed)),
            f32::from_bits(self.system.load(Ordering::Relaxed)),
        )
    }
}

pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|s| s * s).sum();
    (sum / samples.len() as f32).sqrt()
}
