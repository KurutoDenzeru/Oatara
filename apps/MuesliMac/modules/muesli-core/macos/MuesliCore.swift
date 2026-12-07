import AVFoundation
import CoreGraphics
import CoreMedia
import Foundation
import React
import ScreenCaptureKit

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

/// The native half of the RN app: permissions, input devices, and system
/// audio capture through ScreenCaptureKit.
@objc(MuesliCore)
final class MuesliCore: NSObject, SCStreamOutput {
  private let queue = DispatchQueue(label: "app.muesli.core.audio")
  private var stream: SCStream?
  private var writer: WavWriter?
  private var converter: AVAudioConverter?
  private var startedAt: Date?

  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc func permissions(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let mic: String
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: mic = "granted"
    case .denied, .restricted: mic = "denied"
    default: mic = "undetermined"
    }
    resolve([
      "microphone": mic,
      "screen": CGPreflightScreenCaptureAccess(),
    ])
  }

  @objc func requestMicrophone(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    AVCaptureDevice.requestAccess(for: .audio) { granted in
      resolve(granted)
    }
  }

  @objc func requestScreen(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(CGRequestScreenCaptureAccess())
  }

  @objc func inputDevices(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let session = AVCaptureDevice.DiscoverySession(
      deviceTypes: [.microphone, .external],
      mediaType: .audio,
      position: .unspecified
    )
    resolve(session.devices.map { ["id": $0.uniqueID, "name": $0.localizedName] })
  }

  @objc func startSystemAudio(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) {
      [weak self] content, error in
      guard let self else { return }
      if let error {
        reject("screen_permission", error.localizedDescription, error)
        return
      }
      guard let display = content?.displays.first else {
        reject("no_display", "No display to capture", nil)
        return
      }
      let filter = SCContentFilter(display: display, excludingWindows: [])
      let config = SCStreamConfiguration()
      config.capturesAudio = true
      config.excludesCurrentProcessAudio = false
      config.sampleRate = 48_000
      config.channelCount = 2
      config.width = 2
      config.height = 2
      config.minimumFrameInterval = CMTime(value: 1, timescale: 1)

      let name = "muesli-system-\(Int(Date().timeIntervalSince1970)).wav"
      let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
      self.queue.async {
        self.writer = WavWriter(url: url)
        self.converter = nil
        self.startedAt = Date()
      }

      do {
        let stream = SCStream(filter: filter, configuration: config, delegate: nil)
        try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: self.queue)
        try stream.startCapture()
        self.stream = stream
        resolve(["started": true, "path": url.path])
      } catch {
        reject("capture_failed", error.localizedDescription, error)
      }
    }
  }

  @objc func stopSystemAudio(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let stream else {
      resolve(nil)
      return
    }
    self.stream = nil
    stream.stopCapture { [weak self] _ in
      guard let self else { return }
      self.queue.async {
        let writer = self.writer
        self.writer = nil
        let url = writer?.finish()
        let seconds = writer.map { Double($0.sampleCount) / 16_000.0 } ?? 0
        resolve([
          "path": url?.path as Any,
          "seconds": seconds,
        ])
      }
    }
  }

  // MARK: SCStreamOutput

  func stream(
    _ stream: SCStream,
    didOutputSampleBuffer sampleBuffer: CMSampleBuffer,
    of type: SCStreamOutputType
  ) {
    guard type == .audio, let writer else { return }
    guard let desc = CMSampleBufferGetFormatDescription(sampleBuffer),
          let asbdPointer = CMAudioFormatDescriptionGetStreamBasicDescription(desc)
    else { return }
    var asbd = asbdPointer.pointee
    guard let inputFormat = AVAudioFormat(streamDescription: &asbd) else { return }
    let frames = AVAudioFrameCount(CMSampleBufferGetNumSamples(sampleBuffer))
    guard frames > 0,
          let input = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: frames)
    else { return }
    input.frameLength = frames
    let copy = CMSampleBufferCopyPCMDataIntoAudioBufferList(
      sampleBuffer, at: 0, frameCount: Int32(frames), into: input.mutableAudioBufferList)
    guard copy == noErr else { return }

    if converter == nil {
      let output = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)
      converter = output.flatMap { AVAudioConverter(from: inputFormat, to: $0) }
      converter?.sampleRateConverterQuality = .max
    }
    guard let converter else { return }
    let capacity = AVAudioFrameCount(
      Double(frames) * 16_000.0 / inputFormat.sampleRate + 1024)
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
      return input
    }
    guard status != .error, output.frameLength > 0 else { return }
    let buffer = output.audioBufferList.pointee.mBuffers
    if let bytes = buffer.mData {
      writer.append(Data(bytes: bytes, count: Int(buffer.mDataByteSize)))
    }
  }
}
