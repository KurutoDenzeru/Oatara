//! Mono 16-bit WAV read and write. Recording streams straight to disk so a long
//! meeting never sits in memory.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use hound::{SampleFormat, WavReader, WavSpec, WavWriter};

use crate::error::{Error, Result};

/// Batch writer used by tests and one-shot tooling; recording streams instead.
#[cfg(test)]
pub fn write_mono<P: AsRef<Path>>(path: P, sample_rate: u32, samples: &[f32]) -> Result<()> {
    let spec = WavSpec {
        channels: 1,
        sample_rate,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut writer = WavWriter::create(path, spec).map_err(|e| Error::Audio(e.to_string()))?;
    for sample in samples {
        writer
            .write_sample(to_i16(*sample))
            .map_err(|e| Error::Audio(e.to_string()))?;
    }
    writer.finalize().map_err(|e| Error::Audio(e.to_string()))
}

/// Streaming writer for one capture source.
pub struct MonoWriter {
    writer: WavWriter<std::io::BufWriter<std::fs::File>>,
}

impl MonoWriter {
    pub fn create<P: AsRef<Path>>(path: P, sample_rate: u32) -> Result<Self> {
        let spec = WavSpec {
            channels: 1,
            sample_rate,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        let writer = WavWriter::create(path, spec).map_err(|e| Error::Audio(e.to_string()))?;
        Ok(Self { writer })
    }

    pub fn write(&mut self, samples: &[f32]) -> Result<()> {
        for sample in samples {
            self.writer
                .write_sample(to_i16(*sample))
                .map_err(|e| Error::Audio(e.to_string()))?;
        }
        Ok(())
    }

    pub fn finish(self) -> Result<()> {
        self.writer
            .finalize()
            .map_err(|e| Error::Audio(e.to_string()))
    }
}

/// Read any WAV as mono `f32`. Stereo and multi-channel input is averaged.
pub fn read_mono<P: AsRef<Path>>(path: P) -> Result<(u32, Vec<f32>)> {
    let mut reader = WavReader::open(path).map_err(|e| Error::Audio(e.to_string()))?;
    let spec = reader.spec();
    let channels = spec.channels.max(1) as usize;
    let mut mono = Vec::with_capacity(reader.len() as usize / channels);
    let mut acc = 0.0f64;

    match spec.sample_format {
        SampleFormat::Float => {
            for (i, sample) in reader.samples::<f32>().enumerate() {
                acc += sample.map_err(|e| Error::Audio(e.to_string()))? as f64;
                if (i + 1) % channels == 0 {
                    mono.push((acc / channels as f64) as f32);
                    acc = 0.0;
                }
            }
        }
        SampleFormat::Int => {
            let scale = 1.0 / (1i64 << (spec.bits_per_sample - 1)) as f64;
            for (i, sample) in reader.samples::<i32>().enumerate() {
                acc += sample.map_err(|e| Error::Audio(e.to_string()))? as f64 * scale;
                if (i + 1) % channels == 0 {
                    mono.push((acc / channels as f64) as f32);
                    acc = 0.0;
                }
            }
        }
    }

    Ok((spec.sample_rate, mono))
}

/// Byte offset of the first sample. Walks the RIFF chunks, so it works on a
/// file whose writer never patched the sizes.
pub fn data_offset(file: &mut File) -> Result<u64> {
    let mut header = [0u8; 12];
    file.read_exact(&mut header)?;
    if &header[0..4] != b"RIFF" || &header[8..12] != b"WAVE" {
        return Err(Error::Audio("Not a WAV file".into()));
    }
    let mut position = 12u64;
    loop {
        let mut chunk = [0u8; 8];
        file.read_exact(&mut chunk)?;
        let size = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]) as u64;
        if &chunk[0..4] == b"data" {
            return Ok(position + 8);
        }
        position += 8 + size + (size & 1);
        file.seek(SeekFrom::Start(position))?;
    }
}

/// Data bytes claimed by the header. Zero means the writer never finalized.
pub fn declared_data_bytes(path: &Path) -> Result<u64> {
    let mut file = File::open(path)?;
    let offset = data_offset(&mut file)?;
    file.seek(SeekFrom::Start(offset - 4))?;
    let mut bytes = [0u8; 4];
    file.read_exact(&mut bytes)?;
    Ok(u32::from_le_bytes(bytes) as u64)
}

