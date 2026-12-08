import AVFoundation
import Foundation

func note(_ message: String) {
  FileHandle.standardError.write(Data((message + "\n").utf8))
}

// Checks the audio mixer without the app: a quiet microphone and a loud
// system source must both land in the mix at a healthy level.

func makeWav(path: String, samples: [Float]) {
  var payload = Data(capacity: samples.count * 2)
  for sample in samples {
    var pcm = Int16(max(-1, min(1, sample)) * 32_000)
    withUnsafeBytes(of: &pcm) { payload.append(contentsOf: $0) }
  }
  var header = Data()
  func le32(_ value: UInt32) { var v = value.littleEndian; header.append(Data(bytes: &v, count: 4)) }
  func le16(_ value: UInt16) { var v = value.littleEndian; header.append(Data(bytes: &v, count: 2)) }
  let dataBytes = UInt32(payload.count)
  header.append(contentsOf: Array("RIFF".utf8))
  le32(36 + dataBytes)
  header.append(contentsOf: Array("WAVE".utf8))
  header.append(contentsOf: Array("fmt ".utf8))
  le32(16)
  le16(1)
  le16(1)
  le32(16_000)
  le32(16_000 * 2)
  le16(2)
  le16(16)
  header.append(contentsOf: Array("data".utf8))
  le32(dataBytes)
  try? (header + payload).write(to: URL(fileURLWithPath: path))
}

func peak(of samples: [Float]) -> Float {
  samples.reduce(Float(0)) { max($0, abs($1)) }
}

let dir = NSTemporaryDirectory() + "muesli-mixer-check"
note("dir \(dir)")
try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
let micURL = URL(fileURLWithPath: dir + "/mic.wav")
let systemURL = URL(fileURLWithPath: dir + "/system.wav")
let outURL = URL(fileURLWithPath: dir + "/mixed.wav")

// The microphone is quiet, like a built-in one in a meeting room.
makeWav(path: micURL.path, samples: Array(repeating: 0.02, count: 16_000))
makeWav(path: systemURL.path, samples: (0..<16_000).map { $0 % 100 < 50 ? 0.5 : -0.5 })
note("wavs written")

do {
  let micSamples = try AudioMixer.readSamples(micURL)
  let systemSamples = try AudioMixer.readSamples(systemURL)
  note("read mic \(micSamples.count) system \(systemSamples.count)")

  let count = try AudioMixer.mix(mic: micURL, system: systemURL, out: outURL)
  let mixed = try AudioMixer.readSamples(outURL)
  note("mixed count \(count) samples \(mixed.count) peak \(peak(of: mixed))")

  precondition(count == 16_000, "the mix keeps every sample, got \(count)")
  precondition(mixed.count == 16_000, "the mix writes every sample, got \(mixed.count)")
  precondition(peak(of: mixed) > 0.5, "the mix lifts the quiet microphone, peak \(peak(of: mixed))")
  precondition(peak(of: mixed) <= 1.0, "the mix never clips, peak \(peak(of: mixed))")

  // A system source alone still comes through.
  let aloneURL = URL(fileURLWithPath: dir + "/alone.wav")
  _ = try AudioMixer.mix(mic: nil, system: systemURL, out: aloneURL)
  let alone = try AudioMixer.readSamples(aloneURL)
  precondition(alone.count == 16_000, "a single source still fills the mix")
  precondition(peak(of: alone) > 0.1, "a single source is not silenced")

  note("audio mixer check passed")
} catch {
  note("audio mixer check failed: \(error)")
  exit(1)
}
