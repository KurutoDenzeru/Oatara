//! Meeting analytics that the charts read: who spoke when, and how much.
//!
//! Version 1 has no speaker names, so the microphone stream is "Speaker 1" and
//! the system stream is "Speaker 2". Energy per 50 ms frame decides which stream
//! carried speech, and the louder stream wins whenever both are active.

use serde::{Deserialize, Serialize};

pub const FRAME_MS: u32 = 50;
pub const SPEAKER_MIC: &str = "Speaker 1";
pub const SPEAKER_SYSTEM: &str = "Speaker 2";

/// One stretch of speech by one speaker.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SpeakerSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub speaker: String,
}

/// Root-mean-square energy of each frame.
pub fn rms_frames(samples: &[f32], sample_rate: u32, frame_ms: u32) -> Vec<f32> {
    let frame_len = (sample_rate as u64 * frame_ms as u64 / 1000) as usize;
    if frame_len == 0 {
        return Vec::new();
    }
    samples
        .chunks(frame_len)
        .map(|frame| {
            let sum: f32 = frame.iter().map(|s| s * s).sum();
            (sum / frame.len() as f32).sqrt()
        })
        .collect()
}

/// Energy below which a frame is treated as silence.
///
/// The floor adapts to the recording: a quiet room and a noisy one both get a
/// usable threshold because the 20th percentile tracks the background.
pub fn silence_threshold(frames: &[f32]) -> f32 {
    if frames.is_empty() {
        return f32::INFINITY;
    }
    let mut sorted: Vec<f32> = frames.iter().copied().filter(|v| v.is_finite()).collect();
    if sorted.is_empty() {
        return f32::INFINITY;
    }
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let index = (sorted.len() as f64 * 0.2) as usize;
    let floor = sorted[index.min(sorted.len() - 1)];
    (floor * 3.0).max(0.0025)
}

pub fn frame_flags(frames: &[f32], threshold: f32) -> Vec<bool> {
    frames
        .iter()
        .map(|v| v.is_finite() && *v > threshold)
        .collect()
}

/// Convert per-frame flags to millisecond ranges.
///
/// `gap_frames` bridges short pauses inside one utterance, and `min_frames`
/// drops blips such as a door closing.
pub fn ranges_from_flags(
    flags: &[bool],
    frame_ms: u32,
    gap_frames: usize,
    min_frames: usize,
) -> Vec<(u64, u64)> {
    let mut ranges: Vec<(u64, u64)> = Vec::new();
    let mut start: Option<usize> = None;
    let mut silent_run = 0usize;

    for (i, active) in flags.iter().copied().enumerate() {
        match (active, start) {
            (true, None) => {
                start = Some(i);
                silent_run = 0;
            }
            (true, Some(_)) => silent_run = 0,
            (false, Some(s)) => {
                silent_run += 1;
                if silent_run > gap_frames {
                    ranges.push((
                        s as u64 * frame_ms as u64,
                        (i + 1 - silent_run) as u64 * frame_ms as u64,
                    ));
                    start = None;
                    silent_run = 0;
                }
            }
            (false, None) => {}
        }
    }
    if let Some(s) = start {
        ranges.push((
            s as u64 * frame_ms as u64,
            flags.len() as u64 * frame_ms as u64,
        ));
    }

    ranges
        .into_iter()
        .filter(|(start, end)| (end - start) / frame_ms as u64 >= min_frames as u64)
        .collect()
}

/// Merge two speaker streams into one non-overlapping timeline.
pub fn speaker_timeline(mic: &[f32], system: &[f32], sample_rate: u32) -> Vec<SpeakerSegment> {
    let mic_ranges = speech_ranges(mic, sample_rate);
    let system_ranges = speech_ranges(system, sample_rate);
    merge_ranges(&mic_ranges, &system_ranges)
}

fn speech_ranges(samples: &[f32], sample_rate: u32) -> Vec<(u64, u64)> {
    let frames = rms_frames(samples, sample_rate, FRAME_MS);
    let threshold = silence_threshold(&frames);
    let flags = frame_flags(&frames, threshold);
    ranges_from_flags(&flags, FRAME_MS, 6, 4)
}

fn merge_ranges(mic: &[(u64, u64)], system: &[(u64, u64)]) -> Vec<SpeakerSegment> {
    let mut bounds: Vec<u64> = Vec::with_capacity(mic.len() * 2 + system.len() * 2);
    mic.iter().chain(system.iter()).for_each(|(a, b)| {
        bounds.push(*a);
        bounds.push(*b);
    });
    bounds.sort_unstable();
    bounds.dedup();

    let mut out: Vec<SpeakerSegment> = Vec::new();
    for pair in bounds.windows(2) {
        let (start, end) = (pair[0], pair[1]);
        if end <= start {
            continue;
        }
        let mic_overlap = overlap_ms(mic, start, end);
        let system_overlap = overlap_ms(system, start, end);
        let speaker = match (mic_overlap, system_overlap) {
            (0, 0) => continue,
            (a, b) if a >= b => SPEAKER_MIC,
            _ => SPEAKER_SYSTEM,
        };
        match out.last_mut() {
            Some(last) if last.speaker == speaker && last.end_ms == start => last.end_ms = end,
            _ => out.push(SpeakerSegment {
                start_ms: start,
                end_ms: end,
                speaker: speaker.to_string(),
            }),
        }
    }
    out
}

