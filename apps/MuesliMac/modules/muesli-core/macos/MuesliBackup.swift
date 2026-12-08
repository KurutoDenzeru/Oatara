import CryptoKit
import Foundation
import React

/// Manual backups: a zip archive of the library, uploaded where the user says.
///
/// The archive holds `backup.json` and, when enabled, `audio/<meeting>.wav`.
/// Secrets stay on this Mac; they are never written into the archive.
@objc(MuesliBackup)
final class MuesliBackup: NSObject {
  private static let archiveFormat = 1

  @objc static func requiresMainQueueSetup() -> Bool { false }

  private static func dataDir() throws -> URL {
    let support = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask,
      appropriateFor: nil, create: true)
    let dir = support.appendingPathComponent("com.muesli.app", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private static func meetingsRoot() throws -> URL {
    let dir = try dataDir().appendingPathComponent("meetings", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private static func archiveName() -> String {
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyyMMdd-HHmmss"
    formatter.locale = Locale(identifier: "en_US_POSIX")
    return "muesli-backup-\(formatter.string(from: Date())).zip"
  }

  /// Writes the library to a zip in the app data folder.
  @objc func createArchive(
    _ includeAudio: Bool,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.global(qos: .utility).async {
      do {
        let data = try Store.shared.exportBackup()
        let meetings = (data["meetings"] as? [[String: Any]]) ?? []
        let folders = (data["folders"] as? [[String: Any]]) ?? []
        let archive: [String: Any] = [
          "format": Self.archiveFormat,
          "app": "Muesli",
          "createdAt": ISO8601DateFormatter().string(from: Date()),
          "folders": folders,
          "meetings": meetings,
        ]
        let json = try JSONSerialization.data(
          withJSONObject: archive, options: [.prettyPrinted, .sortedKeys])

        let staging = URL(fileURLWithPath: NSTemporaryDirectory())
          .appendingPathComponent("muesli-backup-\(UUID().uuidString)", isDirectory: true)
        let files = FileManager.default
        try files.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? files.removeItem(at: staging) }
        try json.write(to: staging.appendingPathComponent("backup.json"))

        if includeAudio {
          let root = try Self.meetingsRoot()
          let audio = staging.appendingPathComponent("audio", isDirectory: true)
          try files.createDirectory(at: audio, withIntermediateDirectories: true)
          for meeting in meetings {
            guard let id = meeting["id"] as? String else { continue }
            let source = root.appendingPathComponent(id).appendingPathComponent("mixed.wav")
            guard files.fileExists(atPath: source.path) else { continue }
            try files.copyItem(
              at: source, to: audio.appendingPathComponent("\(id).wav"))
          }
        }

        let backups = try Self.dataDir().appendingPathComponent("backups", isDirectory: true)
        try files.createDirectory(at: backups, withIntermediateDirectories: true)
        let name = Self.archiveName()
        let path = backups.appendingPathComponent(name)
        try Self.zip(staging, into: path)

        let size = (try? files.attributesOfItem(atPath: path.path)[.size] as? Int64) ?? 0
        resolve([
          "path": path.path,
          "name": name,
          "bytes": size ?? 0,
          "createdAt": archive["createdAt"] as? String ?? "",
        ])
      } catch {
        reject("backup_create", error.localizedDescription, error)
      }
    }
  }

  /// Reads a backup and adds the meetings that do not exist yet.
  @objc func restoreArchive(
    _ path: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.global(qos: .utility).async {
      do {
        let files = FileManager.default
        let staging = URL(fileURLWithPath: NSTemporaryDirectory())
          .appendingPathComponent("muesli-restore-\(UUID().uuidString)", isDirectory: true)
        try files.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? files.removeItem(at: staging) }
        try Self.unzip(URL(fileURLWithPath: path), into: staging)

        let json = try Data(contentsOf: staging.appendingPathComponent("backup.json"))
        guard
          let archive = try JSONSerialization.jsonObject(with: json) as? [String: Any]
        else {
          throw NSError(
            domain: "muesli.backup", code: 1,
            userInfo: [NSLocalizedDescriptionKey: "That file is not a Muesli backup"])
        }
        let format = (archive["format"] as? NSNumber)?.intValue ?? 0
        guard format <= Self.archiveFormat else {
          throw NSError(
            domain: "muesli.backup", code: 2,
            userInfo: [
              NSLocalizedDescriptionKey: "This backup was made by a newer Muesli version"
            ])
        }

        let outcome = try Store.shared.importBackup(archive)
        let importedIds = (outcome["importedIds"] as? [String]) ?? []
        let root = try Self.meetingsRoot()
        let audio = staging.appendingPathComponent("audio", isDirectory: true)
        for id in importedIds {
          let source = audio.appendingPathComponent("\(id).wav")
          guard files.fileExists(atPath: source.path) else { continue }
          let dir = root.appendingPathComponent(id, isDirectory: true)
          try files.createDirectory(at: dir, withIntermediateDirectories: true)
          try? files.removeItem(at: dir.appendingPathComponent("mixed.wav"))
          try files.copyItem(at: source, to: dir.appendingPathComponent("mixed.wav"))
        }
        resolve(outcome)
      } catch {
        reject("backup_restore", error.localizedDescription, error)
      }
    }
  }

  /// The known sync folders on this machine. Missing services are still listed.
  @objc func storageFolders(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let home = URL(fileURLWithPath: NSHomeDirectory())
    let folders: [[String: Any]] = [
      Self.folder("icloud", "iCloud Drive", home.appendingPathComponent(
        "Library/Mobile Documents/com~apple~CloudDocs")),
      Self.folder("google-drive", "Google Drive", Self.cloudRoot(
        home, prefix: "GoogleDrive-") ?? home.appendingPathComponent("Google Drive")),
      Self.folder("dropbox", "Dropbox", Self.cloudRoot(
        home, prefix: "Dropbox") ?? home.appendingPathComponent("Dropbox")),
      Self.folder("onedrive", "OneDrive", Self.cloudRoot(
        home, prefix: "OneDrive-") ?? home.appendingPathComponent("OneDrive")),
      Self.folder("box", "Box", Self.cloudRoot(
        home, prefix: "Box-Box") ?? home.appendingPathComponent("Box")),
      Self.folder("nextcloud", "Nextcloud", home.appendingPathComponent("Nextcloud")),
      Self.folder("pcloud", "pCloud", home.appendingPathComponent("pCloud Drive")),
    ]
    resolve(folders)
  }

  /// Uploads an archive to the configured destination.
  @objc func upload(
    _ path: String,
    destination: String,
    options: NSDictionary,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.global(qos: .utility).async {
      do {
        let archive = URL(fileURLWithPath: path)
        let name = archive.lastPathComponent
        let files = FileManager.default
        let size = (try? files.attributesOfItem(atPath: path)[.size] as? Int64) ?? 0
        let createdAt = ISO8601DateFormatter().string(from: Date())
        let location: String

        switch destination {
        case "folder":
          let folder = (options["folder"] as? String ?? "").trimmingCharacters(in: .whitespaces)
          guard !folder.isEmpty else {
            throw NSError(
              domain: "muesli.backup", code: 3,
              userInfo: [NSLocalizedDescriptionKey: "Choose a backup folder first"])
          }
          let dir = URL(fileURLWithPath: folder)
          try files.createDirectory(at: dir, withIntermediateDirectories: true)
          let target = dir.appendingPathComponent(name)
          try? files.removeItem(at: target)
          try files.copyItem(at: archive, to: target)
          location = target.path
        case "webdav":
          location = try Self.putWebDAV(archive, name: name, options: options)
        case "s3":
          location = try Self.putS3(archive, name: name, options: options)
        case "github":
          location = try Self.putGitHub(archive, name: name, options: options)
        default:
          throw NSError(
            domain: "muesli.backup", code: 4,
            userInfo: [NSLocalizedDescriptionKey: "Unknown backup destination"])
        }

        resolve([
          "destination": destination,
          "location": location,
          "bytes": size ?? 0,
          "createdAt": createdAt,
        ])
      } catch {
        reject("backup_upload", error.localizedDescription, error)
      }
    }
  }

  // MARK: Native windows

  /// Runs a backup and reports the archive for the settings pane.
  static func makeArchive(
    includeAudio: Bool,
    done: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    MuesliBackup().createArchive(
      includeAudio,
      resolve: { value in
        DispatchQueue.main.async {
          done(.success(value as? [String: Any] ?? [:]))
        }
      },
      reject: { _, message, error in
        DispatchQueue.main.async {
          done(.failure(error ?? Self.failure(message ?? "The backup failed.")))
        }
      })
  }

  /// Sends an archive to a destination and reports where it landed.
  static func sendArchive(
    path: String,
    destination: String,
    options: [String: Any],
    done: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    MuesliBackup().upload(
      path,
      destination: destination,
      options: options as NSDictionary,
      resolve: { value in
        DispatchQueue.main.async {
          done(.success(value as? [String: Any] ?? [:]))
        }
      },
      reject: { _, message, error in
        DispatchQueue.main.async {
          done(.failure(error ?? Self.failure(message ?? "The backup failed.")))
        }
      })
  }

  private static func failure(_ message: String) -> NSError {
    NSError(
      domain: "muesli.backup", code: 1,
      userInfo: [NSLocalizedDescriptionKey: message])
  }

  // MARK: Destinations

  private static func putWebDAV(_ archive: URL, name: String, options: NSDictionary) throws -> String {
    let base = (options["webdavUrl"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    guard !base.isEmpty, var target = URL(string: base) else {
      throw NSError(
        domain: "muesli.backup", code: 5,
        userInfo: [NSLocalizedDescriptionKey: "Set a WebDAV server URL first"])
    }
    let username = (options["webdavUsername"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    let password = options["webdavPassword"] as? String ?? ""
    let path = (options["webdavPath"] as? String ?? "")
      .split(separator: "/").map(String.init).filter { !$0.isEmpty }
    for part in path {
      target.appendPathComponent(part)
    }
    target.appendPathComponent(name)

    let payload = try Data(contentsOf: archive)
    var request = URLRequest(url: target)
    request.httpMethod = "PUT"
    request.setValue("application/zip", forHTTPHeaderField: "Content-Type")
    request.httpBody = payload
    if !username.isEmpty {
      let token = Data("\(username):\(password)".utf8).base64EncodedString()
      request.setValue("Basic \(token)", forHTTPHeaderField: "Authorization")
    }
    let (_, http) = try send(request)
    guard (200..<300).contains(http.statusCode) else {
      throw NSError(
        domain: "muesli.backup", code: 6,
        userInfo: [NSLocalizedDescriptionKey: "WebDAV answered HTTP \(http.statusCode)"])
    }
    return target.absoluteString
  }

  private static func putS3(_ archive: URL, name: String, options: NSDictionary) throws -> String {
    let bucket = (options["s3Bucket"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    let accessKey = (options["s3AccessKey"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    let secret = options["s3Secret"] as? String ?? ""
    let region = (options["s3Region"] as? String ?? "us-east-1").trimmingCharacters(in: .whitespaces)
    guard !bucket.isEmpty else {
      throw NSError(
        domain: "muesli.backup", code: 7,
        userInfo: [NSLocalizedDescriptionKey: "Set an S3 bucket first"])
    }
    guard !accessKey.isEmpty, !secret.isEmpty else {
      throw NSError(
        domain: "muesli.backup", code: 8,
        userInfo: [NSLocalizedDescriptionKey: "Set the S3 access key and secret"])
    }
    let endpoint = (options["s3Endpoint"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    let prefix = (options["s3Prefix"] as? String ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    let key = prefix.isEmpty ? name : "\(prefix)/\(name)"

    let host = endpoint.isEmpty || endpoint == "https://s3.amazonaws.com"
      ? (region == "us-east-1" ? "s3.amazonaws.com" : "s3.\(region).amazonaws.com")
      : (URL(string: endpoint)?.host ?? "s3.amazonaws.com")
    let path = "/\(bucket)/\(key)"
    let urlString = "https://\(host)\(path)"

    let payload = try Data(contentsOf: archive)
    let payloadHash = Self.hexDigest(SHA256.hash(data: payload))
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.locale = Locale(identifier: "en_US_POSIX")
    let amzDate = formatter.string(from: Date())

    let canonicalHeaders = [
      "host": host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    ]
    let signedHeaders = canonicalHeaders.keys.sorted().joined(separator: ";")
    let canonicalRequest =
      "PUT\n\(path)\n\n"
      + canonicalHeaders.keys.sorted().map { "\($0):\(canonicalHeaders[$0]!)\n" }.joined()
      + "\n\(signedHeaders)\n\(payloadHash)"
    let scope = "\(amzDate.prefix(8))/\(region)/s3/aws4_request"
    let stringToSign =
      "AWS4-HMAC-SHA256\n\(amzDate)\n\(scope)\n"
      + Self.hexDigest(SHA256.hash(data: Data(canonicalRequest.utf8)))

    let dateKey = Self.hmac(key: Data("AWS4\(secret)".utf8), data: Data(amzDate.prefix(8).utf8))
    let regionKey = Self.hmac(key: dateKey, data: Data(region.utf8))
    let serviceKey = Self.hmac(key: regionKey, data: Data("s3".utf8))
    let signingKey = Self.hmac(key: serviceKey, data: Data("aws4_request".utf8))
    let signature = Self.hexDigest(
      HMAC<SHA256>.authenticationCode(for: Data(stringToSign.utf8), using: SymmetricKey(data: signingKey)))

    var request = URLRequest(url: URL(string: urlString)!)
    request.httpMethod = "PUT"
    request.setValue(payloadHash, forHTTPHeaderField: "x-amz-content-sha256")
    request.setValue(amzDate, forHTTPHeaderField: "x-amz-date")
    request.setValue(
      "AWS4-HMAC-SHA256 Credential=\(accessKey)/\(scope),SignedHeaders=\(signedHeaders),Signature=\(signature)",
      forHTTPHeaderField: "Authorization")
    request.httpBody = payload
    let (_, http) = try send(request)
    guard (200..<300).contains(http.statusCode) else {
      throw NSError(
        domain: "muesli.backup", code: 9,
        userInfo: [NSLocalizedDescriptionKey: "S3 answered HTTP \(http.statusCode)"])
    }
    return urlString
  }

  private static func putGitHub(_ archive: URL, name: String, options: NSDictionary) throws -> String {
    let owner = (options["githubOwner"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    let repo = (options["githubRepo"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    let token = (options["githubToken"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    guard !owner.isEmpty, !repo.isEmpty, !token.isEmpty else {
      throw NSError(
        domain: "muesli.backup", code: 10,
        userInfo: [NSLocalizedDescriptionKey: "Set the GitHub owner, repository, and token"])
    }
    let path = (options["githubPath"] as? String ?? "muesli/backups")
      .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    let remote = path.isEmpty ? name : "\(path)/\(name)"
    let url = URL(
      string: "https://api.github.com/repos/\(owner)/\(repo)/contents/\(remote)")!

    var headers = [
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Muesli",
    ]
    var request = URLRequest(url: url)
    for (key, value) in headers {
      request.setValue(value, forHTTPHeaderField: key)
    }
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    let (data, http) = try send(request)
    if http.statusCode == 200 {
      let existing = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
      if let sha = existing?["sha"] as? String {
        headers["sha"] = sha
      }
    } else if http.statusCode != 404 {
      throw NSError(
        domain: "muesli.backup", code: 12,
        userInfo: [NSLocalizedDescriptionKey: "GitHub answered HTTP \(http.statusCode)"])
    }

    let payload = try Data(contentsOf: archive)
    var body: [String: Any] = [
      "message": "Muesli backup \(name)",
      "content": payload.base64EncodedString(),
    ]
    let branch = (options["githubBranch"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    if !branch.isEmpty {
      body["branch"] = branch
    }
    if let sha = headers["sha"] {
      body["sha"] = sha
    }

    var put = URLRequest(url: url)
    for (key, value) in headers {
      put.setValue(value, forHTTPHeaderField: key)
    }
    put.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    put.httpMethod = "PUT"
    put.setValue("application/json", forHTTPHeaderField: "Content-Type")
    put.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (result, putHTTP) = try send(put)
    guard (200..<300).contains(putHTTP.statusCode) else {
      throw NSError(
        domain: "muesli.backup", code: 13,
        userInfo: [NSLocalizedDescriptionKey: "GitHub answered HTTP \(putHTTP.statusCode)"])
    }
    let parsed = try? JSONSerialization.jsonObject(with: result) as? [String: Any]
    let content = parsed?["content"] as? [String: Any]
    return content?["html_url"] as? String ?? "GitHub backup uploaded"
  }

  // MARK: Helpers

  private static func folder(_ id: String, _ label: String, _ root: URL) -> [String: Any] {
    let available = FileManager.default.fileExists(atPath: root.path)
    return [
      "id": id,
      "label": label,
      "path": root.appendingPathComponent("Muesli").path,
      "available": available,
    ]
  }

  private static func cloudRoot(_ home: URL, prefix: String) -> URL? {
    let entries = try? FileManager.default.contentsOfDirectory(
      at: home.appendingPathComponent("Library/CloudStorage"), includingPropertiesForKeys: nil)
    return entries?.first { $0.lastPathComponent.hasPrefix(prefix) }
  }

  private static func zip(_ folder: URL, into archive: URL) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
    // Without --keepParent the archive holds the files at its root, so the
    // restore finds backup.json straight away.
    process.arguments = ["-c", "-k", "--sequesterRsrc", folder.path, archive.path]
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
      throw NSError(
        domain: "muesli.backup", code: 14,
        userInfo: [NSLocalizedDescriptionKey: "Cannot write the backup archive"])
    }
  }

  private static func unzip(_ archive: URL, into folder: URL) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
    process.arguments = ["-x", "-k", archive.path, folder.path]
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
      throw NSError(
        domain: "muesli.backup", code: 15,
        userInfo: [NSLocalizedDescriptionKey: "Cannot read the backup archive"])
    }
  }

  private static func hexDigest(_ digest: SHA256Digest) -> String {
    digest.map { String(format: "%02x", $0) }.joined()
  }

  private static func hexDigest(_ code: HashedAuthenticationCode<SHA256>) -> String {
    code.map { String(format: "%02x", $0) }.joined()
  }

  private static func hmac(key: Data, data: Data) -> Data {
    Data(HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key)))
  }

  /// Sends a request and waits for the answer.
  ///
  /// The backup runs on a background queue, so a blocking wait keeps the call
  /// sites simple.
  private static func send(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
    let semaphore = DispatchSemaphore(value: 0)
    var result: Result<(Data, HTTPURLResponse), Error> = .failure(
      NSError(
        domain: "muesli.backup", code: 16,
        userInfo: [NSLocalizedDescriptionKey: "The request did not finish"]))
    URLSession.shared.dataTask(with: request) { data, response, error in
      defer { semaphore.signal() }
      if let error {
        result = .failure(error)
        return
      }
      guard let http = response as? HTTPURLResponse else {
        result = .failure(
          NSError(
            domain: "muesli.backup", code: 17,
            userInfo: [NSLocalizedDescriptionKey: "The server sent no answer"]))
        return
      }
      result = .success((data ?? Data(), http))
    }.resume()
    semaphore.wait()
    return try result.get()
  }
}
