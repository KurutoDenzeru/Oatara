//! Local speaker diarization for the two audio sources.
//!
//! The microphone and the system audio are diarized separately, so a cluster
//! never mixes a voice from the room with a voice from the call. Label order
//! follows the first appearance in the transcript.

use std::fs;
use std::path::{Path, PathBuf};

use sherpa_onnx::{
    FastClusteringConfig, OfflineSpeakerDiarization, OfflineSpeakerDiarizationConfig,
    OfflineSpeakerSegmentationModelConfig, OfflineSpeakerSegmentationPyannoteModelConfig,
    SpeakerEmbeddingExtractorConfig,
};

use crate::audio::TARGET_RATE;
use crate::error::{Error, Result};
use crate::store::TranscriptSegment;

const SEGMENTATION_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2";
const EMBEDDING_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/nemo_en_titanet_small.onnx";
const SEGMENTATION_DIR: &str = "sherpa-onnx-pyannote-segmentation-3-0";

#[derive(Debug, Clone)]
pub struct Models {
    pub segmentation: PathBuf,
    pub embedding: PathBuf,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub start_ms: i64,
    pub end_ms: i64,
    pub speaker: i32,
}

/// Download the two models once. Segmentation is MIT; the NeMo embedding model
/// keeps its own license.
pub async fn ensure_models(models_root: &Path) -> Result<Models> {
    let dir = models_root.join("diarization");
    fs::create_dir_all(&dir)?;
    let segmentation = dir.join("segmentation.onnx");
    let embedding = dir.join("embedding.onnx");
    if segmentation.is_file() && embedding.is_file() {
        return Ok(Models {
            segmentation,
            embedding,
        });
    }

    let client = reqwest::Client::builder()
        .user_agent("muesli/0.1")
        .build()?;

    if !segmentation.is_file() {
        let archive = dir.join("segmentation.tar.bz2");
        let bytes = client
            .get(SEGMENTATION_URL)
            .send()
            .await?
            .error_for_status()?
            .bytes()
            .await?;
        fs::write(&archive, &bytes)?;
        // shortcut: uses the system tar, which exists on macOS. Swap for a
        // native decompressor when Windows support lands.
        let status = std::process::Command::new("tar")
            .arg("-xjf")
            .arg(&archive)
            .arg("-C")
            .arg(&dir)
            .status()
            .map_err(|error| Error::Model(format!("Cannot run tar: {error}")))?;
        let extracted = dir.join(SEGMENTATION_DIR).join("model.onnx");
        if !status.success() || !extracted.is_file() {
            return Err(Error::Model("Cannot extract the diarization model".into()));
        }
        fs::rename(&extracted, &segmentation)?;
        let _ = fs::remove_dir_all(dir.join(SEGMENTATION_DIR));
        let _ = fs::remove_file(&archive);
    }

    if !embedding.is_file() {
        let bytes = client
            .get(EMBEDDING_URL)
            .send()
            .await?
            .error_for_status()?
            .bytes()
            .await?;
        fs::write(&embedding, &bytes)?;
    }

    Ok(Models {
        segmentation,
        embedding,
    })
}

/// Diarize one mono WAV. Returns turns sorted by start time.
pub fn run(wav: &Path, models: &Models) -> Result<Vec<Turn>> {
    let (rate, mut samples) = crate::audio::wav::read_mono(wav)?;
    if samples.is_empty() {
        return Ok(Vec::new());
    }
    if rate != TARGET_RATE {
        samples = crate::audio::resample::resample(&samples, rate, TARGET_RATE);
    }

    let config = OfflineSpeakerDiarizationConfig {
        segmentation: OfflineSpeakerSegmentationModelConfig {
            pyannote: OfflineSpeakerSegmentationPyannoteModelConfig {
                model: Some(models.segmentation.to_string_lossy().into_owned()),
                window_shift_ratio: 0.1,
            },
            num_threads: 2,
            debug: false,
            provider: Some("cpu".into()),
        },
        embedding: SpeakerEmbeddingExtractorConfig {
            model: Some(models.embedding.to_string_lossy().into_owned()),
            num_threads: 2,
            debug: false,
            provider: Some("cpu".into()),
        },
        clustering: FastClusteringConfig {
            num_clusters: -1,
            threshold: 0.5,
            compute_confidence: false,
        },
        min_duration_on: 0.3,
        min_duration_off: 0.5,
    };

    let diarizer = OfflineSpeakerDiarization::create(&config)
        .ok_or_else(|| Error::Model("Cannot load the diarization models".into()))?;
    let result = diarizer
        .process(&samples)
        .ok_or_else(|| Error::Model("Diarization failed".into()))?;
    Ok(result
        .sort_by_start_time()
        .into_iter()
        .map(|segment| Turn {
            start_ms: (segment.start * 1000.0) as i64,
            end_ms: (segment.end * 1000.0) as i64,
            speaker: segment.speaker,
        })
        .collect())
}

/// The turn that covers the most of `[start, end]`. A midpoint test labels a
/// turn change inside one sentence with the wrong voice, and it cannot see two
/// people who talk at once; overlap can.
fn dominant_turn(turns: &[Turn], start: i64, end: i64) -> Option<&Turn> {
    let mut best: Option<(&Turn, i64)> = None;
    for turn in turns {
        let overlap = end.min(turn.end_ms) - start.max(turn.start_ms);
        if overlap <= 0 {
            continue;
        }
        if best.is_none_or(|(_, score)| overlap > score) {
            best = Some((turn, overlap));
        }
    }
    best.map(|(turn, _)| turn).or_else(|| {
        turns
            .iter()
            .min_by_key(|turn| (turn.start_ms - start).abs())
    })
}

