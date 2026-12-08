import AVFoundation
import CoreGraphics
import CoreMedia
import Foundation
import React
import ScreenCaptureKit

/// The native half of the RN app: permissions, input devices, and system
/// audio capture through ScreenCaptureKit.
@objc(MuesliCore)
final class MuesliCore: NSObject, SCStreamOutput {
  private let queue = DispatchQueue(label: "app.muesli.core.audio")
  private var stream: SCStream?
  private var writer: WavWriter?
  private var converter: AVAudioConverter?
  private var startedAt: Date?
  private let mic = MicRecorder()

  @objc static func requiresMainQueueSetup() -> Bool { false }

  /// ~/Library/Application Support/com.muesli.app/meetings
  static func meetingsDir() -> URL {
    let support = try? FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask,
      appropriateFor: nil, create: true)
    let base = support ?? URL(fileURLWithPath: NSHomeDirectory())
    return base
      .appendingPathComponent("com.muesli.app", isDirectory: true)
      .appendingPathComponent("meetings", isDirectory: true)
  }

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
    resolve(Self.microphones())
  }

  /// Every audio input, newest first. Shared with the native windows.
  static func microphones() -> [[String: String]] {
    let session = AVCaptureDevice.DiscoverySession(
      deviceTypes: [.microphone, .external],
      mediaType: .audio,
      position: .unspecified
    )
    return session.devices.map {
      ["id": $0.uniqueID, "name": $0.localizedName]
    }
  }

  /// Starts both capture streams into a fresh meeting folder: the microphone
  /// to `mic.wav` and the system audio to `system.wav`.
  @objc func startRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let folder = Self.meetingsDir()
      .appendingPathComponent(UUID().uuidString.lowercased())
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    } catch {
      reject("recording_dir", error.localizedDescription, error)
      return
    }
    let micURL = folder.appendingPathComponent("mic.wav")
    do {
      try mic.start(to: micURL)
    } catch {
      reject("mic_capture", error.localizedDescription, error)
      return
    }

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

      let systemURL = folder.appendingPathComponent("system.wav")
      self.queue.async {
        self.writer = WavWriter(url: systemURL)
        self.converter = nil
        self.startedAt = Date()
      }

      do {
        let stream = SCStream(filter: filter, configuration: config, delegate: nil)
        try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: self.queue)
        try stream.startCapture()
        self.stream = stream
        resolve(["started": true, "dir": folder.path])
      } catch {
        reject("capture_failed", error.localizedDescription, error)
      }
    }
  }

  /// The speaker timeline of a recording: which source carried the speech.
  @objc func speakerTimeline(
    _ micPath: String,
    systemPath: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.global(qos: .userInitiated).async {
      do {
        let mic = micPath.isEmpty
          ? [] : try AudioMixer.readSamples(URL(fileURLWithPath: micPath))
        let system = systemPath.isEmpty
          ? [] : try AudioMixer.readSamples(URL(fileURLWithPath: systemPath))
        let timeline = SpeakerTimeline.build(mic: mic, system: system)
        resolve(
          timeline.map {
            ["start_ms": $0.startMs, "end_ms": $0.endMs, "speaker": $0.speaker]
          })
      } catch {
        reject("speaker_timeline", error.localizedDescription, error)
      }
    }
  }

  /// Stops both streams and mixes them into `mixed.wav`.
  @objc func stopRecording(
    _ dir: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let micSamples = mic.stop()
    guard let stream else {
      reject("no_recording", "No recording is running", nil)
      return
    }
    self.stream = nil
    stream.stopCapture { [weak self] _ in
      guard let self else { return }
      self.queue.async {
        let writer = self.writer
        self.writer = nil
        let systemURL = writer?.finish()

        let folder = URL(fileURLWithPath: dir)
        let micURL = folder.appendingPathComponent("mic.wav")
        let mixedURL = folder.appendingPathComponent("mixed.wav")
        do {
          let count = try AudioMixer.mix(
            mic: micSamples > 0 ? micURL : nil,
            system: systemURL,
            out: mixedURL)
          resolve([
            "dir": dir,
            "seconds": Double(count) / 16_000.0,
            "micPath": micSamples > 0 ? micURL.path : "",
            "systemPath": systemURL?.path ?? "",
            "mixedPath": mixedURL.path,
          ])
        } catch {
          reject("mix_failed", error.localizedDescription, error)
        }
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
