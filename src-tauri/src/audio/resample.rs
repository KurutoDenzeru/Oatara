//! Streaming sample-rate conversion.
//!
//! The recording pipeline keeps two streams open for the whole meeting, so this
//! resampler works in blocks: feed it whatever the device callback produced and
//! it emits 16 kHz samples for the same input positions. Chunking never changes
//! the result, which the tests pin down.
//!
//! Design: one windowed-sinc low-pass at 45% of the lower rate, evaluated with
//! linear interpolation between input samples. 63 taps keeps the passband flat
//! enough for speech and costs about 1 M multiply-adds per second of audio.

const TAPS: usize = 63;

/// Streaming resampler for mono `f32` audio.
pub struct Resampler {
    taps: Vec<f32>,
    half: usize,
    buf: Vec<f32>,
    pos: f64,
    step: f64,
    ratio: f64,
    in_total: u64,
    out_count: u64,
}

impl Resampler {
    pub fn new(from: u32, to: u32) -> Self {
        let half = TAPS / 2;
        let cutoff = 0.45 * (from.min(to) as f64) / (from as f64);
        let taps = low_pass_taps(cutoff);
        Self {
            taps,
            half,
            buf: Vec::with_capacity(4096),
            // `pos` is relative to the buffer, which starts `half` samples
            // before the first input sample (treated as silence).
            pos: half as f64,
            step: from as f64 / to as f64,
            ratio: to as f64 / from as f64,
            in_total: 0,
            out_count: 0,
        }
    }

    /// Input samples consumed so far, used to keep two streams aligned.
    pub fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if input.is_empty() {
            return;
        }
        self.in_total += input.len() as u64;
        self.buf.extend_from_slice(input);
        self.drain(out);
    }

    /// Emit the samples still inside the filter window. Call once at the end.
    pub fn flush(&mut self, out: &mut Vec<f32>) {
        // The filter needs `half` samples on each side of the last output
        // position, which sits `half` samples into the padded tail.
        let pad = 2 * self.half + 2;
        self.buf.resize(self.buf.len() + pad, 0.0);
        let max_out = self.max_out();
        let last = self.buf.len() as f64 - 1.0;
        // No compaction here: the window has to keep the whole tail in reach.
        while self.pos + self.half as f64 + 1.0 <= last && self.out_count < max_out {
            out.push(self.sample_at(self.pos));
            self.pos += self.step;
            self.out_count += 1;
        }
        self.buf.clear();
        self.pos = self.half as f64;
    }

    fn max_out(&self) -> u64 {
        (self.in_total as f64 * self.ratio).round() as u64
    }

    fn drain(&mut self, out: &mut Vec<f32>) {
        // Output length is fixed by the input length, so the filter tail never
        // adds samples past the end of the input.
        let max_out = self.max_out();
        let last = self.buf.len() as f64 - 1.0;
        while self.pos + self.half as f64 + 1.0 <= last && self.out_count < max_out {
            out.push(self.sample_at(self.pos));
            self.pos += self.step;
            self.out_count += 1;
        }
        if self.pos > self.half as f64 {
            let consumed = (self.pos - self.half as f64).floor();
            let mut drain_to = consumed as usize;
            if drain_to >= self.buf.len() {
                drain_to = self.buf.len() - self.half - 1;
            }
            if drain_to > 0 {
                self.buf.drain(0..drain_to);
                self.pos -= drain_to as f64;
            }
        }
    }

    fn sample_at(&self, pos: f64) -> f32 {
        let index = pos.floor() as usize;
        let frac = (pos - index as f64) as f32;
        let a = self.filtered_at(index);
        let b = self.filtered_at(index + 1);
        a + (b - a) * frac
    }

    fn filtered_at(&self, index: usize) -> f32 {
        let start = index - self.half;
        let mut acc = 0.0f32;
        for (k, tap) in self.taps.iter().enumerate() {
            acc += self.buf[start + k] * tap;
        }
        acc
    }
}

