//! One recording session: start both capture streams, stream to disk, then mix
//! the result into a single 16 kHz file for transcription.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::error::{Error, Result};

use super::live::{self, LiveOptions, LiveSegment};
use super::resample::Resampler;
use super::wav::MonoWriter;
use super::{mic, mix, system, wav, Chunk, Levels, Source, TARGET_RATE};

const MIX_GAIN: f32 = 0.8;

/// Peak each source is lifted to before the mix, and the cap on that lift.
/// Shared by a normal stop and a crash recovery so both sound the same.
const TARGET_PEAK: f32 = 0.89;
const MIC_MAX_GAIN: f32 = 8.0;
const SYSTEM_MAX_GAIN: f32 = 4.0;

pub struct RecordingOptions {
    pub dir: PathBuf,
    pub mic: bool,
    pub system: bool,
    pub mic_device: Option<String>,
    /// Present when the live panel can run: the model is installed and the
    /// setting is on.
    pub live: Option<LiveOptions>,
    pub on_live: Option<Arc<dyn Fn(LiveSegment) + Send + Sync>>,
}

/// Mix a recording the app never finished, for example after a crash.
/// Returns the number of samples written to `mixed.wav`.
pub fn recover(dir: &Path) -> Result<u64> {
    let mixed = dir.join("mixed.wav");
    if mixed.exists() {
        // A kill during the final mix leaves the same zero sizes.
        if wav::declared_data_bytes(&mixed)? == 0 {
            let bytes = wav::repair_header(&mixed)?;
            if bytes == 0 {
                return Err(Error::NotFound("The mix has no audio to recover".into()));
            }
            return Ok(bytes / 2);
        }
        return Err(Error::Invalid("This recording was already mixed".into()));
    }

    let mic = dir.join("mic.wav");
    let system = dir.join("system.wav");
    let mic = mic.exists().then(|| mic.clone());
    let system = system.exists().then(|| system.clone());
    if mic.is_none() && system.is_none() {
        return Err(Error::NotFound("No source audio to recover".into()));
    }
    // A kill leaves the WAV headers at zero. Repair them from the file length,
    // or the mix reads no samples.
    for path in [&mic, &system].into_iter().flatten() {
        crate::audio::wav::repair_header(path)?;
    }
    normalize_sources(mic.as_deref(), system.as_deref());
    mix::mix_files(
        mic.as_deref(),
        system.as_deref(),
        &dir.join("mixed.wav"),
        MIX_GAIN,
    )
}

/// Lift each source to a healthy peak before the mix, capped so room noise is
/// not blown up with the speech. A quiet mic transcribes badly.
fn normalize_sources(mic: Option<&Path>, system: Option<&Path>) -> Vec<String> {
    let mut warnings = Vec::new();
    if let Some(path) = mic {
        if let Err(error) = mix::normalize_peak(path, TARGET_PEAK, MIC_MAX_GAIN) {
            warnings.push(format!("Microphone level: {error}"));
        }
    }
    if let Some(path) = system {
        if let Err(error) = mix::normalize_peak(path, TARGET_PEAK, SYSTEM_MAX_GAIN) {
            warnings.push(format!("System level: {error}"));
        }
    }
    warnings
}

#[derive(Debug, Clone)]
pub struct Recording {
    pub duration_ms: u64,
    /// Sources that were requested but could not start.
    pub warnings: Vec<String>,
}

/// Live recording handle owned by the app state.
pub struct Recorder {
    stop_flag: Arc<AtomicBool>,
    levels: Arc<Levels>,
    join: Option<JoinHandle<Result<Recording>>>,
    started: Instant,
}

