import Foundation

/// Decides which source carried the speech in each window of a recording.
///
/// The microphone and the system audio are compared frame by frame. The louder
/// one wins when both are active, so a person in the room and a person on the
/// call stay apart.
enum SpeakerTimeline {
  static let frameMs = 50
  static let micSpeaker = "Speaker 1"
  static let systemSpeaker = "Speaker 2"

  struct Segment {
    let startMs: Int64
    let endMs: Int64
    let speaker: String
  }

  /// Merges the two sources into one non-overlapping timeline.
  static func build(mic: [Float], system: [Float]) -> [Segment] {
    let micRanges = speechRanges(mic)
    let systemRanges = speechRanges(system)

    var bounds: [Int64] = []
    for (start, end) in micRanges + systemRanges {
      bounds.append(start)
      bounds.append(end)
    }
    bounds.sort()
    bounds = Array(Set(bounds)).sorted()

    var out: [Segment] = []
    for index in 0..<max(bounds.count - 1, 0) {
      let start = bounds[index]
      let end = bounds[index + 1]
      guard end > start else { continue }
      let micOverlap = overlap(micRanges, start, end)
      let systemOverlap = overlap(systemRanges, start, end)
      let speaker: String
      switch (micOverlap, systemOverlap) {
      case (0, 0):
        continue
      case let (a, b) where a >= b:
        speaker = micSpeaker
      default:
        speaker = systemSpeaker
      }
      if let last = out.last, last.speaker == speaker, last.endMs == start {
        out[out.count - 1] = Segment(
          startMs: last.startMs, endMs: end, speaker: speaker)
      } else {
        out.append(Segment(startMs: start, endMs: end, speaker: speaker))
      }
    }
    return out
  }

  /// The speaker who was talking during `[startMs, endMs)`.
  static func speaker(in segments: [Segment], startMs: Int64, endMs: Int64) -> String? {
    var best: (speaker: String, score: Int64)?
    for segment in segments {
      let low = max(segment.startMs, startMs)
      let high = min(segment.endMs, endMs)
      guard high > low else { continue }
      let span = high - low
      if best == nil {
        best = (segment.speaker, span)
      } else if best!.speaker == segment.speaker {
        best = (best!.speaker, best!.score + span)
      } else if span > best!.score {
        best = (segment.speaker, span)
      }
    }
    return best?.speaker
  }

  /// The stretches where a source carries speech.
  private static func speechRanges(_ samples: [Float]) -> [(Int64, Int64)] {
    let frames = rmsFrames(samples)
    let threshold = silenceThreshold(frames)
    let flags = frames.map { $0.isFinite && $0 > threshold }
    return rangesFromFlags(flags)
  }

  /// Root-mean-square energy of each frame.
  private static func rmsFrames(_ samples: [Float]) -> [Float] {
    let frameLength = 16_000 * frameMs / 1000
    guard frameLength > 0 else { return [] }
    return stride(from: 0, to: samples.count, by: frameLength).map { start in
      let end = min(start + frameLength, samples.count)
      var sum: Float = 0
      for index in start..<end {
        sum += samples[index] * samples[index]
      }
      return (sum / Float(end - start)).squareRoot()
    }
  }

  /// The energy below which a frame counts as silence.
  ///
  /// The floor adapts to the recording, so a quiet room and a noisy one both
  /// get a usable threshold.
  private static func silenceThreshold(_ frames: [Float]) -> Float {
    let sorted = frames.filter { $0.isFinite }.sorted()
    guard !sorted.isEmpty else { return .infinity }
    let index = min(Int(Double(sorted.count) * 0.2), sorted.count - 1)
    return max(sorted[index] * 3.0, 0.0025)
  }

  /// Convert per-frame flags to millisecond ranges.
  ///
  /// Short pauses inside one utterance are bridged, and blips are dropped.
  private static func rangesFromFlags(_ flags: [Bool]) -> [(Int64, Int64)] {
    let gapFrames = 4
    let minFrames = 6
    var ranges: [(Int64, Int64)] = []
    var start: Int?
    var silentRun = 0

    for (index, active) in flags.enumerated() {
      switch (active, start) {
      case (true, nil):
        start = index
        silentRun = 0
      case (true, _):
        silentRun = 0
      case (false, .some(let begin)):
        silentRun += 1
        if silentRun > gapFrames {
          ranges.append((
            Int64(begin * frameMs),
            Int64((index + 1 - silentRun) * frameMs)
          ))
          start = nil
          silentRun = 0
        }
      case (false, nil):
        break
      }
    }
    if let begin = start {
      ranges.append((Int64(begin * frameMs), Int64(flags.count * frameMs)))
    }
    return ranges.filter { ($1 - $0) / Int64(frameMs) >= minFrames }
  }

  private static func overlap(_ ranges: [(Int64, Int64)], _ start: Int64, _ end: Int64) -> Int64 {
    ranges.reduce(0) { total, range in
      let low = max(range.0, start)
      let high = min(range.1, end)
      return total + max(0, high - low)
    }
  }
}