fn overlap_ms(ranges: &[(u64, u64)], start: u64, end: u64) -> u64 {
    ranges
        .iter()
        .map(|(a, b)| {
            let lo = (*a).max(start);
            let hi = (*b).min(end);
            hi.saturating_sub(lo)
        })
        .sum()
}

/// Speaker who was talking during `[start_ms, end_ms)`, used to label transcript
/// segments. Returns `None` when no speech lands in the window.
pub fn speaker_in_window(
    segments: &[SpeakerSegment],
    start_ms: u64,
    end_ms: u64,
) -> Option<String> {
    let mut best: Option<(&str, u64)> = None;
    for segment in segments {
        let lo = segment.start_ms.max(start_ms);
        let hi = segment.end_ms.min(end_ms);
        if hi <= lo {
            continue;
        }
        let winner = best.get_or_insert((segment.speaker.as_str(), 0));
        if segment.speaker != winner.0 {
            let other = hi - lo;
            if other > winner.1 {
                best = Some((segment.speaker.as_str(), other));
            }
        } else {
            winner.1 += hi - lo;
        }
    }
    best.map(|(name, _)| name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(freq: f64, rate: u32, ms: u32) -> Vec<f32> {
        let n = (rate as f64 * ms as f64 / 1000.0) as usize;
        (0..n)
            .map(|i| (0.6 * (std::f64::consts::TAU * freq * i as f64 / rate as f64).sin()) as f32)
            .collect()
    }

    fn silence(rate: u32, ms: u32) -> Vec<f32> {
        vec![0.0; (rate as f64 * ms as f64 / 1000.0) as usize]
    }

    fn join(parts: &[Vec<f32>]) -> Vec<f32> {
        parts.iter().flatten().copied().collect()
    }

    #[test]
    fn rms_frames_measure_energy() {
        let frames = rms_frames(&tone(440.0, 16_000, 100), 16_000, 50);
        assert_eq!(frames.len(), 2);
        // A 0.6 amplitude sine has an rms of about 0.42.
        assert!((frames[0] - 0.42).abs() < 0.02, "{}", frames[0]);
    }

    #[test]
    fn silence_threshold_tracks_room_noise() {
        let quiet = vec![0.0001f32; 100];
        let noisy = vec![0.02f32; 100];
        assert!(silence_threshold(&quiet) < silence_threshold(&noisy));
        assert!(silence_threshold(&quiet) >= 0.0025);
    }

    #[test]
    fn ranges_bridge_short_pauses_and_drop_blips() {
        // 300 ms of speech, a 350 ms pause, 150 ms of speech, then a blip.
        let mut flags = vec![true; 6];
        flags.extend(vec![false; 7]);
        flags.extend(vec![true; 3]);
        flags.extend(vec![false; 7]);
        flags.push(true);
        assert_eq!(
            ranges_from_flags(&flags, 50, 6, 3),
            vec![(0, 300), (650, 800)]
        );

        // A 100 ms pause stays inside one utterance.
        let bridged = [true, true, true, false, false, true, true];
        assert_eq!(ranges_from_flags(&bridged, 50, 6, 2), vec![(0, 350)]);

        let long_gap = [
            true, true, true, true, false, false, false, true, true, true, true,
        ];
        assert_eq!(
            ranges_from_flags(&long_gap, 50, 2, 2),
            vec![(0, 200), (350, 550)]
        );
    }

    #[test]
    fn splits_speakers_by_source() {
        let mic = join(&[tone(300.0, 16_000, 1000), silence(16_000, 2000)]);
        let system = join(&[silence(16_000, 3000), tone(300.0, 16_000, 1000)]);
        let timeline = speaker_timeline(&mic, &system, 16_000);

        assert_eq!(timeline.len(), 2, "{timeline:?}");
        assert_eq!(timeline[0].speaker, SPEAKER_MIC);
        assert!(timeline[0].start_ms < 100);
        assert!(timeline[0].end_ms > 900);
        assert_eq!(timeline[1].speaker, SPEAKER_SYSTEM);
        assert!((timeline[1].start_ms as i64 - 3000).abs() < 200);
    }

    #[test]
    fn window_lookup_returns_dominant_speaker() {
        let segments = vec![
            SpeakerSegment {
                start_ms: 0,
                end_ms: 1000,
                speaker: SPEAKER_MIC.into(),
            },
            SpeakerSegment {
                start_ms: 1000,
                end_ms: 5000,
                speaker: SPEAKER_SYSTEM.into(),
            },
        ];
        assert_eq!(
            speaker_in_window(&segments, 900, 2000).as_deref(),
            Some(SPEAKER_SYSTEM)
        );
        assert_eq!(speaker_in_window(&segments, 6000, 7000), None);
    }

    #[test]
    fn empty_recording_has_no_segments() {
        assert!(speaker_timeline(&[], &[], 16_000).is_empty());
        assert!(speaker_timeline(&[], &[], 16_000).is_empty());
    }
}