/// Replace the source labels with diarized speaker names. A segment takes the
/// voice that covers most of it, not the voice at its midpoint, so a turn change
/// inside a line does not relabel it. Text is never split: one segment holds one
/// model answer, and word counts must stay exact. A source that fails to
/// diarize keeps its source label.
pub fn assign(
    mut segments: Vec<TranscriptSegment>,
    mic: &[Turn],
    system: &[Turn],
) -> Vec<TranscriptSegment> {
    use std::collections::HashMap;

    let mut names: HashMap<(bool, i32), String> = HashMap::new();
    let mut next = 1;

    for segment in &mut segments {
        let from_mic = segment.speaker != crate::analytics::SPEAKER_SYSTEM;
        let turns = if from_mic { mic } else { system };
        if turns.is_empty() {
            continue;
        }
        let Some(turn) = dominant_turn(turns, segment.start_ms, segment.end_ms) else {
            continue;
        };
        let label = names
            .entry((from_mic, turn.speaker))
            .or_insert_with(|| {
                let name = format!("Speaker {next}");
                next += 1;
                name
            })
            .clone();
        segment.speaker = label;
    }

    segments
}

#[cfg(test)]
mod tests {
    use super::*;

    fn segment(index: i64, start_ms: i64, speaker: &str) -> TranscriptSegment {
        TranscriptSegment {
            index,
            start_ms,
            end_ms: start_ms + 8_000,
            speaker: speaker.into(),
            text: format!("line {index}"),
        }
    }

    fn turn(start_ms: i64, end_ms: i64, speaker: i32) -> Turn {
        Turn {
            start_ms,
            end_ms,
            speaker,
        }
    }

    #[test]
    fn labels_follow_the_first_appearance() {
        let segments = vec![
            segment(0, 0, crate::analytics::SPEAKER_MIC),
            segment(1, 10_000, crate::analytics::SPEAKER_SYSTEM),
            segment(2, 20_000, crate::analytics::SPEAKER_MIC),
            segment(3, 30_000, crate::analytics::SPEAKER_SYSTEM),
        ];
        let mic = vec![turn(0, 9_000, 7), turn(20_000, 29_000, 7)];
        let system = vec![turn(10_000, 19_000, 3), turn(30_000, 39_000, 4)];
        let assigned = assign(segments, &mic, &system);
        assert_eq!(assigned[0].speaker, "Speaker 1");
        assert_eq!(assigned[1].speaker, "Speaker 2");
        assert_eq!(assigned[2].speaker, "Speaker 1");
        assert_eq!(assigned[3].speaker, "Speaker 3");
    }

    #[test]
    fn the_longer_turn_labels_a_segment_across_two_voices() {
        let mut mixed = segment(0, 0, crate::analytics::SPEAKER_MIC);
        mixed.end_ms = 12_000;
        // Voice 2 holds eight of the twelve seconds, so the mixed line is theirs.
        // Two clean lines show which label belongs to which voice.
        let mut early = segment(1, 14_000, crate::analytics::SPEAKER_MIC);
        early.end_ms = 16_000;
        let mut late = segment(2, 20_000, crate::analytics::SPEAKER_MIC);
        late.end_ms = 24_000;
        let mic = vec![
            turn(0, 4_000, 1),
            turn(4_000, 18_000, 2),
            turn(20_000, 24_000, 1),
        ];
        let assigned = assign(vec![mixed.clone(), early, late], &mic, &[]);
        assert_eq!(assigned.len(), 3, "text must not be duplicated");
        assert_eq!(assigned[0].text, mixed.text);
        assert_eq!(assigned[0].start_ms, 0);
        assert_eq!(assigned[0].end_ms, 12_000);
        // Midpoint labeling would pick voice 1 at 6 s; overlap picks voice 2.
        assert_eq!(assigned[0].speaker, assigned[1].speaker);
        assert_ne!(assigned[0].speaker, assigned[2].speaker);
    }

    #[test]
    fn a_missing_turn_keeps_the_source_label() {
        let segments = vec![segment(0, 50_000, crate::analytics::SPEAKER_MIC)];
        let mic = vec![turn(0, 9_000, 1)];
        let assigned = assign(segments, &mic, &[]);
        // The nearest turn still wins; only a completely empty source falls back.
        assert_eq!(assigned[0].speaker, "Speaker 1");

        let assigned = assign(
            vec![segment(0, 50_000, crate::analytics::SPEAKER_SYSTEM)],
            &mic,
            &[],
        );
        assert_eq!(assigned[0].speaker, crate::analytics::SPEAKER_SYSTEM);
    }

    /// Manual check with the official two-speaker sample. Run with:
    /// MUESLI_DIARIZE_DIR=/tmp/diarize cargo test diarize -- --ignored
    #[test]
    #[ignore]
    fn clusters_the_reference_recording() {
        let dir = std::env::var("MUESLI_DIARIZE_DIR").expect("MUESLI_DIARIZE_DIR");
        let dir = PathBuf::from(dir);
        let models = Models {
            segmentation: dir.join(SEGMENTATION_DIR).join("model.onnx"),
            embedding: dir.join("nemo_en_titanet_small.onnx"),
        };
        let turns = run(&dir.join("test.wav"), &models).unwrap();
        let speakers: std::collections::HashSet<i32> =
            turns.iter().map(|turn| turn.speaker).collect();
        println!("{} turns, {} speakers", turns.len(), speakers.len());
        assert!(turns.len() > 1);
        assert!(speakers.len() >= 2);
    }
}
