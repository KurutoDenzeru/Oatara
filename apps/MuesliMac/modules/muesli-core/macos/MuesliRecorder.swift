import AVFoundation
import Foundation

/// Records the microphone to its own 16 kHz mono WAV.
///
/// The system audio stream has its own writer, so the two sources stay
/// separate. That keeps the diarizer able to name the people in the room and
/// the people on the call apart.
final class MicRecorder {
  private let queue = DispatchQueue(label: "app.muesli.core.mic")
  private var engine: AVAudioEngine?
  private var writer: WavWriter?
  private var converter: AVAudioConverter?

  /// Starts the capture. The caller owns the returned URL.
  func start(to url: URL) throws {
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      throw NSError(
        domain: "muesli.core", code: 10,
        userInfo: [NSLocalizedDescriptionKey: "No microphone input is available"])
    }
    writer = WavWriter(url: url)
    converter = nil
    input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
      self?.queue.async { self?.append(buffer) }
    }
    engine.prepare()
    try engine.start()
    self.engine = engine
  }

  /// Stops the capture and writes the WAV header. Returns the sample count.
  func stop() -> Int {
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
    converter = nil
    let count = writer?.sampleCount ?? 0
    _ = writer?.finish()
    writer = nil
    return count
  }

  private func append(_ buffer: AVAudioPCMBuffer) {
    guard let writer else { return }
    guard let channel = buffer.floatChannelData?.pointee else { return }
    let frames = Int(buffer.frameLength)

    if converter == nil {
      let output = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)
      converter = output.flatMap {
        AVAudioConverter(from: buffer.format, to: $0)
      }
      converter?.sampleRateConverterQuality = .max
    }
    guard let converter else { return }

    let capacity = AVAudioFrameCount(
      Double(frames) * 16_000.0 / buffer.format.sampleRate + 1024)
    guard let output = AVAudioPCMBuffer(
      pcmFormat: converter.outputFormat, frameCapacity: capacity)
    else { return }

    var fed = false
    var conversionError: NSError?
    let status = converter.convert(to: output, error: &conversionError) { _, statusPtr in
      if fed {
        statusPtr.pointee = .noDataNow
        return nil
      }
      fed = true
      statusPtr.pointee = .haveData
      return buffer
    }
    guard status != .error, output.frameLength > 0 else { return }
    let mBuffers = output.audioBufferList.pointee.mBuffers
    if let bytes = mBuffers.mData {
      writer.append(Data(bytes: bytes, count: Int(mBuffers.mDataByteSize)))
    }
    _ = channel
  }
}

/// Sums the microphone and system recordings into one file for transcription.
///
/// Each source is lifted to a healthy peak first, because a built-in
/// microphone records speech at a few percent of full scale and transcribes
/// badly when it is quiet.
enum AudioMixer {
  static let targetPeak: Float = 0.89
  static let micMaxGain: Float = 8.0
  static let systemMaxGain: Float = 4.0
  static let mixGain: Float = 0.8

  /// Writes the mix to `out` and returns the number of samples.
  static func mix(mic: URL?, system: URL?, out: URL) throws -> Int {
    let micSamples = try mic.flatMap { try readSamples($0) }
    let systemSamples = try system.flatMap { try readSamples($0) }
    let micGain = micSamples.map { gain(for: $0, max: micMaxGain) } ?? 1
    let systemGain = systemSamples.map { gain(for: $0, max: systemMaxGain) } ?? 1

    let count = max(micSamples?.count ?? 0, systemSamples?.count ?? 0)
    guard count > 0 else {
      throw NSError(
        domain: "muesli.core", code: 11,
        userInfo: [NSLocalizedDescriptionKey: "The recording has no audio"])
    }

    var payload = Data(capacity: count * 2)
    for index in 0..<count {
      var value: Float = 0
      if let micSamples, index < micSamples.count {
        value += micSamples[index] * micGain
      }
      if let systemSamples, index < systemSamples.count {
        value += systemSamples[index] * systemGain
      }
      let clamped = max(-1, min(1, value * mixGain))
      var pcm = Int16(clamped * 32_000)
      withUnsafeBytes(of: &pcm) { payload.append(contentsOf: $0) }
    }

    let writer = WavWriter(url: out)
    writer.append(payload)
    _ = writer.finish()
    return count
  }

  /// The gain that lifts the source to the target peak, capped.
  private static func gain(for samples: [Float], max maxGain: Float) -> Float {
    let peak = samples.reduce(Float(0)) { max($0, abs($1)) }
    guard peak > 0.0001 else { return 1 }
    return min(targetPeak / peak, maxGain)
  }

  /// Reads a mono 16-bit WAV into floats between -1 and 1.
  static func readSamples(_ url: URL) throws -> [Float] {
    let data = try Data(contentsOf: url)
    guard let range = dataRange(data) else {
      throw NSError(
        domain: "muesli.core", code: 12,
        userInfo: [NSLocalizedDescriptionKey: "\(url.lastPathComponent) is not a WAV file"])
    }
    let bytes = data.subdata(in: range)
    var samples = [Float]()
    samples.reserveCapacity(bytes.count / 2)
    bytes.withUnsafeBytes { raw in
      let view = raw.bindMemory(to: UInt16.self)
      for index in 0..<view.count {
        let value = Int16(bitPattern: view[index].littleEndian)
        samples.append(Float(value) / 32_768.0)
      }
    }
    return samples
  }

  /// The byte range of the `data` chunk.
  private static func dataRange(_ data: Data) -> Range<Int>? {
    guard data.count > 12 else { return nil }
    let bytes = [UInt8](data.prefix(12))
    guard bytes[0] == 0x52, bytes[1] == 0x49, bytes[2] == 0x46, bytes[3] == 0x46 else {
      return nil
    }
    var offset = 12
    while offset + 8 <= data.count {
      let id = String(decoding: data[offset..<offset + 4], as: UTF8.self)
      let size =
        Int(data[offset + 4]) | (Int(data[offset + 5]) << 8)
        | (Int(data[offset + 6]) << 16) | (Int(data[offset + 7]) << 24)
      let body = offset + 8
      if id == "data" {
        let end = min(body + max(size, 0), data.count)
        return body..<end
      }
      offset = body + max(size, 0) + (size % 2)
    }
    return nil
  }
}
