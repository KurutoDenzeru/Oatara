import AVFoundation
import Foundation

/// Minimal WAV container for 16 kHz mono PCM16, the format the Rust recorder
/// produced and the STT engine expects.
final class WavWriter {
  private var payload = Data()
  private let url: URL

  init(url: URL) {
    self.url = url
  }

  var sampleCount: Int { payload.count / 2 }

  func append(_ data: Data) {
    payload.append(data)
  }

  func finish() -> URL? {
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
    do {
      try (header + payload).write(to: url, options: .atomic)
      return url
    } catch {
      return nil
    }
  }
}
