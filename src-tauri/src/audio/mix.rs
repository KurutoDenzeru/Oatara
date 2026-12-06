//! Mixing the two capture streams into one file for transcription.
//!
//! Both inputs are written by [`crate::audio::wav::MonoWriter`], so they are
//! mono 16-bit PCM at the target rate. The mix streams in blocks: a two hour
//! meeting never sits in memory.

use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use hound::WavReader;

use crate::audio::wav::MonoWriter;
use crate::error::{Error, Result};

use super::TARGET_RATE;

const BLOCK: usize = 8_192;

/// Sum two recordings into `out` with equal gain, clamped to the audio range.
/// Either input may be missing. Returns the number of samples written.
pub fn mix_files(
    first: Option<&Path>,
    second: Option<&Path>,
    out: &Path,
    gain: f32,
) -> Result<u64> {
    let mut first_reader = first.map(open_mono).transpose()?;
    let mut second_reader = second.map(open_mono).transpose()?;
    let mut writer = MonoWriter::create(out, TARGET_RATE)?;
    let mut first_block = Vec::with_capacity(BLOCK);
    let mut second_block = Vec::with_capacity(BLOCK);
    let mut mixed = Vec::with_capacity(BLOCK);
    let mut written = 0u64;

    loop {
        read_block(&mut first_reader, &mut first_block)?;
        read_block(&mut second_reader, &mut second_block)?;
        if first_block.is_empty() && second_block.is_empty() {
            break;
        }

        let len = first_block.len().max(second_block.len());
        mixed.clear();
        for index in 0..len {
            let a = first_block.get(index).copied().unwrap_or(0.0) * gain;
            let b = second_block.get(index).copied().unwrap_or(0.0) * gain;
            mixed.push((a + b).clamp(-1.0, 1.0));
        }
        writer.write(&mixed)?;
        written += len as u64;
    }

    writer.finish()?;
    Ok(written)
}

/// Raise one source so its peak reaches `target`, capped at `max_gain`.
///
/// A built-in mic often records speech at a few percent of full scale, which
/// transcribes badly. Peak normalizing before the mix keeps the signal healthy
/// without touching the source when it is already loud.
pub fn normalize_peak(path: &Path, target: f32, max_gain: f32) -> Result<f32> {
    let mut reader = open_mono(path)?;
    let mut peak: f32 = 0.0;
    for sample in reader.samples::<i16>() {
        let value = sample.map_err(|e| Error::Audio(e.to_string()))? as f32 / 32_768.0;
        peak = peak.max(value.abs());
    }
    if peak <= f32::EPSILON {
        return Ok(1.0);
    }
    let gain = (target / peak).min(max_gain).max(1.0);
    if gain <= 1.01 {
        return Ok(1.0);
    }

    let buffer = path.with_extension("gain.wav");
    let mut reader = open_mono(path)?;
    let mut writer = MonoWriter::create(&buffer, TARGET_RATE)?;
    let mut block: Vec<f32> = Vec::with_capacity(BLOCK);
    loop {
        block.clear();
        for sample in reader.samples::<i16>().take(BLOCK) {
            block.push(sample.map_err(|e| Error::Audio(e.to_string()))? as f32 / 32_768.0);
        }
        if block.is_empty() {
            break;
        }
        for value in &mut block {
            *value = (*value * gain).clamp(-1.0, 1.0);
        }
        writer.write(&block)?;
    }
    writer.finish()?;
    std::fs::rename(&buffer, path)?;
    Ok(gain)
}

fn open_mono(path: &Path) -> Result<WavReader<BufReader<File>>> {
    let reader = WavReader::open(path).map_err(|e| Error::Audio(e.to_string()))?;
    let spec = reader.spec();
    if spec.channels != 1 || spec.bits_per_sample != 16 {
        return Err(Error::Audio(format!(
            "{} is not a mono 16-bit recording",
            path.display()
        )));
    }
    Ok(reader)
}

