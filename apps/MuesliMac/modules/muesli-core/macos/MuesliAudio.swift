import AVFoundation
import Foundation
import React

/// Plays the recording of a meeting.
///
/// One player at a time: the app shows one meeting at a time, so a second
/// player would only fight the first one for the speakers.
@objc(MuesliAudio)
final class MuesliAudio: NSObject, AVAudioPlayerDelegate {
  private var player: AVAudioPlayer?
  private var path: String = ""

  @objc static func requiresMainQueueSetup() -> Bool { false }

  /// Plays a file and reports the duration in seconds.
  @objc func play(
    _ path: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.stop()
      guard !path.isEmpty,
            FileManager.default.fileExists(atPath: path)
      else {
        resolve(["playing": false, "duration": 0])
        return
      }
      do {
        let player = try AVAudioPlayer(contentsOf: URL(fileURLWithPath: path))
        player.delegate = self
        player.prepareToPlay()
        player.play()
        self.player = player
        self.path = path
        resolve(["playing": true, "duration": player.duration])
      } catch {
        reject("audio_play", error.localizedDescription, error)
      }
    }
  }

  @objc func pause(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.player?.pause()
      resolve(self.state())
    }
  }

  @objc func resume(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.player?.play()
      resolve(self.state())
    }
  }

  @objc func stop(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.stop()
      resolve(self.state())
    }
  }

  /// Moves the playhead to a point in the recording.
  @objc func seek(
    _ seconds: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard let player = self.player else {
        resolve(self.state())
        return
      }
      player.currentTime = min(max(seconds.doubleValue, 0), player.duration)
      resolve(self.state())
    }
  }

  /// Where the playhead is and whether the recording is playing.
  @objc func status(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(self.state())
    }
  }

  private func state() -> [String: Any] {
    guard let player else {
      return ["playing": false, "position": 0, "duration": 0]
    }
    return [
      "playing": player.isPlaying,
      "position": player.currentTime,
      "duration": player.duration,
    ]
  }

  private func stop() {
    player?.stop()
    player = nil
    path = ""
  }

  // MARK: AVAudioPlayerDelegate

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    self.player = nil
  }
}
