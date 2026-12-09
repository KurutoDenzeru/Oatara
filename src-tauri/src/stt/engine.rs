//! sherpa-onnx offline recognition.
//!
//! Meetings are transcribed after they end, in 30 second chunks. Each chunk is
//! decoded on its own so the UI can show progress and memory stays flat.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use sherpa_onnx::{
    OfflineCanaryModelConfig, OfflineCohereTranscribeModelConfig, OfflineModelConfig,
    OfflineMoonshineModelConfig, OfflineQwen3ASRModelConfig, OfflineRecognizer,
    OfflineRecognizerConfig, OfflineSenseVoiceModelConfig, OfflineTransducerModelConfig,
    OfflineWhisperModelConfig,
};

use crate::audio::TARGET_RATE;
use crate::error::{Error, Result};

use super::registry::{self, Family};

const CHUNK_SECONDS: usize = 30;
/// Chunks overlap so a word split at a seam is heard twice instead of lost.
/// The duplicate text is removed after decoding.
const OVERLAP_SECONDS: usize = 2;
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
    pub preprocessor: Option<PathBuf>,
    pub cached_decoder: Option<PathBuf>,
    pub conv_frontend: Option<PathBuf>,
    pub tokenizer: Option<PathBuf>,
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
        .or_else(|| (family == Family::Qwen3Asr).then(|| dir.join("tokenizer")))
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
    let by_starts_with = |prefix: &str| -> Option<PathBuf> {
        onnx.iter()
            .find(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.to_lowercase().starts_with(prefix))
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
            preprocessor: None,
            cached_decoder: None,
            conv_frontend: None,
            tokenizer: None,
        },
        Family::Parakeet | Family::ParakeetV2 => ModelFiles {
            tokens,
            encoder: by_role("encoder"),
            decoder: by_role("decoder"),
            joiner: by_role("joiner"),
            single: None,
            preprocessor: None,
            cached_decoder: None,
            conv_frontend: None,
            tokenizer: None,
        },
        Family::Whisper
        | Family::WhisperMedium
        | Family::WhisperTiny
        | Family::WhisperBase
        | Family::WhisperLarge
        | Family::WhisperTurbo
        | Family::DistilWhisper
        | Family::CohereTranscribe
        | Family::CanaryFlash => ModelFiles {
            tokens,
            encoder: by_role("encoder"),
            decoder: by_role("decoder"),
            joiner: None,
            single: None,
            preprocessor: None,
            cached_decoder: None,
            conv_frontend: None,
            tokenizer: None,
        },
        Family::MoonshineTiny => ModelFiles {
            tokens,
            encoder: by_starts_with("encode"),
            decoder: by_starts_with("uncached"),
            joiner: None,
            single: None,
            preprocessor: by_role("preprocess"),
            cached_decoder: by_starts_with("cached"),
            conv_frontend: None,
            tokenizer: None,
        },
        Family::Qwen3Asr => ModelFiles {
            tokens,
            encoder: by_role("encoder"),
            decoder: by_role("decoder"),
            joiner: None,
            single: None,
            preprocessor: None,
            cached_decoder: None,
            conv_frontend: by_role("conv_frontend"),
            tokenizer: dir
                .join("tokenizer")
                .is_dir()
                .then(|| dir.join("tokenizer")),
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
        Family::Parakeet
        | Family::ParakeetV2
        | Family::Whisper
        | Family::WhisperMedium
        | Family::WhisperTiny
        | Family::WhisperBase
        | Family::WhisperLarge
        | Family::WhisperTurbo
        | Family::DistilWhisper
        | Family::CohereTranscribe
        | Family::CanaryFlash => {
            if files.encoder.is_none() || files.decoder.is_none() {
                return Err(Error::Model(format!(
                    "Model folder {} lacks encoder/decoder ONNX files",
                    dir.display()
                )));
            }
        }
        Family::MoonshineTiny => {
            if files.preprocessor.is_none()
                || files.encoder.is_none()
                || files.decoder.is_none()
                || files.cached_decoder.is_none()
            {
                return Err(Error::Model(format!(
                    "Model folder {} lacks Moonshine ONNX files",
                    dir.display()
                )));
            }
        }
        Family::Qwen3Asr => {
            if files.conv_frontend.is_none()
                || files.encoder.is_none()
                || files.decoder.is_none()
                || files.tokenizer.is_none()
            {
                return Err(Error::Model(format!(
                    "Model folder {} lacks Qwen3-ASR ONNX files",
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
        Family::Parakeet | Family::ParakeetV2 => {
            model_config.transducer = OfflineTransducerModelConfig {
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                decoder: files.decoder.as_ref().map(|p| path_string(p)),
                joiner: files.joiner.as_ref().map(|p| path_string(p)),
            };
            model_config.model_type = Some("nemo_transducer".to_string());
        }
        Family::Whisper
        | Family::WhisperMedium
        | Family::WhisperTiny
        | Family::WhisperBase
        | Family::WhisperLarge
        | Family::WhisperTurbo
        | Family::DistilWhisper => {
            model_config.whisper = OfflineWhisperModelConfig {
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                decoder: files.decoder.as_ref().map(|p| path_string(p)),
                language: registry::whisper_language(language),
                task: Some("transcribe".to_string()),
                enable_token_timestamps: true,
                ..Default::default()
            };
        }
        Family::CohereTranscribe => {
            model_config.cohere_transcribe = OfflineCohereTranscribeModelConfig {
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                decoder: files.decoder.as_ref().map(|p| path_string(p)),
                language: Some(registry::cohere_language(language)),
                use_punct: true,
                use_itn: true,
            };
        }
        Family::CanaryFlash => {
            model_config.canary = OfflineCanaryModelConfig {
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                decoder: files.decoder.as_ref().map(|p| path_string(p)),
                src_lang: Some(registry::canary_language(language)),
                tgt_lang: Some("en".to_string()),
                use_pnc: true,
            };
        }
        Family::MoonshineTiny => {
            model_config.moonshine = OfflineMoonshineModelConfig {
                preprocessor: files.preprocessor.as_ref().map(|p| path_string(p)),
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                uncached_decoder: files.decoder.as_ref().map(|p| path_string(p)),
                cached_decoder: files.cached_decoder.as_ref().map(|p| path_string(p)),
                ..Default::default()
            };
        }
        Family::Qwen3Asr => {
            model_config.tokens = None;
            model_config.qwen3_asr = OfflineQwen3ASRModelConfig {
                conv_frontend: files.conv_frontend.as_ref().map(|p| path_string(p)),
                encoder: files.encoder.as_ref().map(|p| path_string(p)),
                decoder: files.decoder.as_ref().map(|p| path_string(p)),
                tokenizer: files.tokenizer.as_ref().map(|p| path_string(p)),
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
    let stride = chunk_len - TARGET_RATE as usize * OVERLAP_SECONDS;
    let mut starts: Vec<usize> = Vec::new();
    let mut start = 0usize;
    while start < samples.len() {
        starts.push(start);
        if start + chunk_len >= samples.len() {
            break;
        }
        start += stride;
    }
    let total = starts.len().max(1) as u32;
    let mut segments = Vec::new();

    for (index, start) in starts.iter().enumerate() {
        let end = (start + chunk_len).min(samples.len());
        let chunk = &samples[*start..end];
        let stream = recognizer.create_stream();
        stream.accept_waveform(TARGET_RATE as i32, chunk);
        recognizer.decode(&stream);
        let offset_ms = (*start * 1000 / TARGET_RATE as usize) as u64;
        let chunk_ms = (chunk.len() * 1000 / TARGET_RATE as usize) as u64;

        if let Some(result) = stream.get_result() {
            let tokens = tokens_from_result(&result, offset_ms, chunk_ms);
            segments.extend(group_tokens(&tokens, offset_ms + chunk_ms));
        }
        progress(index as u32 + 1, total);
    }

    Ok(dedupe_seams(segments))
}

#[derive(Debug)]
/// A resolved model: sherpa-onnx ONNX files, or one ggml Whisper file.
pub enum EngineFiles {
    Sherpa(ModelFiles),
    Ggml(PathBuf),
}

/// First root-level ggml Whisper model file in a folder, if any.
pub fn ggml_model(dir: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension().is_some_and(|ext| ext == "bin")
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.to_lowercase().starts_with("ggml"))
        })
        .collect();
    found.sort();
    found.into_iter().next()
}

/// Downloaded market repo holding a ggml Whisper model, if any.
pub fn ggml_in_market(root: &Path) -> Option<PathBuf> {
    let authors = std::fs::read_dir(root.join("market")).ok()?;
    let mut repos: Vec<PathBuf> = Vec::new();
    for author in authors.flatten() {
        let Ok(names) = std::fs::read_dir(author.path()) else {
            continue;
        };
        for name in names.flatten() {
            if name.path().is_dir()
                && name
                    .file_name()
                    .to_str()
                    .is_some_and(|value| value.to_lowercase().contains("whisper"))
            {
                repos.push(name.path());
            }
        }
    }
    repos.sort();
    repos.into_iter().find_map(|dir| ggml_model(&dir))
}

/// Transcribe a mono 16 kHz WAV with a ggml Whisper model.
pub fn transcribe_ggml(
    wav: &Path,
    model: &Path,
    language: &str,
    progress: &Arc<dyn Fn(u32, u32) + Send + Sync>,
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

    let load_error = |error: whisper_rs::WhisperError| {
        Error::Model(format!(
            "whisper.cpp could not load the ggml model: {error}"
        ))
    };
    let ctx = whisper_rs::WhisperContext::new_with_params(
        model,
        whisper_rs::WhisperContextParameters::default(),
    )
    .map_err(load_error)?;
    let mut state = ctx.create_state().map_err(load_error)?;

    let mut params = whisper_rs::FullParams::new(whisper_rs::SamplingStrategy::BeamSearch {
        beam_size: 5,
        patience: -1.0,
    });
    let whisper_language = registry::whisper_language(language);
    params.set_language(whisper_language.as_deref());
    params.set_n_threads(4);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    let progress_cb = progress.clone();
    params.set_progress_callback_safe(move |percent: i32| {
        progress_cb((percent.max(0) as u32).min(100), 100);
    });

    state
        .full(params, &samples)
        .map_err(|error| Error::Model(format!("whisper.cpp failed: {error}")))?;
    progress(100, 100);

    Ok(state
        .as_iter()
        .filter_map(|segment| {
            let text = segment
                .to_str_lossy()
                .map(|value| value.trim().to_string())
                .unwrap_or_default();
            if text.is_empty() {
                return None;
            }
            Some(RawSegment {
                start_ms: (segment.start_timestamp() * 10).max(0) as u64,
                end_ms: (segment.end_timestamp() * 10).max(0) as u64,
                text,
            })
        })
        .collect())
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

fn normalize_word(word: &str) -> String {
    word.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn words(text: &str) -> Vec<String> {
    text.split_whitespace()
        .map(normalize_word)
        .filter(|word| !word.is_empty())
        .collect()
}

/// Words at the start of `next` that repeat the end of `previous`.
fn leading_overlap(previous: &str, next: &str) -> usize {
    let prev = words(previous);
    let next = words(next);
    let limit = prev.len().min(next.len()).min(12);
    let mut overlap = 0;
    for count in 1..=limit {
        if prev[prev.len() - count..] == next[..count] {
            overlap = count;
        }
    }
    overlap
}

/// Drop the duplicated words and keep the punctuation of the original text.
pub(crate) fn trim_leading_overlap(previous: &str, next: &str) -> String {
    let overlap = leading_overlap(previous, next);
    if overlap == 0 {
        return next.trim().to_string();
    }
    let mut skipped = 0;
    let mut kept: Vec<&str> = Vec::new();
    for raw in next.split_whitespace() {
        if skipped < overlap && !normalize_word(raw).is_empty() {
            skipped += 1;
            continue;
        }
        kept.push(raw);
    }
    kept.join(" ")
}

/// Chunks overlap, so the model hears the seam twice. Remove the second copy.
fn dedupe_seams(segments: Vec<RawSegment>) -> Vec<RawSegment> {
    let mut out: Vec<RawSegment> = Vec::with_capacity(segments.len());
    for segment in segments {
        if segment.text.trim().is_empty() {
            continue;
        }
        let Some(last) = out.last() else {
            out.push(segment);
            continue;
        };
        if segment.start_ms >= last.end_ms {
            out.push(segment);
            continue;
        }
        let trimmed = trim_leading_overlap(&last.text, &segment.text);
        if trimmed.is_empty() {
            continue;
        }
        let start = last.end_ms;
        out.push(RawSegment {
            start_ms: start,
            end_ms: segment.end_ms.max(start),
            text: trimmed,
        });
    }
    out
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

    fn segment(start_ms: u64, end_ms: u64, text: &str) -> RawSegment {
        RawSegment {
            start_ms,
            end_ms,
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

    #[test]
    fn seam_dedupe_drops_repeated_words() {
        let segments = dedupe_seams(vec![
            segment(0, 5_000, "We ship on Friday and keep the notes"),
            segment(4_800, 7_000, "keep the notes documented for legal"),
        ]);
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[1].text, "documented for legal");
        assert_eq!(segments[1].start_ms, 5_000);
    }

    #[test]
    fn seam_dedupe_drops_a_repeated_segment() {
        let segments = dedupe_seams(vec![
            segment(0, 5_000, "Legal needs a review."),
            segment(4_900, 5_000, "Legal needs a review."),
        ]);
        assert_eq!(segments.len(), 1);
    }

    #[test]
    fn seam_dedupe_keeps_new_speech() {
        let segments = dedupe_seams(vec![
            segment(0, 5_000, "Scope is ready."),
            segment(4_900, 6_000, "Legal needs a review."),
        ]);
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[1].start_ms, 5_000);
        assert_eq!(segments[1].text, "Legal needs a review.");
    }
}
