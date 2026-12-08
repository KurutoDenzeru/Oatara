import Foundation
import React

/// Downloads the speech models the app needs.
///
/// The Whisper models and the two speaker models come from the sherpa-onnx
/// releases, the same sources the Rust app used.
@objc(MuesliModels)
final class MuesliModels: NSObject {
  private static let segmentationURL = URL(
    string: "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
      + "speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2")!
  private static let embeddingURL = URL(
    string: "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
      + "speaker-recongition-models/nemo_en_titanet_small.onnx")!

  @objc static func requiresMainQueueSetup() -> Bool { false }

  /// ~/Library/Application Support/com.muesli.app/models
  static func modelsDir() throws -> URL {
    let support = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask,
      appropriateFor: nil, create: true)
    let dir = support
      .appendingPathComponent("com.muesli.app", isDirectory: true)
      .appendingPathComponent("models", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  /// True when the speaker models are ready to use.
  @objc func diarizationInstalled(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      let dir = try Self.modelsDir()
        .appendingPathComponent("diarization", isDirectory: true)
      let segmentation = dir.appendingPathComponent("segmentation.onnx")
      let embedding = dir.appendingPathComponent("embedding.onnx")
      let files = FileManager.default
      resolve(
        files.fileExists(atPath: segmentation.path)
          && files.fileExists(atPath: embedding.path))
    } catch {
      reject("models_dir", error.localizedDescription, error)
    }
  }

  /// Downloads the two speaker models when they are missing.
  @objc func installDiarizationModels(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.global(qos: .utility).async {
      do {
        let dir = try Self.modelsDir()
          .appendingPathComponent("diarization", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)

        let segmentation = dir.appendingPathComponent("segmentation.onnx")
        let embedding = dir.appendingPathComponent("embedding.onnx")
        let files = FileManager.default

        if !files.fileExists(atPath: segmentation.path) {
          let archive = dir.appendingPathComponent("segmentation.tar.bz2")
          try Self.download(Self.segmentationURL, to: archive)
          try Self.extract(archive, into: dir)
          let extracted = dir
            .appendingPathComponent("sherpa-onnx-pyannote-segmentation-3-0")
            .appendingPathComponent("model.onnx")
          guard files.fileExists(atPath: extracted.path) else {
            throw NSError(
              domain: "muesli.models", code: 1,
              userInfo: [NSLocalizedDescriptionKey: "Cannot extract the diarization model"])
          }
          try files.moveItem(at: extracted, to: segmentation)
          try? files.removeItem(at: dir.appendingPathComponent("sherpa-onnx-pyannote-segmentation-3-0"))
          try? files.removeItem(at: archive)
        }

        if !files.fileExists(atPath: embedding.path) {
          try Self.download(Self.embeddingURL, to: embedding)
        }
        resolve(true)
      } catch {
        reject("models_install", error.localizedDescription, error)
      }
    }
  }

