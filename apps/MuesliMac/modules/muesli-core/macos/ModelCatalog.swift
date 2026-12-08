import Foundation

/// One speech model family. Mirrors `src/native/registry.ts`, so the native
/// windows and the React Native screens name the same models.
enum SpeechFamily: String, CaseIterable {
  case parakeet
  case sense_voice
  case whisper
  case whisper_medium

  var label: String {
    switch self {
    case .parakeet: return "NVIDIA Parakeet v3"
    case .sense_voice: return "SenseVoice"
    case .whisper: return "Whisper small"
    case .whisper_medium: return "Whisper medium"
    }
  }

  /// The style of speech each family handles, for the settings subtitle.
  var note: String {
    switch self {
    case .parakeet: return "Best for English and six European languages."
    case .sense_voice: return "Best for Mandarin, Cantonese, Japanese, and Korean."
    case .whisper: return "Covers every version-1 language. Fast."
    case .whisper_medium: return "Covers every version-1 language. Slower, more accurate."
    }
  }

  var license: String {
    switch self {
    case .parakeet: return "CC-BY-4.0 (NVIDIA Parakeet)"
    case .sense_voice: return "Apache-2.0 (FunAudioLLM)"
    case .whisper, .whisper_medium: return "MIT (OpenAI Whisper)"
    }
  }

  var id: String {
    switch self {
    case .parakeet: return "nemo-parakeet-tdt-0.6b-v3-int8"
    case .sense_voice: return "sense-voice-zh-en-ja-ko-yue-2024-07-17"
    case .whisper: return "whisper-small"
    case .whisper_medium: return "whisper-medium"
    }
  }

  var archiveURL: String {
    let base =
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
    switch self {
    case .parakeet:
      return base + "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2"
    case .sense_voice:
      return base + "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2"
    case .whisper:
      return base + "sherpa-onnx-whisper-small.tar.bz2"
    case .whisper_medium:
      return base + "sherpa-onnx-whisper-medium.tar.bz2"
    }
  }

  var bytes: Int64 {
    switch self {
    case .parakeet: return 645 * 1024 * 1024
    case .sense_voice: return 255 * 1024 * 1024
    case .whisper: return 500 * 1024 * 1024
    case .whisper_medium: return 1_550 * 1024 * 1024
    }
  }
}

struct SpeechLanguage {
  let code: String
  let label: String
  let native: String
  let family: SpeechFamily
  let quality: String
}

enum ModelCatalog {
  /// `auto` asks Whisper to detect the language.
  static let auto = "auto"

  static let languages: [SpeechLanguage] = [
    .init(code: "en", label: "English", native: "English", family: .parakeet, quality: "high"),
    .init(code: "es", label: "Spanish", native: "Espanol", family: .parakeet, quality: "high"),
    .init(code: "fr", label: "French", native: "Francais", family: .parakeet, quality: "high"),
    .init(code: "de", label: "German", native: "Deutsch", family: .parakeet, quality: "high"),
    .init(code: "pt", label: "Portuguese", native: "Portugues", family: .parakeet, quality: "high"),
    .init(code: "it", label: "Italian", native: "Italiano", family: .parakeet, quality: "high"),
    .init(code: "nl", label: "Dutch", native: "Nederlands", family: .parakeet, quality: "high"),
    .init(code: "zh", label: "Chinese", native: "Chinese", family: .sense_voice, quality: "high"),
    .init(code: "yue", label: "Cantonese", native: "Cantonese", family: .sense_voice, quality: "high"),
    .init(code: "ja", label: "Japanese", native: "Japanese", family: .sense_voice, quality: "high"),
    .init(code: "ko", label: "Korean", native: "Korean", family: .sense_voice, quality: "high"),
    .init(code: "ru", label: "Russian", native: "Russian", family: .whisper, quality: "medium"),
    .init(code: "th", label: "Thai", native: "Thai", family: .whisper, quality: "medium"),
    .init(code: "hi", label: "Hindi", native: "Hindi", family: .whisper, quality: "medium"),
    .init(code: "fil", label: "Filipino", native: "Filipino", family: .whisper, quality: "medium"),
    .init(code: "ar", label: "Arabic", native: "Arabic", family: .whisper, quality: "medium"),
    .init(code: "vi", label: "Vietnamese", native: "Vietnamese", family: .whisper, quality: "medium"),
    .init(code: "id", label: "Indonesian", native: "Indonesian", family: .whisper, quality: "medium"),
    .init(code: "bn", label: "Bengali", native: "Bengali", family: .whisper, quality: "medium"),
    .init(code: "tr", label: "Turkish", native: "Turkce", family: .whisper, quality: "medium"),
  ]

  /// The family a meeting language needs unless the user forced one.
  static func family(for code: String, forced: String? = nil) -> SpeechFamily {
    if let forced, let family = SpeechFamily(rawValue: forced) {
      return family
    }
    if code == auto { return .whisper }
    return languages.first { $0.code == code }?.family ?? .whisper
  }

  static func language(_ code: String) -> SpeechLanguage? {
    languages.first { $0.code == code }
  }

  /// True when the family is unpacked into `models/<id>`.
  static func installed(_ family: SpeechFamily) -> Bool {
    guard let root = try? MuesliModels.modelsDir() else { return false }
    return FileManager.default.fileExists(
      atPath: root.appendingPathComponent(family.id).path)
  }

  static func diskBytes(_ family: SpeechFamily) -> Int64 {
    guard let root = try? MuesliModels.modelsDir() else { return 0 }
    let folder = root.appendingPathComponent(family.id)
    let keys: Set<URLResourceKey> = [.fileSizeKey, .isRegularFileKey]
    guard
      let walker = FileManager.default.enumerator(
        at: folder, includingPropertiesForKeys: Array(keys))
    else { return 0 }
    var total: Int64 = 0
    for case let entry as URL in walker {
      let values = try? entry.resourceValues(forKeys: keys)
      total += Int64(values?.fileSize ?? 0)
    }
    return total
  }
}

/// Formats a byte count the way Finder does.
func formatBytes(_ bytes: Int64) -> String {
  let formatter = ByteCountFormatter()
  formatter.countStyle = .file
  formatter.allowedUnits = [.useMB, .useGB]
  return formatter.string(fromByteCount: bytes)
}