impl Recorder {
    pub fn start(options: RecordingOptions) -> Result<Self> {
        if !options.mic && !options.system {
            return Err(Error::Invalid("Enable a microphone or system audio".into()));
        }
        fs::create_dir_all(&options.dir)?;

        let stop_flag = Arc::new(AtomicBool::new(false));
        let levels = Arc::new(Levels::default());
        let flag = stop_flag.clone();
        let level_ref = levels.clone();

        let join = thread::Builder::new()
            .name("muesli-capture".into())
            .spawn(move || run(options, flag, level_ref))
            .map_err(|e| Error::Audio(format!("Cannot start capture thread: {e}")))?;

        Ok(Self {
            stop_flag,
            levels,
            join: Some(join),
            started: Instant::now(),
        })
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    pub fn levels(&self) -> (f32, f32) {
        self.levels.get()
    }

    pub fn stop(mut self) -> Result<Recording> {
        self.stop_flag.store(true, Ordering::SeqCst);
        self.join_recording()
    }

    fn join_recording(&mut self) -> Result<Recording> {
        match self.join.take() {
            Some(handle) => match handle.join() {
                Ok(result) => result,
                Err(_) => Err(Error::Audio("Capture thread stopped unexpectedly".into())),
            },
            None => Err(Error::Invalid("Recording already stopped".into())),
        }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
    }
}

fn run(options: RecordingOptions, stop: Arc<AtomicBool>, levels: Arc<Levels>) -> Result<Recording> {
    let mic_path = options.dir.join("mic.wav");
    let system_path = options.dir.join("system.wav");
    let mixed_path = options.dir.join("mixed.wav");

    let (tx, rx) = mpsc::sync_channel::<Chunk>(128);
    let mut warnings = Vec::new();

    // Capture streams live on this thread: both are `!Send` platform handles.
    let mut mic_capture = None;
    if options.mic {
        match mic::start(tx.clone(), levels.clone(), options.mic_device.as_deref()) {
            Ok(capture) => mic_capture = Some(capture),
            Err(error) => {
                if !options.system {
                    return Err(error);
                }
                warnings.push(error.to_string());
            }
        }
    }
    let mic_path = if mic_capture.is_some() {
        Some(mic_path)
    } else {
        None
    };

    let mut system_capture = None;
    if options.system {
        match system::start(tx.clone(), levels.clone()) {
            Ok(capture) => system_capture = Some(capture),
            Err(error) => {
                // Windows and Linux have no system audio backend yet. The
                // microphone alone still makes a usable meeting.
                if !options.mic || mic_capture.is_none() {
                    return Err(error);
                }
                warnings.push(error.to_string());
            }
        }
    }
    let system_path = if system_capture.is_some() {
        Some(system_path)
    } else {
        None
    };

    if mic_capture.is_none() && system_capture.is_none() {
        let message = if warnings.is_empty() {
            "No audio source could start".to_string()
        } else {
            warnings.join(". ")
        };
        return Err(Error::Audio(message));
    }
    drop(tx);

    let mut sink = Sink::new(mic_path.as_ref(), system_path.as_ref())?;

    let live_stop = Arc::new(AtomicBool::new(false));
    let live_handle = match (options.live, options.on_live) {
        (Some(spec), Some(emit)) => {
            let flag = live_stop.clone();
            let mic_live = mic_path.clone();
            let system_live = system_path.clone();
            Some(
                thread::Builder::new()
                    .name("muesli-live".into())
                    .spawn(move || {
                        if let Err(error) =
                            live::run(mic_live, system_live, spec, MIX_GAIN, flag, emit)
                        {
                            eprintln!("live transcript stopped: {error}");
                        }
                    })
                    .map_err(|e| Error::Audio(format!("Cannot start live thread: {e}")))?,
            )
        }
        _ => None,
    };

    loop {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(chunk) => sink.push(chunk)?,
            Err(RecvTimeoutError::Timeout) => {
                if stop.load(Ordering::SeqCst) {
                    break;
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    while let Ok(chunk) = rx.try_recv() {
        sink.push(chunk)?;
    }

    // Stop the preview before the writers flush their last block.
    live_stop.store(true, Ordering::SeqCst);
    if let Some(handle) = live_handle {
        let _ = handle.join();
    }

    // Dropping the captures stops the streams before the files are finalized.
    drop(mic_capture);
    drop(system_capture);
    sink.finish()?;

    // Sample counts come from the writer, so an empty source is dropped without
    // reading the file back. Mixing streams in blocks.
    let mic_samples = sink.mic.samples;
    let system_samples = sink.system.samples;
    let mut mic_path = mic_path;
    let mut system_path = system_path;
    if mic_samples == 0 {
        drop_source(&mut mic_path);
    }
    if system_samples == 0 {
        drop_source(&mut system_path);
    }
    let duration_ms = mic_samples.max(system_samples) * 1000 / TARGET_RATE as u64;

    warnings.extend(normalize_sources(
        mic_path.as_deref(),
        system_path.as_deref(),
    ));

    mix::mix_files(
        mic_path.as_deref(),
        system_path.as_deref(),
        &mixed_path,
        MIX_GAIN,
    )?;

    Ok(Recording {
        duration_ms,
        warnings,
    })
}

fn drop_source(path: &mut Option<PathBuf>) {
    if let Some(path) = path.take() {
        let _ = fs::remove_file(path);
    }
}

/// Writes each source as it arrives, resampling to the target rate on the way.
struct Sink {
    mic: SourceSink,
    system: SourceSink,
}

struct SourceSink {
    writer: Option<MonoWriter>,
    resampler: Option<Resampler>,
    out: Vec<f32>,
    samples: u64,
}

impl Sink {
    fn new(mic_path: Option<&PathBuf>, system_path: Option<&PathBuf>) -> Result<Self> {
        Ok(Self {
            mic: SourceSink::new(mic_path)?,
            system: SourceSink::new(system_path)?,
        })
    }

    fn push(&mut self, chunk: Chunk) -> Result<()> {
        match chunk.source {
            Source::Mic => self.mic.push(&chunk),
            Source::System => self.system.push(&chunk),
        }
    }

    fn finish(&mut self) -> Result<()> {
        self.mic.finish()?;
        self.system.finish()
    }
}

impl SourceSink {
    fn new(path: Option<&PathBuf>) -> Result<Self> {
        let writer = match path {
            Some(path) => Some(MonoWriter::create(path, TARGET_RATE)?),
            None => None,
        };
        Ok(Self {
            writer,
            resampler: None,
            out: Vec::with_capacity(8192),
            samples: 0,
        })
    }

    fn push(&mut self, chunk: &Chunk) -> Result<()> {
        let Some(writer) = self.writer.as_mut() else {
            return Ok(());
        };
        let resampler = self
            .resampler
            .get_or_insert_with(|| Resampler::new(chunk.sample_rate, TARGET_RATE));
        self.out.clear();
        resampler.process(&chunk.samples, &mut self.out);
        writer.write(&self.out)?;
        self.samples += self.out.len() as u64;
        Ok(())
    }

    fn finish(&mut self) -> Result<()> {
        if let Some(mut writer) = self.writer.take() {
            if let Some(resampler) = self.resampler.as_mut() {
                self.out.clear();
                resampler.flush(&mut self.out);
                writer.write(&self.out)?;
                self.samples += self.out.len() as u64;
            }
            writer.finish()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::wav;

    #[test]
    fn sink_writes_resampled_audio() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mic.wav");
        let mut sink = SourceSink::new(Some(&path)).unwrap();

        // 100 ms of 48 kHz input becomes 100 ms at 16 kHz.
        let samples: Vec<f32> = (0..4_800).map(|i| (i as f32 * 0.001).sin() * 0.5).collect();
        sink.push(&Chunk {
            source: Source::Mic,
            sample_rate: 48_000,
            samples,
        })
        .unwrap();
        sink.finish().unwrap();

        let (rate, written) = wav::read_mono(&path).unwrap();
        assert_eq!(rate, TARGET_RATE);
        assert!(
            (written.len() as i64 - 1_600).abs() < 20,
            "{}",
            written.len()
        );
    }

    #[test]
    fn sink_ignores_disabled_source() {
        let mut sink = SourceSink::new(None).unwrap();
        sink.push(&Chunk {
            source: Source::Mic,
            sample_rate: 48_000,
            samples: vec![0.1; 480],
        })
        .unwrap();
        sink.finish().unwrap();
        assert_eq!(sink.samples, 0);
    }

    #[test]
    fn recovers_a_recording_that_never_mixed() {
        let dir = tempfile::tempdir().unwrap();
        // Quiet sources: recovery has to lift them before the mix.
        wav::write_mono(dir.path().join("mic.wav"), TARGET_RATE, &[0.01, 0.01]).unwrap();
        wav::write_mono(dir.path().join("system.wav"), TARGET_RATE, &[0.01, 0.01]).unwrap();

        let samples = recover(dir.path()).unwrap();
        assert_eq!(samples, 2);
        let (_, mixed) = wav::read_mono(dir.path().join("mixed.wav")).unwrap();
        // Raw 0.01 + 0.01 would mix to 0.016; normalization raises it well above.
        assert!(
            mixed[0] > 0.05,
            "recovered mix stayed quiet at {}",
            mixed[0]
        );
    }

    #[test]
    fn recovers_sources_whose_headers_a_kill_left_at_zero() {
        let dir = tempfile::tempdir().unwrap();
        wav::write_mono(dir.path().join("mic.wav"), TARGET_RATE, &[0.01, 0.01]).unwrap();
        wav::write_mono(dir.path().join("system.wav"), TARGET_RATE, &[0.01, 0.01]).unwrap();

        // Simulate the kill: hound wrote zeros into both size fields.
        for name in ["mic.wav", "system.wav"] {
            let path = dir.path().join(name);
            let mut file = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&path)
                .unwrap();
            use std::io::{Seek, SeekFrom, Write};
            file.seek(SeekFrom::Start(4)).unwrap();
            file.write_all(&0u32.to_le_bytes()).unwrap();
            file.seek(SeekFrom::Start(40)).unwrap();
            file.write_all(&0u32.to_le_bytes()).unwrap();
        }

        let samples = recover(dir.path()).unwrap();
        assert_eq!(samples, 2);
        let (_, mixed) = wav::read_mono(dir.path().join("mixed.wav")).unwrap();
        assert!(
            mixed[0] > 0.05,
            "recovered mix stayed quiet at {}",
            mixed[0]
        );
    }

    #[test]
    fn repairs_a_final_mix_left_by_a_crash() {
        let dir = tempfile::tempdir().unwrap();
        let mixed = dir.path().join("mixed.wav");
        wav::write_mono(&mixed, TARGET_RATE, &[0.2, 0.2]).unwrap();

        use std::io::{Seek, SeekFrom, Write};
        let mut file = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&mixed)
            .unwrap();
        file.seek(SeekFrom::Start(4)).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.seek(SeekFrom::Start(40)).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();

        assert_eq!(recover(dir.path()).unwrap(), 2);
        let (_, samples) = wav::read_mono(&mixed).unwrap();
        assert_eq!(samples.len(), 2);
    }

    #[test]
    fn recovery_needs_source_audio() {
        let dir = tempfile::tempdir().unwrap();
        let error = recover(dir.path()).unwrap_err();
        assert!(error.to_string().contains("No source audio"));
    }

    #[test]
    fn recording_without_sources_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let error = Recorder::start(RecordingOptions {
            dir: dir.path().to_path_buf(),
            mic: false,
            system: false,
            mic_device: None,
            live: None,
            on_live: None,
        })
        .err()
        .expect("recording without sources must fail");
        assert!(error.to_string().contains("Enable"));
    }
}