fn read_block(reader: &mut Option<WavReader<BufReader<File>>>, out: &mut Vec<f32>) -> Result<()> {
    out.clear();
    let Some(reader) = reader else {
        return Ok(());
    };
    for sample in reader.samples::<i16>().take(BLOCK) {
        out.push(sample.map_err(|e| Error::Audio(e.to_string()))? as f32 / 32_768.0);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::wav;

    fn source(dir: &Path, name: &str, samples: &[f32]) -> std::path::PathBuf {
        let path = dir.join(name);
        wav::write_mono(&path, TARGET_RATE, samples).unwrap();
        path
    }

    fn mixed(dir: &Path, name: &str) -> Vec<f32> {
        wav::read_mono(dir.join(name)).unwrap().1
    }

    #[test]
    fn sums_both_sources() {
        let dir = tempfile::tempdir().unwrap();
        let a = source(dir.path(), "a.wav", &[0.25, 0.5, -0.5]);
        let b = source(dir.path(), "b.wav", &[0.25, -0.25, 0.0]);
        let out = dir.path().join("out.wav");

        let count = mix_files(Some(&a), Some(&b), &out, 1.0).unwrap();
        assert_eq!(count, 3);
        let samples = mixed(dir.path(), "out.wav");
        assert!((samples[0] - 0.5).abs() < 1e-3);
        assert!((samples[1] - 0.25).abs() < 1e-3);
        assert!((samples[2] + 0.5).abs() < 1e-3);
    }

    #[test]
    fn clamps_instead_of_wrapping() {
        let dir = tempfile::tempdir().unwrap();
        let a = source(dir.path(), "a.wav", &[0.9, -0.9]);
        let b = source(dir.path(), "b.wav", &[0.9, -0.9]);
        let out = dir.path().join("out.wav");

        mix_files(Some(&a), Some(&b), &out, 1.0).unwrap();
        let samples = mixed(dir.path(), "out.wav");
        assert!((samples[0] - 1.0).abs() < 1e-3);
        assert!((samples[1] + 1.0).abs() < 1e-3);
    }

    #[test]
    fn pads_the_shorter_source() {
        let dir = tempfile::tempdir().unwrap();
        let a = source(dir.path(), "a.wav", &[0.2]);
        let b = source(dir.path(), "b.wav", &[0.1, 0.1, 0.1]);
        let out = dir.path().join("out.wav");

        let count = mix_files(Some(&a), Some(&b), &out, 1.0).unwrap();
        assert_eq!(count, 3);
        let samples = mixed(dir.path(), "out.wav");
        assert!((samples[0] - 0.3).abs() < 1e-3);
        assert!((samples[2] - 0.1).abs() < 1e-3);
    }

    #[test]
    fn handles_a_missing_source() {
        let dir = tempfile::tempdir().unwrap();
        let a = source(dir.path(), "a.wav", &[0.4, -0.4]);
        let out = dir.path().join("out.wav");

        let count = mix_files(Some(&a), None, &out, 0.5).unwrap();
        assert_eq!(count, 2);
        let samples = mixed(dir.path(), "out.wav");
        assert!((samples[0] - 0.2).abs() < 1e-3);
    }

    #[test]
    fn keeps_long_files_flat_in_memory() {
        // Two blocks of silence from each source still stream through.
        let dir = tempfile::tempdir().unwrap();
        let long = vec![0.1f32; BLOCK * 2 + 7];
        let a = source(dir.path(), "a.wav", &long);
        let out = dir.path().join("out.wav");

        let count = mix_files(Some(&a), None, &out, 1.0).unwrap();
        assert_eq!(count, long.len() as u64);
        assert_eq!(mixed(dir.path(), "out.wav").len(), long.len());
    }

    #[test]
    fn rejects_a_file_it_did_not_write() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mono16.wav");
        wav::write_mono(&path, TARGET_RATE, &[0.1]).unwrap();

        let stereo = dir.path().join("stereo.wav");
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: TARGET_RATE,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(&stereo, spec).unwrap();
        // One frame needs both channels, or hound refuses to finalize.
        writer.write_sample(0i16).unwrap();
        writer.write_sample(0i16).unwrap();
        writer.finalize().unwrap();

        let error = mix_files(Some(&stereo), None, &dir.path().join("out.wav"), 1.0).unwrap_err();
        assert!(error.to_string().contains("mono 16-bit"));
    }

    #[test]
    fn normalizes_a_quiet_source_to_the_target_peak() {
        let dir = tempfile::tempdir().unwrap();
        let path = source(dir.path(), "quiet.wav", &[0.02, -0.04, 0.03]);
        let gain = normalize_peak(&path, 0.89, 8.0).unwrap();
        assert_eq!(gain, 8.0, "gain should stop at the cap");
        let samples = mixed(dir.path(), "quiet.wav");
        let peak = samples.iter().fold(0f32, |acc, s| acc.max(s.abs()));
        assert!((peak - 0.32).abs() < 0.02, "peak was {peak}");
    }

    #[test]
    fn leaves_a_loud_source_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = source(dir.path(), "loud.wav", &[0.5, -0.95]);
        let gain = normalize_peak(&path, 0.89, 8.0).unwrap();
        assert_eq!(gain, 1.0);
    }

    #[test]
    fn silent_source_is_not_amplified() {
        let dir = tempfile::tempdir().unwrap();
        let path = source(dir.path(), "silent.wav", &[0.0, 0.0]);
        assert_eq!(normalize_peak(&path, 0.89, 8.0).unwrap(), 1.0);
    }
}
