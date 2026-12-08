/**
 * The language and model catalog.
 *
 * Three model families cover the version-1 languages. A language gets a
 * dedicated model when one exists, and Whisper otherwise. Each archive is the
 * official sherpa-onnx release asset.
 */

export type Family = "parakeet" | "sense_voice" | "whisper" | "whisper_medium"

export type Language = {
  code: string
  label: string
  nativeLabel: string
  family: Family
  quality: "high" | "medium"
}

export type ModelInfo = {
  id: string
  family: Family
  label: string
  license: string
  archiveUrl: string
  sizeBytes: number
  languages: string[]
}

/** `auto` asks Whisper to detect the language. Every other code is explicit. */
export const AUTO = "auto"

const MODELS: Record<Family, Omit<ModelInfo, "languages">> = {
  parakeet: {
    id: "nemo-parakeet-tdt-0.6b-v3-int8",
    family: "parakeet",
    label: "NVIDIA Parakeet v3",
    license: "CC-BY-4.0 (NVIDIA Parakeet)",
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/" +
      "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2",
    sizeBytes: 645 * 1024 * 1024,
  },
  sense_voice: {
    id: "sense-voice-zh-en-ja-ko-yue-2024-07-17",
    family: "sense_voice",
    label: "SenseVoice",
    license: "Apache-2.0 (FunAudioLLM)",
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/" +
      "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2",
    sizeBytes: 255 * 1024 * 1024,
  },
  whisper: {
    id: "whisper-small",
    family: "whisper",
    label: "Whisper small",
    license: "MIT (OpenAI Whisper)",
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/" +
      "sherpa-onnx-whisper-small.tar.bz2",
    sizeBytes: 500 * 1024 * 1024,
  },
  whisper_medium: {
    id: "whisper-medium",
    family: "whisper_medium",
    label: "Whisper medium",
    license: "MIT (OpenAI Whisper)",
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/" +
      "sherpa-onnx-whisper-medium.tar.bz2",
    sizeBytes: 1_550 * 1024 * 1024,
  },
}

/** The version-1 languages. */
export const LANGUAGES: Language[] = [
  {
    code: "en",
    label: "English",
    nativeLabel: "English",
    family: "parakeet",
    quality: "high",
  },
  {
    code: "es",
    label: "Spanish",
    nativeLabel: "Espanol",
    family: "parakeet",
    quality: "high",
  },
  {
    code: "fr",
    label: "French",
    nativeLabel: "Francais",
    family: "parakeet",
    quality: "high",
  },
  {
    code: "de",
    label: "German",
    nativeLabel: "Deutsch",
    family: "parakeet",
    quality: "high",
  },
  {
    code: "pt",
    label: "Portuguese",
    nativeLabel: "Portugues",
    family: "parakeet",
    quality: "high",
  },
  {
    code: "it",
    label: "Italian",
    nativeLabel: "Italiano",
    family: "parakeet",
    quality: "high",
  },
  {
    code: "nl",
    label: "Dutch",
    nativeLabel: "Nederlands",
    family: "parakeet",
    quality: "high",
  },
  {
    code: "zh",
    label: "Chinese",
    nativeLabel: "Chinese",
    family: "sense_voice",
    quality: "high",
  },
  {
    code: "yue",
    label: "Cantonese",
    nativeLabel: "Cantonese",
    family: "sense_voice",
    quality: "high",
  },
  {
    code: "ja",
    label: "Japanese",
    nativeLabel: "Japanese",
    family: "sense_voice",
    quality: "high",
  },
  {
    code: "ko",
    label: "Korean",
    nativeLabel: "Korean",
    family: "sense_voice",
    quality: "high",
  },
  {
    code: "ru",
    label: "Russian",
    nativeLabel: "Russian",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "th",
    label: "Thai",
    nativeLabel: "Thai",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "hi",
    label: "Hindi",
    nativeLabel: "Hindi",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "fil",
    label: "Filipino",
    nativeLabel: "Filipino",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "ar",
    label: "Arabic",
    nativeLabel: "Arabic",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "vi",
    label: "Vietnamese",
    nativeLabel: "Vietnamese",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "id",
    label: "Indonesian",
    nativeLabel: "Indonesian",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "bn",
    label: "Bengali",
    nativeLabel: "Bengali",
    family: "whisper",
    quality: "medium",
  },
  {
    code: "tr",
    label: "Turkish",
    nativeLabel: "Turkce",
    family: "whisper",
    quality: "medium",
  },
]

export function language(code: string): Language | undefined {
  return LANGUAGES.find((entry) => entry.code === code)
}

/** The model family for a meeting language, or the family the user forced. */
export function familyFor(code: string, forced?: Family): Family {
  if (forced !== undefined) {
    return forced
  }
  if (code === AUTO) {
    return "whisper"
  }
  return language(code)?.family ?? "whisper"
}

/** Whether a family can transcribe this language. */
export function supports(family: Family, code: string): boolean {
  if (family === "whisper" || family === "whisper_medium") {
    return true
  }
  if (code === AUTO) {
    return true
  }
  return language(code)?.family === family
}

/** The value handed to sherpa-onnx's Whisper config. */
export function whisperLanguage(code: string): string | null {
  return code === AUTO ? null : code
}

/** The value handed to sherpa-onnx's SenseVoice config. */
export function senseVoiceLanguage(code: string): string {
  if (["zh", "yue", "ja", "ko", "en"].includes(code)) {
    return code
  }
  return "auto"
}

/** Every model with the languages it covers. */
export function models(): ModelInfo[] {
  return (Object.keys(MODELS) as Family[]).map((family) => ({
    ...MODELS[family],
    languages: LANGUAGES.filter((entry) => entry.family === family).map(
      (entry) => entry.code
    ),
  }))
}

/** The model of one family. */
export function model(family: Family): ModelInfo {
  return {
    ...MODELS[family],
    languages: LANGUAGES.filter((entry) => entry.family === family).map(
      (entry) => entry.code
    ),
  }
}
