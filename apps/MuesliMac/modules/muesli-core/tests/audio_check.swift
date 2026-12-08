import AVFoundation
import Foundation

// Checks that a recording can be opened for playback and reports its length.

func note(_ message: String) {
  FileHandle.standardError.write(Data((message + "\n").utf8))
}

let root = "\(NSHomeDirectory())/Library/Application Support/com.muesli.app/meetings"
let folders = (try? FileManager.default.contentsOfDirectory(atPath: root)) ?? []
var checked = false

for folder in folders {
  let mic = URL(fileURLWithPath: root).appendingPathComponent(folder).appendingPathComponent("mic.wav")
  guard FileManager.default.fileExists(atPath: mic.path) else { continue }
  do {
    let player = try AVAudioPlayer(contentsOf: mic)
    player.prepareToPlay()
    note("recording \(folder): \(player.duration) seconds")
    guard player.duration > 0 else {
      note("the recording has no length")
      exit(1)
    }
    player.play()
    checked = true
    break
  } catch {
    note("cannot open \(mic.lastPathComponent): \(error.localizedDescription)")
    exit(1)
  }
}

guard checked else {
  note("no recording to play")
  exit(1)
}
note("audio check passed")
