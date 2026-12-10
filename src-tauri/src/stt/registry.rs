//! Language and model catalog.
//!
//! Three model families cover the 20 version-1 languages. A language gets a
//! dedicated model when one exists, and Whisper otherwise, per the project plan.
//! Each archive is the official sherpa-onnx release asset.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Family {
    Parakeet,
    SenseVoice,
    /// Faster Whisper. Default for the languages without a dedicated model.
    Whisper,
    /// Slower Whisper with better accuracy on the same languages.
    WhisperMedium,
    /// Cohere Transcribe. Needs an explicit language per meeting.
    CohereTranscribe,
    /// NVIDIA Canary 180M Flash for en, es, de, and fr.
    CanaryFlash,
    /// Fastest Whisper. Same languages as Whisper small.
    WhisperTiny,
    /// Whisper base.
    WhisperBase,
    /// Whisper large v3. Slowest and most accurate Whisper.
    WhisperLarge,
    /// Whisper large v3 turbo. Large accuracy at a smaller cost.
    WhisperTurbo,
    /// Distilled Whisper large v3.
    DistilWhisper,
    /// Parakeet TDT 0.6B version 2.
    ParakeetV2,
    /// Moonshine tiny, English only.
    MoonshineTiny,
    /// Qwen3-ASR 0.6B.
    Qwen3Asr,
}

