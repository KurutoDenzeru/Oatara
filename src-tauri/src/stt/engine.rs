//! sherpa-onnx offline recognition.
//!
//! Meetings are transcribed after they end, in 30 second chunks. Each chunk is
//! decoded on its own so the UI can show progress and memory stays flat.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sherpa_onnx::{
    OfflineModelConfig, OfflineRecognizer, OfflineRecognizerConfig, OfflineSenseVoiceModelConfig,
    OfflineTransducerModelConfig, OfflineWhisperModelConfig,
};

use crate::audio::TARGET_RATE;
use crate::error::{Error, Result};

use super::registry::{self, Family};

const CHUNK_SECONDS: usize = 30;
/// A pause longer than this starts a new transcript segment.
const SEGMENT_GAP_MS: u64 = 700;
/// Hard cap so one speaker turn does not swallow the meeting.
const SEGMENT_MAX_MS: u64 = 15_000;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RawSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone)]
pub struct Token {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

/// Files that make up one installed model.
#[derive(Debug, Clone)]
pub struct ModelFiles {
    pub tokens: PathBuf,
    pub encoder: Option<PathBuf>,
    pub decoder: Option<PathBuf>,
    pub joiner: Option<PathBuf>,
    pub single: Option<PathBuf>,
}

/// Locate the ONNX files inside an extracted model directory.
///
/// Archive file names differ per model (`model.int8.onnx`,
/// `small-encoder.int8.onnx`, …), so the resolver matches on role words instead
/// of exact names.
pub fn resolve(dir: &Path, family: Family) -> Result<ModelFiles> {
    if !dir.is_dir() {
        return Err(Error::Model(format!(
            "Model not installed: {}",
            dir.display()
        )));
    }

    let mut onnx: Vec<PathBuf> = Vec::new();
    let mut texts: Vec<PathBuf> = Vec::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if !path.is_file() {
            continue;
        }
        match path.extension().and_then(|e| e.to_str()) {
            Some("onnx") => onnx.push(path),
            Some("txt") => texts.push(path),
            _ => {}
        }
    }
    onnx.sort();
    texts.sort();

    let tokens = texts
        .iter()
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.to_lowercase().contains("tokens"))
        })
        .or_else(|| texts.first())
        .cloned()
        .ok_or_else(|| {
            Error::Model(format!("Model folder {} has no tokens file", dir.display()))
        })?;

    let by_role = |role: &str| -> Option<PathBuf> {
        onnx.iter()
            .find(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.to_lowercase().contains(role))
            })
            .cloned()
    };

    let files = match family {
        Family::SenseVoice => ModelFiles {
            tokens,
            encoder: None,
            decoder: None,
            joiner: None,
            single: by_role("model").or_else(|| onnx.first().cloned()),
        },
        Family::Parakeet => ModelFiles {
            tokens,
            encoder: by_role("encoder"),
            decoder: by_role("decoder"),
            joiner: by_role("joiner"),
            single: None,
        },
        Family::Whisper | Family::WhisperMedium => ModelFiles {
            tokens,
            encoder: by_role("encoder"),
            decoder: by_role("decoder"),
            joiner: None,
            single: None,
        },
    };

    match family {
        Family::SenseVoice => {
            if files.single.is_none() {
                return Err(Error::Model(format!(
                    "No ONNX model found in {}",
                    dir.display()
                )));
            }
        }
        Family::Parakeet | Family::Whisper | Family::WhisperMedium => {
            if files.encoder.is_none() || files.decoder.is_none() {
                return Err(Error::Model(format!(
                    "Model folder {} lacks encoder/decoder ONNX files",
                    dir.display()
                )));
            }
        }
    }

    Ok(files)
}

pub fn is_installed(dir: &Path, family: Family) -> bool {
    resolve(dir, family).is_ok()
}