/// Repair the sizes of a WAV whose writer died before its final flush. A real
/// kill leaves both size fields at zero, and hound then reads no samples.
/// Returns the number of data bytes after the repair.
pub fn repair_header(path: &Path) -> Result<u64> {
    let mut file = OpenOptions::new().read(true).write(true).open(path)?;
    let total = file.metadata()?.len();
    let offset = data_offset(&mut file)?;
    if total < offset {
        return Err(Error::Audio("WAV file is shorter than its header".into()));
    }
    // A kill can land in the middle of the last sample.
    let data_bytes = ((total - offset) & !1) as u32;
    let final_size = offset + data_bytes as u64;

    file.seek(SeekFrom::Start(4))?;
    file.write_all(&((final_size - 8) as u32).to_le_bytes())?;
    file.seek(SeekFrom::Start(offset - 4))?;
    file.write_all(&data_bytes.to_le_bytes())?;
    if total > final_size {
        file.set_len(final_size)?;
    }
    file.flush()?;
    Ok(data_bytes as u64)
}

fn to_i16(sample: f32) -> i16 {
    let scaled = sample.clamp(-1.0, 1.0) * i16::MAX as f32;
    scaled.round() as i16
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_keeps_samples() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.wav");
        let samples = vec![0.0, 0.5, -0.5, 1.0, -1.0];
        write_mono(&path, 16_000, &samples).unwrap();

        let (rate, read) = read_mono(&path).unwrap();
        assert_eq!(rate, 16_000);
        assert_eq!(read.len(), samples.len());
        for (a, b) in samples.iter().zip(read.iter()) {
            assert!((a - b).abs() < 1e-3, "{a} vs {b}");
        }
    }

    fn zero_sizes(path: &Path) {
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .open(path)
            .unwrap();
        file.seek(SeekFrom::Start(4)).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.seek(SeekFrom::Start(40)).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.flush().unwrap();
    }

    #[test]
    fn repairs_a_header_that_a_kill_left_at_zero() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("crash.wav");
        let mut writer = MonoWriter::create(&path, 16_000).unwrap();
        writer.write(&[0.5; 1_600]).unwrap();
        drop(writer);

        // A kill leaves the sizes that hound wrote at creation: zero.
        zero_sizes(&path);
        let (_, silent) = read_mono(&path).unwrap();
        assert!(silent.is_empty(), "hound should see no data before repair");

        assert_eq!(repair_header(&path).unwrap(), 3_200);
        let (rate, samples) = read_mono(&path).unwrap();
        assert_eq!(rate, 16_000);
        assert_eq!(samples.len(), 1_600);
    }

    #[test]
    fn repair_drops_an_incomplete_last_sample() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("odd.wav");
        let mut writer = MonoWriter::create(&path, 16_000).unwrap();
        writer.write(&[0.5; 100]).unwrap();
        drop(writer);
        let mut file = OpenOptions::new().append(true).open(&path).unwrap();
        file.write_all(&[7u8]).unwrap();
        drop(file);

        assert_eq!(repair_header(&path).unwrap(), 200);
        assert_eq!(std::fs::metadata(&path).unwrap().len(), 244);
    }

    #[test]
    fn repair_keeps_a_finalized_file_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clean.wav");
        write_mono(&path, 16_000, &[0.1, 0.2, 0.3]).unwrap();
        let before = std::fs::read(&path).unwrap();

        assert_eq!(repair_header(&path).unwrap(), 6);
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }

    #[test]
    fn clamps_out_of_range_input() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("b.wav");
        write_mono(&path, 16_000, &[2.0, -3.0]).unwrap();
        let (_, read) = read_mono(&path).unwrap();
        assert!(read[0] > 0.99);
        assert!(read[1] < -0.99);
    }

    #[test]
    fn streaming_writer_matches_batch_writer() {
        let dir = tempfile::tempdir().unwrap();
        let samples = vec![0.1, -0.2, 0.3, -0.4, 0.5];

        let batch = dir.path().join("batch.wav");
        write_mono(&batch, 16_000, &samples).unwrap();

        let streamed = dir.path().join("streamed.wav");
        let mut writer = MonoWriter::create(&streamed, 16_000).unwrap();
        writer.write(&samples[..2]).unwrap();
        writer.write(&samples[2..]).unwrap();
        writer.finish().unwrap();

        let (_, a) = read_mono(&batch).unwrap();
        let (_, b) = read_mono(&streamed).unwrap();
        assert_eq!(a, b);
    }
}