/// One-shot form, used for post-processing and tests.
pub fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to {
        return input.to_vec();
    }
    let mut out = Vec::with_capacity(input.len() * to as usize / from as usize + 8);
    let mut rs = Resampler::new(from, to);
    rs.process(input, &mut out);
    rs.flush(&mut out);
    out
}

fn low_pass_taps(cutoff: f64) -> Vec<f32> {
    let half = TAPS / 2;
    let mut taps = Vec::with_capacity(TAPS);
    for k in 0..TAPS {
        let m = k as f64 - half as f64;
        let sinc = if m == 0.0 {
            2.0 * cutoff
        } else {
            (std::f64::consts::TAU * cutoff * m).sin() / (std::f64::consts::PI * m)
        };
        // Blackman window.
        let w = 0.42 - 0.5 * (std::f64::consts::TAU * k as f64 / (TAPS - 1) as f64).cos()
            + 0.08 * (2.0 * std::f64::consts::TAU * k as f64 / (TAPS - 1) as f64).cos();
        taps.push((sinc * w) as f32);
    }
    let sum: f32 = taps.iter().sum();
    taps.iter_mut().for_each(|t| *t /= sum);
    taps
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(freq: f64, rate: u32, ms: u32) -> Vec<f32> {
        let n = (rate as f64 * ms as f64 / 1000.0) as usize;
        (0..n)
            .map(|i| (std::f64::consts::TAU * freq * i as f64 / rate as f64).sin() as f32)
            .collect()
    }

    fn rms(samples: &[f32]) -> f32 {
        if samples.is_empty() {
            return 0.0;
        }
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }

    #[test]
    fn output_length_tracks_ratio() {
        let input = sine(440.0, 48_000, 1000);
        let out = resample(&input, 48_000, 16_000);
        let expected = 16_000.0;
        assert!(
            (out.len() as f64 - expected).abs() < 40.0,
            "got {} samples, expected about {expected}",
            out.len()
        );
    }

    #[test]
    fn chunked_input_matches_single_pass() {
        let input = sine(1000.0, 48_000, 300);
        let one_shot = resample(&input, 48_000, 16_000);

        let mut rs = Resampler::new(48_000, 16_000);
        let mut chunked = Vec::new();
        for chunk in input.chunks(97) {
            rs.process(chunk, &mut chunked);
        }
        rs.flush(&mut chunked);

        assert_eq!(one_shot.len(), chunked.len());
        for (i, (a, b)) in one_shot.iter().zip(chunked.iter()).enumerate() {
            assert!((a - b).abs() < 1e-6, "sample {i} differs: {a} vs {b}");
        }
    }

    #[test]
    fn passband_signal_keeps_amplitude() {
        let input = sine(1000.0, 48_000, 500);
        let out = resample(&input, 48_000, 16_000);
        let input_rms = rms(&input[2_000..]);
        let out_rms = rms(&out[700..]);
        assert!(
            (out_rms / input_rms - 1.0).abs() < 0.05,
            "rms ratio {}",
            out_rms / input_rms
        );
    }

    #[test]
    fn attenuates_above_nyquist_of_target_rate() {
        // 10 kHz cannot survive a 16 kHz stream.
        let input = sine(10_000.0, 48_000, 500);
        let out = resample(&input, 48_000, 16_000);
        assert!(
            rms(&out[700..]) < 0.05,
            "leaked energy {}",
            rms(&out[700..])
        );
    }

    #[test]
    fn upsampling_keeps_signal() {
        let input = sine(500.0, 16_000, 200);
        let out = resample(&input, 16_000, 48_000);
        assert!((out.len() as i64 - 9_600).abs() < 60);
        assert!((rms(&out[1_000..]) - rms(&input[200..])).abs() < 0.02);
    }

    #[test]
    fn same_rate_is_identity() {
        let input = sine(440.0, 16_000, 50);
        assert_eq!(resample(&input, 16_000, 16_000), input);
    }
}