fn build_config(files: &ModelFiles, family: Family, language: &str) -> OfflineRecognizerConfig {
    let mut model_config = OfflineModelConfig {
        tokens: Some(path_string(&files.tokens)),
        num_threads: 2,
        ..Default::default()
    };

    match family {
        Family::SenseVoice => {
            model_config.sense_voice = OfflineSenseVoiceModelConfig {
                model: files.single.as_ref().map(|p| path_string(p)),
                language: Some(registry::sense_voice_language(language)),
                use_itn: true,
            };
        }
        Family::Parakeet => {
            model_config.transducer = OfflineTransducerModelConfig {
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                decoder: files.decoder.as_ref().map(|p| path_string(p)),
                joiner: files.joiner.as_ref().map(|p| path_string(p)),
            };
            model_config.model_type = Some("nemo_transducer".to_string());
        }
        Family::Whisper | Family::WhisperMedium => {
            model_config.whisper = OfflineWhisperModelConfig {
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                decoder: files.decoder.as_ref().map(|p| path_string(p)),
                language: registry::whisper_language(language),
                task: Some("transcribe".to_string()),
                enable_token_timestamps: true,
                ..Default::default()
            };
        }
    }

    OfflineRecognizerConfig {
        model_config,
        ..Default::default()
    }
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Transcribe a mono 16 kHz WAV. `progress` receives `(done, total)` chunks.
pub fn transcribe(
    wav: &Path,
    files: &ModelFiles,
    family: Family,
    language: &str,
    progress: &dyn Fn(u32, u32),
) -> Result<Vec<RawSegment>> {
    let (sample_rate, samples) = crate::audio::wav::read_mono(wav)?;
    if samples.is_empty() {
        return Err(Error::Audio("Recording is empty".into()));
    }
    let samples = if sample_rate == TARGET_RATE {
        samples
    } else {
        crate::audio::resample::resample(&samples, sample_rate, TARGET_RATE)
    };

    let config = build_config(files, family, language);
    let recognizer = OfflineRecognizer::create(&config).ok_or_else(|| {
        Error::Model(format!(
            "sherpa-onnx could not load the {} model",
            family.label()
        ))
    })?;

    let chunk_len = TARGET_RATE as usize * CHUNK_SECONDS;
    let total = samples.len().div_ceil(chunk_len).max(1) as u32;
    let mut segments = Vec::new();

    for (index, chunk) in samples.chunks(chunk_len).enumerate() {
        let stream = recognizer.create_stream();
        stream.accept_waveform(TARGET_RATE as i32, chunk);
        recognizer.decode(&stream);
        let offset_ms = (index * chunk_len * 1000 / TARGET_RATE as usize) as u64;
        let chunk_ms = (chunk.len() * 1000 / TARGET_RATE as usize) as u64;

        if let Some(result) = stream.get_result() {
            let tokens = tokens_from_result(&result, offset_ms, chunk_ms);
            segments.extend(group_tokens(&tokens, offset_ms + chunk_ms));
        }
        progress(index as u32 + 1, total);
    }

    Ok(segments)
}

/// One long-lived recognizer for the live panel. Building it takes seconds, so
/// the recording thread creates it once and reuses it for every window.
pub struct LiveSession {
    recognizer: sherpa_onnx::OfflineRecognizer,
}

impl LiveSession {
    pub fn open(files: &ModelFiles, family: Family, language: &str) -> Result<Self> {
        let config = build_config(files, family, language);
        let recognizer = sherpa_onnx::OfflineRecognizer::create(&config).ok_or_else(|| {
            Error::Model(format!(
                "sherpa-onnx could not load the {} model",
                family.label()
            ))
        })?;
        Ok(Self { recognizer })
    }

    /// Decode one window of mono 16 kHz audio. Returns the text when the model
    /// heard something.
    pub fn decode(&mut self, samples: &[f32]) -> Option<String> {
        if samples.is_empty() {
            return None;
        }
        let stream = self.recognizer.create_stream();
        stream.accept_waveform(TARGET_RATE as i32, samples);
        self.recognizer.decode(&stream);
        let result = stream.get_result()?;
        let text = result.text.trim();
        if text.is_empty() {
            None
        } else {
            Some(text.to_string())
        }
    }
}

fn tokens_from_result(
    result: &sherpa_onnx::OfflineRecognizerResult,
    offset_ms: u64,
    chunk_ms: u64,
) -> Vec<Token> {
    match &result.timestamps {
        Some(times) if times.len() == result.tokens.len() => result
            .tokens
            .iter()
            .zip(times.iter())
            .map(|(text, start)| {
                let start_ms = offset_ms + (start.max(0.0) * 1000.0) as u64;
                Token {
                    start_ms,
                    end_ms: start_ms + 40,
                    text: text.clone(),
                }
            })
            .collect(),
        _ => {
            // Models without timestamps still produce usable text; spread it
            // across the chunk instead of dropping the segment.
            let text = result.text.trim();
            if text.is_empty() {
                Vec::new()
            } else {
                vec![Token {
                    start_ms: offset_ms,
                    end_ms: offset_ms + chunk_ms,
                    text: text.to_string(),
                }]
            }
        }
    }
}

/// Turn model tokens into readable transcript segments.
pub fn group_tokens(tokens: &[Token], total_ms: u64) -> Vec<RawSegment> {
    let mut segments: Vec<RawSegment> = Vec::new();
    let mut current = String::new();
    let mut start_ms = 0u64;
    let mut last_ms = 0u64;

    let flush = |segments: &mut Vec<RawSegment>, text: &mut String, start: u64, end: u64| {
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            segments.push(RawSegment {
                start_ms: start,
                end_ms: end.max(start),
                text: trimmed.to_string(),
            });
        }
        text.clear();
    };

    for token in tokens {
        if current.trim().is_empty() {
            start_ms = token.start_ms;
        } else if token.start_ms.saturating_sub(last_ms) > SEGMENT_GAP_MS {
            flush(&mut segments, &mut current, start_ms, last_ms);
            start_ms = token.start_ms;
        }

        current.push_str(&token.text);
        last_ms = token.end_ms.max(token.start_ms);

        let ends_sentence =
            token.text.trim_end().chars().last().is_some_and(|c| {
                matches!(c, '.' | '!' | '?' | ';' | ':' | '。' | '！' | '？' | '；')
            });
        let too_long = last_ms.saturating_sub(start_ms) >= SEGMENT_MAX_MS;

        if ends_sentence || too_long {
            flush(&mut segments, &mut current, start_ms, last_ms);
        }
    }
    flush(&mut segments, &mut current, start_ms, last_ms.max(total_ms));

    segments
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(start_ms: u64, text: &str) -> Token {
        Token {
            start_ms,
            end_ms: start_ms + 80,
            text: text.to_string(),
        }
    }

    #[test]
    fn resolve_finds_sense_voice_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("model.int8.onnx"), b"").unwrap();
        fs::write(dir.path().join("tokens.txt"), b"").unwrap();

        let files = resolve(dir.path(), Family::SenseVoice).unwrap();
        assert!(files.single.unwrap().ends_with("model.int8.onnx"));
        assert!(files.tokens.ends_with("tokens.txt"));
    }

    #[test]
    fn resolve_finds_whisper_files_by_role() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("small-encoder.int8.onnx"), b"").unwrap();
        fs::write(dir.path().join("small-decoder.int8.onnx"), b"").unwrap();
        fs::write(dir.path().join("small-tokens.txt"), b"").unwrap();

        let files = resolve(dir.path(), Family::Whisper).unwrap();
        assert!(files.encoder.unwrap().ends_with("small-encoder.int8.onnx"));
        assert!(files.decoder.unwrap().ends_with("small-decoder.int8.onnx"));
    }

    #[test]
    fn resolve_finds_three_parakeet_files() {
        let dir = tempfile::tempdir().unwrap();
        for name in [
            "encoder.int8.onnx",
            "decoder.int8.onnx",
            "joiner.int8.onnx",
            "tokens.txt",
        ] {
            fs::write(dir.path().join(name), b"").unwrap();
        }
        let files = resolve(dir.path(), Family::Parakeet).unwrap();
        assert!(files.joiner.is_some());
        assert!(files.encoder.is_some());
    }

    #[test]
    fn resolve_reports_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("tokens.txt"), b"").unwrap();
        let error = resolve(dir.path(), Family::Whisper).unwrap_err();
        assert!(error.to_string().contains("encoder"));
        assert!(!is_installed(dir.path(), Family::Whisper));
    }

    #[test]
    fn resolve_reports_missing_directory() {
        let error = resolve(Path::new("/nonexistent/model"), Family::Parakeet).unwrap_err();
        assert!(error.to_string().contains("not installed"));
    }

    #[test]
    fn groups_on_sentence_end() {
        let tokens = vec![
            token(0, " Hello"),
            token(100, " there."),
            token(900, " Second"),
            token(1200, " point"),
        ];
        let segments = group_tokens(&tokens, 2000);
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[0].text, "Hello there.");
        assert_eq!(segments[1].text, "Second point");
    }

    #[test]
    fn groups_on_long_pauses() {
        let tokens = vec![token(0, " First"), token(2000, " Second")];
        let segments = group_tokens(&tokens, 3000);
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[1].start_ms, 2000);
    }

    #[test]
    fn respects_max_segment_length() {
        let tokens: Vec<Token> = (0..40).map(|i| token(i * 1_000, " word")).collect();
        let segments = group_tokens(&tokens, 40_000);
        assert!(segments.len() > 1);
        assert!(segments.iter().all(|s| s.end_ms - s.start_ms <= 16_000));
    }

    #[test]
    fn drops_empty_tokens() {
        let segments = group_tokens(&[token(0, "   ")], 1000);
        assert!(segments.is_empty());
    }

    #[test]
    fn cjk_punctuation_ends_a_segment() {
        let tokens = vec![token(0, "你好。"), token(500, "再见。")];
        let segments = group_tokens(&tokens, 1000);
        assert_eq!(segments.len(), 2);
    }
}