impl Family {
    pub fn id(self) -> &'static str {
        match self {
            Family::Parakeet => "nemo-parakeet-tdt-0.6b-v3-int8",
            Family::SenseVoice => "sense-voice-zh-en-ja-ko-yue-2024-07-17",
            Family::Whisper => "whisper-small",
            Family::WhisperMedium => "whisper-medium",
            Family::CohereTranscribe => "cohere-transcribe-14-lang-int8-2026-04-01",
            Family::CanaryFlash => "nemo-canary-180m-flash-en-es-de-fr-int8",
            Family::WhisperTiny => "whisper-tiny",
            Family::WhisperBase => "whisper-base",
            Family::WhisperLarge => "whisper-large-v3",
            Family::WhisperTurbo => "whisper-turbo",
            Family::DistilWhisper => "whisper-distil-large-v3",
            Family::ParakeetV2 => "nemo-parakeet-tdt-0.6b-v2-int8",
            Family::MoonshineTiny => "moonshine-tiny-en-int8",
            Family::Qwen3Asr => "qwen3-asr-0.6B-int8-2026-03-25",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Family::Parakeet => "NVIDIA Parakeet v3",
            Family::SenseVoice => "SenseVoice",
            Family::Whisper => "Whisper small",
            Family::WhisperMedium => "Whisper medium",
            Family::CohereTranscribe => "Cohere Transcribe",
            Family::CanaryFlash => "NVIDIA Canary 180M Flash",
            Family::WhisperTiny => "Whisper tiny",
            Family::WhisperBase => "Whisper base",
            Family::WhisperLarge => "Whisper large v3",
            Family::WhisperTurbo => "Whisper large turbo",
            Family::DistilWhisper => "Distil-Whisper large v3",
            Family::ParakeetV2 => "NVIDIA Parakeet v2",
            Family::MoonshineTiny => "Moonshine tiny",
            Family::Qwen3Asr => "Qwen3-ASR 0.6B",
        }
    }

    pub fn archive_url(self) -> &'static str {
        match self {
            Family::Parakeet => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2",
            Family::SenseVoice => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2",
            Family::Whisper => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-small.tar.bz2",
            Family::WhisperMedium => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-medium.tar.bz2",
            Family::CohereTranscribe => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01.tar.bz2",
            Family::CanaryFlash => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8.tar.bz2",
            Family::WhisperTiny => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-tiny.tar.bz2",
            Family::WhisperBase => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.tar.bz2",
            Family::WhisperLarge => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-large-v3.tar.bz2",
            Family::WhisperTurbo => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-turbo.tar.bz2",
            Family::DistilWhisper => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-distil-large-v3.tar.bz2",
            Family::ParakeetV2 => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
            Family::MoonshineTiny => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-moonshine-tiny-en-int8.tar.bz2",
            Family::Qwen3Asr => "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25.tar.bz2",
        }
    }
    /// Pinned SHA-256 of the release archive. Empty means unpinned: the
    /// hash still computes, but no value gates the install yet.
    pub fn archive_sha256(self) -> &'static str {
        match self {
            _ => "",
        }
    }

    /// Approximate size of the release archive. Exact usage is measured from
    /// the extracted folder once installed.
    pub fn archive_size(self) -> u64 {
        match self {
            Family::Parakeet => 465 * 1024 * 1024,
            Family::SenseVoice => 999 * 1024 * 1024,
            Family::Whisper => 610 * 1024 * 1024,
            Family::WhisperMedium => 1_842 * 1024 * 1024,
            Family::CohereTranscribe => 1_621 * 1024 * 1024,
            Family::CanaryFlash => 147 * 1024 * 1024,
            Family::WhisperTiny => 111 * 1024 * 1024,
            Family::WhisperBase => 198 * 1024 * 1024,
            Family::WhisperLarge => 1_019 * 1024 * 1024,
            Family::WhisperTurbo => 538 * 1024 * 1024,
            Family::DistilWhisper => 505 * 1024 * 1024,
            Family::ParakeetV2 => 460 * 1024 * 1024,
            Family::MoonshineTiny => 103 * 1024 * 1024,
            Family::Qwen3Asr => 838 * 1024 * 1024,
        }
    }

    pub fn license(self) -> &'static str {
        match self {
            Family::Parakeet => "CC-BY-4.0 (NVIDIA Parakeet)",
            Family::SenseVoice => "Apache-2.0 (FunAudioLLM)",
            Family::Whisper | Family::WhisperMedium => "MIT (OpenAI Whisper)",
            Family::CohereTranscribe => "Apache-2.0 (CohereLabs)",
            Family::CanaryFlash => "CC-BY-4.0 (NVIDIA Canary)",
            Family::WhisperTiny
            | Family::WhisperBase
            | Family::WhisperLarge
            | Family::WhisperTurbo
            | Family::DistilWhisper => "MIT (OpenAI Whisper)",
            Family::ParakeetV2 => "CC-BY-4.0 (NVIDIA Parakeet)",
            Family::MoonshineTiny => "MIT (Useful Sensors Moonshine)",
            Family::Qwen3Asr => "Apache-2.0 (Qwen)",
        }
    }

    pub fn all() -> &'static [Family] {
        &[
            Family::Parakeet,
            Family::SenseVoice,
            Family::Whisper,
            Family::WhisperMedium,
            Family::CohereTranscribe,
            Family::CanaryFlash,
            Family::WhisperTiny,
            Family::WhisperBase,
            Family::WhisperLarge,
            Family::WhisperTurbo,
            Family::DistilWhisper,
            Family::ParakeetV2,
            Family::MoonshineTiny,
            Family::Qwen3Asr,
        ]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Quality {
    High,
    Medium,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Language {
    pub code: &'static str,
    pub label: &'static str,
    pub native_label: &'static str,
    pub family: Family,
    pub quality: Quality,
}

/// The 20 version-1 languages.
pub const LANGUAGES: &[Language] = &[
    Language {
        code: "en",
        label: "English",
        native_label: "English",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "es",
        label: "Spanish",
        native_label: "Espanol",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "fr",
        label: "French",
        native_label: "Francais",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "de",
        label: "German",
        native_label: "Deutsch",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "pt",
        label: "Portuguese",
        native_label: "Portugues",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "it",
        label: "Italian",
        native_label: "Italiano",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "nl",
        label: "Dutch",
        native_label: "Nederlands",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "ru",
        label: "Russian",
        native_label: "Russkiy",
        family: Family::Parakeet,
        quality: Quality::High,
    },
    Language {
        code: "zh",
        label: "Mandarin Chinese",
        native_label: "Putonghua",
        family: Family::SenseVoice,
        quality: Quality::High,
    },
    Language {
        code: "yue",
        label: "Cantonese",
        native_label: "Jyutping",
        family: Family::SenseVoice,
        quality: Quality::High,
    },
    Language {
        code: "ja",
        label: "Japanese",
        native_label: "Nihongo",
        family: Family::SenseVoice,
        quality: Quality::High,
    },
    Language {
        code: "ko",
        label: "Korean",
        native_label: "Hangugeo",
        family: Family::SenseVoice,
        quality: Quality::High,
    },
    Language {
        code: "th",
        label: "Thai",
        native_label: "Phasa Thai",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
    Language {
        code: "hi",
        label: "Hindi",
        native_label: "Hindi",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
    Language {
        code: "fil",
        label: "Filipino",
        native_label: "Filipino",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
    Language {
        code: "ar",
        label: "Arabic",
        native_label: "Arabiyya",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
    Language {
        code: "vi",
        label: "Vietnamese",
        native_label: "Tieng Viet",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
    Language {
        code: "id",
        label: "Indonesian",
        native_label: "Bahasa Indonesia",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
    Language {
        code: "bn",
        label: "Bengali",
        native_label: "Bangla",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
    Language {
        code: "tr",
        label: "Turkish",
        native_label: "Turkce",
        family: Family::Whisper,
        quality: Quality::Medium,
    },
];

/// `auto` asks Whisper to detect the language. Every other code is explicit.
pub const AUTO: &str = "auto";

pub fn language(code: &str) -> Option<&'static Language> {
    LANGUAGES.iter().find(|language| language.code == code)
}

/// Model family for a meeting language, or the family the user forced.
pub fn family_for(code: &str, override_family: Option<Family>) -> Family {
    if let Some(family) = override_family {
        return family;
    }
    if code == AUTO {
        return Family::Whisper;
    }
    language(code)
        .map(|language| language.family)
        .unwrap_or(Family::Whisper)
}

/// Whether a family can transcribe this language. Whisper covers every
/// language; the others only their own set. `auto` is Whisper's job.
pub fn supports(family: Family, code: &str) -> bool {
    if matches!(
        family,
        Family::Whisper
            | Family::WhisperMedium
            | Family::WhisperTiny
            | Family::WhisperBase
            | Family::WhisperLarge
            | Family::WhisperTurbo
            | Family::DistilWhisper
    ) {
        return true;
    }
    if code == AUTO {
        return true;
    }
    match family {
        Family::CohereTranscribe => return COHERE_LANGS.contains(&code),
        Family::CanaryFlash => return CANARY_LANGS.contains(&code),
        Family::ParakeetV2 => {
            return language(code)
                .map(|language| language.family == Family::Parakeet)
                .unwrap_or(false)
        }
        Family::MoonshineTiny => return code == "en",
        Family::Qwen3Asr => return QWEN_LANGS.contains(&code),
        _ => {}
    }
    language(code)
        .map(|language| language.family == family)
        .unwrap_or(false)
}

/// Value handed to sherpa-onnx's whisper config. `None` means auto-detect.
pub fn whisper_language(code: &str) -> Option<String> {
    if code == AUTO {
        None
    } else {
        Some(code.to_string())
    }
}

/// Value handed to sherpa-onnx's SenseVoice config.
pub fn sense_voice_language(code: &str) -> String {
    match code {
        "zh" | "yue" | "ja" | "ko" | "en" => code.to_string(),
        _ => "auto".to_string(),
    }
}

/// Languages Cohere Transcribe accepts. It needs an explicit code.
pub const COHERE_LANGS: &[&str] = &[
    "en", "es", "de", "fr", "it", "pt", "nl", "zh", "ja", "ko", "ar", "vi", "el", "pl",
];

/// Languages the Canary 180M Flash sherpa-onnx release covers.
pub const CANARY_LANGS: &[&str] = &["en", "es", "de", "fr"];

/// Meeting languages Qwen3-ASR lists, from the sherpa-onnx model page.
pub const QWEN_LANGS: &[&str] = &[
    "en", "es", "fr", "de", "pt", "it", "nl", "zh", "yue", "ja", "ko", "ar", "vi", "id", "ru",
    "th", "tr", "hi", "fil",
];

/// Value handed to sherpa-onnx's Cohere Transcribe config.
pub fn cohere_language(code: &str) -> String {
    if COHERE_LANGS.contains(&code) {
        code.to_string()
    } else {
        "en".to_string()
    }
}

/// Source language handed to sherpa-onnx's Canary config.
pub fn canary_language(code: &str) -> String {
    if CANARY_LANGS.contains(&code) {
        code.to_string()
    } else {
        "en".to_string()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyStatus {
    pub id: String,
    pub family: Family,
    pub label: String,
    pub license: String,
    pub installed: bool,
    /// Approximate download size of the release archive.
    pub size_bytes: u64,
    /// Bytes on disk for an installed model, zero otherwise.
    pub disk_bytes: u64,
    pub languages: Vec<String>,
}

pub fn family_status(probe: &dyn Fn(Family) -> (bool, u64)) -> Vec<FamilyStatus> {
    Family::all()
        .iter()
        .map(|family| {
            let (installed, disk_bytes) = probe(*family);
            FamilyStatus {
                id: family.id().to_string(),
                family: *family,
                label: family.label().to_string(),
                license: family.license().to_string(),
                installed,
                size_bytes: family.archive_size(),
                disk_bytes,
                languages: LANGUAGES
                    .iter()
                    .filter(|language| language.family == *family)
                    .map(|language| language.code.to_string())
                    .collect(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn version_one_covers_twenty_languages() {
        assert_eq!(LANGUAGES.len(), 20);
    }

    #[test]
    fn plan_languages_are_all_present() {
        let expected = [
            "en", "es", "fr", "de", "pt", "it", "nl", "zh", "yue", "ja", "ko", "ru", "th", "hi",
            "fil", "ar", "vi", "id", "bn", "tr",
        ];
        for code in expected {
            assert!(language(code).is_some(), "missing {code}");
        }
    }

    #[test]
    fn codes_are_unique() {
        let unique: HashSet<_> = LANGUAGES.iter().map(|l| l.code).collect();
        assert_eq!(unique.len(), LANGUAGES.len());
    }

    #[test]
    fn every_language_maps_to_a_model_family() {
        for language in LANGUAGES {
            let family = family_for(language.code, None);
            assert_eq!(family, language.family);
            assert!(!family.archive_url().is_empty());
        }
    }

    #[test]
    fn auto_uses_whisper_and_reports_no_language() {
        assert_eq!(family_for(AUTO, None), Family::Whisper);
        assert_eq!(whisper_language(AUTO), None);
        assert_eq!(whisper_language("es").as_deref(), Some("es"));
    }

    #[test]
    fn override_wins() {
        assert_eq!(family_for("en", Some(Family::Whisper)), Family::Whisper);
    }

    #[test]
    fn unknown_language_falls_back_to_whisper() {
        assert_eq!(family_for("xx", None), Family::Whisper);
    }

    #[test]
    fn every_family_is_downloadable_and_licensed() {
        for family in Family::all() {
            assert!(!family.id().is_empty());
            assert!(family.archive_url().starts_with("https://"));
            assert!(!family.license().is_empty());
            assert!(family.archive_size() > 100 * 1024 * 1024);
        }
    }

    #[test]
    fn the_slow_whisper_never_runs_unless_chosen() {
        assert_eq!(family_for(AUTO, None), Family::Whisper);
        assert!(LANGUAGES
            .iter()
            .all(|language| language.family != Family::WhisperMedium));
        assert_eq!(
            family_for("th", Some(Family::WhisperMedium)),
            Family::WhisperMedium
        );
    }

    #[test]
    fn status_groups_languages_per_family() {
        let status = family_status(&|family| (true, family.archive_size()));
        let total: usize = status.iter().map(|s| s.languages.len()).sum();
        assert_eq!(total, 20);
    }
}

#[cfg(test)]
mod fallback_tests {
    use super::*;

    #[test]
    fn only_the_right_families_cover_a_language() {
        assert!(supports(Family::Whisper, "ja"));
        assert!(supports(Family::SenseVoice, "ja"));
        assert!(!supports(Family::Parakeet, "ja"));
        assert!(supports(Family::Parakeet, "en"));
        // Auto-detect leaves the choice open, so any installed model may try.
        assert!(supports(Family::Parakeet, AUTO));
    }
}