  /// The speech models that are installed, with the bytes they use.
  @objc func installedModels(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      let root = try Self.modelsDir()
      let files = FileManager.default
      let folders = (try? files.contentsOfDirectory(
        at: root, includingPropertiesForKeys: nil)) ?? []
      var out: [[String: Any]] = []
      for folder in folders {
        var isDirectory: ObjCBool = false
        guard files.fileExists(atPath: folder.path, isDirectory: &isDirectory),
              isDirectory.boolValue,
              folder.lastPathComponent != "diarization"
        else { continue }
        out.append([
          "id": folder.lastPathComponent,
          "installed": true,
          "diskBytes": Self.dirSize(folder),
        ])
      }
      resolve(out)
    } catch {
      reject("models_list", error.localizedDescription, error)
    }
  }

  /// Removes an installed model folder.
  @discardableResult
  static func uninstall(_ family: SpeechFamily) -> Bool {
    guard let root = try? modelsDir() else { return false }
    do {
      try FileManager.default.removeItem(
        at: root.appendingPathComponent(family.id, isDirectory: true))
      return true
    } catch {
      return false
    }
  }

  /// True when the two speaker models are unpacked.
  static func diarizationReady() -> Bool {
    guard
      let dir = try? modelsDir().appendingPathComponent(
        "diarization", isDirectory: true)
    else { return false }
    let files = FileManager.default
    return files.fileExists(
      atPath: dir.appendingPathComponent("segmentation.onnx").path)
      && files.fileExists(
        atPath: dir.appendingPathComponent("embedding.onnx").path)
  }

  /// Downloads one speech model and unpacks it into `models/<id>`.
  @objc func installModel(
    _ archiveUrl: String,
    id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    Self.installArchive(archiveUrl: archiveUrl, id: id) { result in
      switch result {
      case .success:
        resolve(true)
      case .failure(let error):
        reject("model_install", error.localizedDescription, error)
      }
    }
  }

  /// Downloads, unpacks, and reports progress. Shared by the RN screens and the
  /// native windows.
  static func installArchive(
    archiveUrl: String,
    id: String,
    progress: ((Int64, Int64) -> Void)? = nil,
    done: @escaping (Result<Void, Error>) -> Void
  ) {
    guard let url = URL(string: archiveUrl) else {
      done(.failure(
        NSError(
          domain: "muesli.models", code: 1,
          userInfo: [NSLocalizedDescriptionKey: "The model address is not a URL"])))
      return
    }
    do {
      let root = try modelsDir()
      let target = root.appendingPathComponent(id, isDirectory: true)
      if FileManager.default.fileExists(atPath: target.path) {
        done(.success(()))
        return
      }
      let archive = root.appendingPathComponent("\(id).tar.bz2")
      FileDownloader(url: url, destination: archive, progress: progress) {
        result in
        switch result {
        case .failure(let error):
          done(.failure(error))
        case .success:
          do {
            try Self.extract(archive, into: root)
            try? FileManager.default.removeItem(at: archive)
            done(.success(()))
          } catch {
            done(.failure(error))
          }
        }
      }.start()
    } catch {
      done(.failure(error))
    }
  }

  /// Bytes used by a model folder. A missing folder counts as zero.
  private static func dirSize(_ folder: URL) -> Int64 {
    let files = FileManager.default
    guard
      let entries = try? files.contentsOfDirectory(
        at: folder, includingPropertiesForKeys: [.fileSizeKey])
    else { return 0 }
    var total: Int64 = 0
    for entry in entries {
      let values = try? entry.resourceValues(forKeys: [.fileSizeKey])
      total += Int64(values?.fileSize ?? 0)
      total += dirSize(entry)
    }
    return total
  }

  private static func download(_ url: URL, to destination: URL) throws {
    let semaphore = DispatchSemaphore(value: 0)
    var result: Result<URL, Error> = .failure(
      NSError(
        domain: "muesli.models", code: 2,
        userInfo: [NSLocalizedDescriptionKey: "The download did not finish"]))
    let task = URLSession.shared.downloadTask(with: url) { temporary, response, error in
      defer { semaphore.signal() }
      if let error {
        result = .failure(error)
        return
      }
      guard let temporary else {
        result = .failure(
          NSError(
            domain: "muesli.models", code: 3,
            userInfo: [NSLocalizedDescriptionKey: "The server sent no file"]))
        return
      }
      if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
        result = .failure(
          NSError(
            domain: "muesli.models", code: 4,
            userInfo: [
              NSLocalizedDescriptionKey: "The server answered \(http.statusCode)"
            ]))
        return
      }
      do {
        try FileManager.default.moveItem(at: temporary, to: destination)
        result = .success(destination)
      } catch {
        result = .failure(error)
      }
    }
    task.resume()
    semaphore.wait()
    try result.get()
  }

  /// Unpacks a `.tar.bz2` with the system tar, the same shortcut the Rust app
  /// took. A native decompressor comes with the Windows shell.
  private static func extract(_ archive: URL, into directory: URL) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
    process.arguments = ["-xjf", archive.path, "-C", directory.path]
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
      throw NSError(
        domain: "muesli.models", code: 5,
        userInfo: [NSLocalizedDescriptionKey: "Cannot unpack the model archive"])
    }
  }
}

/// A download that reports its bytes, for the progress bar both UIs show.
final class FileDownloader: NSObject, URLSessionDownloadDelegate {
  private let url: URL
  private let destination: URL
  private let progress: ((Int64, Int64) -> Void)?
  private let done: (Result<Void, Error>) -> Void
  private var session: URLSession?
  private var finished = false

  init(
    url: URL,
    destination: URL,
    progress: ((Int64, Int64) -> Void)?,
    done: @escaping (Result<Void, Error>) -> Void
  ) {
    self.url = url
    self.destination = destination
    self.progress = progress
    self.done = done
  }

  func start() {
    let queue = OperationQueue()
    queue.qualityOfService = .utility
    let session = URLSession(
      configuration: .default, delegate: self, delegateQueue: queue)
    self.session = session
    session.downloadTask(with: url).resume()
  }

  private func finish(_ result: Result<Void, Error>) {
    guard !finished else { return }
    finished = true
    session?.finishTasksAndInvalidate()
    DispatchQueue.main.async { self.done(result) }
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    guard let progress else { return }
    DispatchQueue.main.async {
      progress(totalBytesWritten, totalBytesExpectedToWrite)
    }
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    if let http = downloadTask.response as? HTTPURLResponse,
      !(200..<300).contains(http.statusCode)
    {
      finish(.failure(
        NSError(
          domain: "muesli.models", code: 4,
          userInfo: [
            NSLocalizedDescriptionKey: "The server answered \(http.statusCode)"
          ])))
      return
    }
    do {
      try? FileManager.default.removeItem(at: destination)
      try FileManager.default.moveItem(at: location, to: destination)
      finish(.success(()))
    } catch {
      finish(.failure(error))
    }
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didCompleteWithError error: Error?
  ) {
    if let error {
      finish(.failure(error))
    }
  }
}
