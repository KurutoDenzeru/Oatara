package app

// Language and model catalog.
// Three model families cover the 20 version-1 languages. A language gets a
// dedicated model when one exists, and Whisper otherwise.

type Family string

const (
	FamilyParakeet         Family = "parakeet"
	FamilySenseVoice       Family = "sense_voice"
	FamilyWhisper          Family = "whisper"
	FamilyWhisperMedium    Family = "whisper_medium"
	FamilyCohereTranscribe Family = "cohere_transcribe"
	FamilyCohereNano       Family = "cohere_nano"
	FamilyCanaryFlash      Family = "canary_flash"
	FamilyWhisperTiny      Family = "whisper_tiny"
	FamilyWhisperBase      Family = "whisper_base"
	FamilyWhisperLarge     Family = "whisper_large"
	FamilyWhisperTurbo     Family = "whisper_turbo"
	FamilyDistilWhisper    Family = "distil_whisper"
	FamilyParakeetV2       Family = "parakeet_v2"
	FamilyMoonshineTiny    Family = "moonshine_tiny"
	FamilyQwen3Asr         Family = "qwen3_asr"
	FamilyParaformer       Family = "paraformer"
)

var allFamilies = []Family{
	FamilyParakeet,
	FamilySenseVoice,
	FamilyWhisper,
	FamilyWhisperMedium,
	FamilyCohereTranscribe,
	FamilyCohereNano,
	FamilyCanaryFlash,
	FamilyWhisperTiny,
	FamilyWhisperBase,
	FamilyWhisperLarge,
	FamilyWhisperTurbo,
	FamilyDistilWhisper,
	FamilyParakeetV2,
	FamilyMoonshineTiny,
	FamilyQwen3Asr,
	FamilyParaformer,
}

func AllFamilies() []Family {
	out := make([]Family, len(allFamilies))
	copy(out, allFamilies)
	return out
}

// FamilyFromName parses the JSON snake_case name. Unknown values fall back
// to Whisper, same as the settings loader default path.
func FamilyFromName(name string) (Family, bool) {
	for _, f := range allFamilies {
		if string(f) == name {
			return f, true
		}
	}
	return FamilyWhisper, false
}

func (f Family) ID() string {
	switch f {
	case FamilyParakeet:
		return "nemo-parakeet-tdt-0.6b-v3-int8"
	case FamilySenseVoice:
		return "sense-voice-zh-en-ja-ko-yue-2024-07-17"
	case FamilyWhisper:
		return "whisper-small"
	case FamilyWhisperMedium:
		return "whisper-medium"
	case FamilyCohereTranscribe:
		return "cohere-transcribe-14-lang-int8-2026-04-01"
	case FamilyCohereNano:
		return "cohere-transcribe-2.0-nano-int8"
	case FamilyCanaryFlash:
		return "nemo-canary-180m-flash-en-es-de-fr-int8"
	case FamilyWhisperTiny:
		return "whisper-tiny"
	case FamilyWhisperBase:
		return "whisper-base"
	case FamilyWhisperLarge:
		return "whisper-large-v3"
	case FamilyWhisperTurbo:
		return "whisper-turbo"
	case FamilyDistilWhisper:
		return "whisper-distil-large-v3"
	case FamilyParakeetV2:
		return "nemo-parakeet-tdt-0.6b-v2-int8"
	case FamilyMoonshineTiny:
		return "moonshine-tiny-en-int8"
	case FamilyQwen3Asr:
		return "qwen3-asr-0.6B-int8-2026-03-25"
	case FamilyParaformer:
		return "paraformer-en-2024-03-09"
	}
	return string(f)
}

func (f Family) Label() string {
	switch f {
	case FamilyParakeet:
		return "NVIDIA Parakeet v3"
	case FamilySenseVoice:
		return "SenseVoice"
	case FamilyWhisper:
		return "Whisper small"
	case FamilyWhisperMedium:
		return "Whisper medium"
	case FamilyCohereTranscribe:
		return "Cohere Transcribe"
	case FamilyCohereNano:
		return "Cohere Transcribe 2.0 Nano"
	case FamilyCanaryFlash:
		return "NVIDIA Canary 180M Flash"
	case FamilyWhisperTiny:
		return "Whisper tiny"
	case FamilyWhisperBase:
		return "Whisper base"
	case FamilyWhisperLarge:
		return "Whisper large v3"
	case FamilyWhisperTurbo:
		return "Whisper large turbo"
	case FamilyDistilWhisper:
		return "Distil-Whisper large v3"
	case FamilyParakeetV2:
		return "NVIDIA Parakeet v2"
	case FamilyMoonshineTiny:
		return "Moonshine tiny"
	case FamilyQwen3Asr:
		return "Qwen3-ASR 0.6B"
	case FamilyParaformer:
		return "FunASR Paraformer"
	}
	return string(f)
}

func (f Family) ArchiveURL() string {
	prefix := "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-"
	suffix := ".tar.bz2"
	switch f {
	case FamilyParakeet:
		return prefix + "nemo-parakeet-tdt-0.6b-v3-int8" + suffix
	case FamilySenseVoice:
		return prefix + "sense-voice-zh-en-ja-ko-yue-2024-07-17" + suffix
	case FamilyWhisper:
		return prefix + "whisper-small" + suffix
	case FamilyWhisperMedium:
		return prefix + "whisper-medium" + suffix
	case FamilyCohereTranscribe:
		return prefix + "cohere-transcribe-14-lang-int8-2026-04-01" + suffix
	case FamilyCohereNano:
		return prefix + "cohere-transcribe-2.0-nano-int8" + suffix
	case FamilyCanaryFlash:
		return prefix + "nemo-canary-180m-flash-en-es-de-fr-int8" + suffix
	case FamilyWhisperTiny:
		return prefix + "whisper-tiny" + suffix
	case FamilyWhisperBase:
		return prefix + "whisper-base" + suffix
	case FamilyWhisperLarge:
		return prefix + "whisper-large-v3" + suffix
	case FamilyWhisperTurbo:
		return prefix + "whisper-turbo" + suffix
	case FamilyDistilWhisper:
		return prefix + "whisper-distil-large-v3" + suffix
	case FamilyParakeetV2:
		return prefix + "nemo-parakeet-tdt-0.6b-v2-int8" + suffix
	case FamilyMoonshineTiny:
		return prefix + "moonshine-tiny-en-int8" + suffix
	case FamilyQwen3Asr:
		return prefix + "qwen3-asr-0.6B-int8-2026-03-25" + suffix
	}
	return prefix + f.ID() + suffix
}

// ArchiveSHA256 is the pinned SHA-256 of the release archive. Empty means
// unpinned: the hash still computes, but no value gates the install yet.
func (f Family) ArchiveSHA256() string {
	return ""
}

// ArchiveSize is the approximate size of the release archive.
func (f Family) ArchiveSize() uint64 {
	const mb = 1024 * 1024
	switch f {
	case FamilyParakeet:
		return 465 * mb
	case FamilySenseVoice:
		return 999 * mb
	case FamilyWhisper:
		return 610 * mb
	case FamilyWhisperMedium:
		return 1842 * mb
	case FamilyCohereTranscribe:
		return 1621 * mb
	case FamilyCohereNano:
		return 492 * mb
	case FamilyCanaryFlash:
		return 147 * mb
	case FamilyWhisperTiny:
		return 111 * mb
	case FamilyWhisperBase:
		return 198 * mb
	case FamilyWhisperLarge:
		return 1019 * mb
	case FamilyWhisperTurbo:
		return 538 * mb
	case FamilyDistilWhisper:
		return 505 * mb
	case FamilyParakeetV2:
		return 460 * mb
	case FamilyMoonshineTiny:
		return 103 * mb
	case FamilyQwen3Asr:
		return 838 * mb
	case FamilyParaformer:
		return 975 * mb
	}
	return 0
}

// Engine names the weight format the family installs from.
func (f Family) Engine() string {
	if isWhisperFamily(f) {
		return "GGML"
	}
	return "ONNX"
}

func (f Family) License() string {
	switch f {
	case FamilyParakeet, FamilyParakeetV2:
		return "CC-BY-4.0 (NVIDIA Parakeet)"
	case FamilySenseVoice:
		return "Apache-2.0 (FunAudioLLM)"
	case FamilyCohereTranscribe, FamilyCohereNano:
		return "Apache-2.0 (CohereLabs)"
	case FamilyCanaryFlash:
		return "CC-BY-4.0 (NVIDIA Canary)"
	case FamilyMoonshineTiny:
		return "MIT (Useful Sensors Moonshine)"
	case FamilyQwen3Asr:
		return "Apache-2.0 (Qwen)"
	case FamilyParaformer:
		return "Apache-2.0 (FunASR)"
	default:
		return "MIT (OpenAI Whisper)"
	}
}

type Quality string

const (
	QualityHigh   Quality = "high"
	QualityMedium Quality = "medium"
)

type Language struct {
	Code        string  `json:"code"`
	Label       string  `json:"label"`
	NativeLabel string  `json:"nativeLabel"`
	Family      Family  `json:"family"`
	Quality     Quality `json:"quality"`
}

// LanguagesV1 is the 20 version-1 languages.
var LanguagesV1 = []Language{
	{Code: "en", Label: "English", NativeLabel: "English", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "es", Label: "Spanish", NativeLabel: "Espanol", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "fr", Label: "French", NativeLabel: "Francais", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "de", Label: "German", NativeLabel: "Deutsch", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "pt", Label: "Portuguese", NativeLabel: "Portugues", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "it", Label: "Italian", NativeLabel: "Italiano", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "nl", Label: "Dutch", NativeLabel: "Nederlands", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "ru", Label: "Russian", NativeLabel: "Russkiy", Family: FamilyParakeet, Quality: QualityHigh},
	{Code: "zh", Label: "Mandarin Chinese", NativeLabel: "Putonghua", Family: FamilySenseVoice, Quality: QualityHigh},
	{Code: "yue", Label: "Cantonese", NativeLabel: "Jyutping", Family: FamilySenseVoice, Quality: QualityHigh},
	{Code: "ja", Label: "Japanese", NativeLabel: "Nihongo", Family: FamilySenseVoice, Quality: QualityHigh},
	{Code: "ko", Label: "Korean", NativeLabel: "Hangugeo", Family: FamilySenseVoice, Quality: QualityHigh},
	{Code: "th", Label: "Thai", NativeLabel: "Phasa Thai", Family: FamilyWhisper, Quality: QualityMedium},
	{Code: "hi", Label: "Hindi", NativeLabel: "Hindi", Family: FamilyWhisper, Quality: QualityMedium},
	{Code: "fil", Label: "Filipino", NativeLabel: "Filipino", Family: FamilyWhisper, Quality: QualityMedium},
	{Code: "ar", Label: "Arabic", NativeLabel: "Arabiyya", Family: FamilyWhisper, Quality: QualityMedium},
	{Code: "vi", Label: "Vietnamese", NativeLabel: "Tieng Viet", Family: FamilyWhisper, Quality: QualityMedium},
	{Code: "id", Label: "Indonesian", NativeLabel: "Bahasa Indonesia", Family: FamilyWhisper, Quality: QualityMedium},
	{Code: "bn", Label: "Bengali", NativeLabel: "Bangla", Family: FamilyWhisper, Quality: QualityMedium},
	{Code: "tr", Label: "Turkish", NativeLabel: "Turkce", Family: FamilyWhisper, Quality: QualityMedium},
}

// Auto asks Whisper to detect the language.
const AutoLanguage = "auto"

func LanguageFor(code string) (Language, bool) {
	for _, lang := range LanguagesV1 {
		if lang.Code == code {
			return lang, true
		}
	}
	return Language{}, false
}

// FamilyFor returns the model family for a meeting language, or the family
// the user forced.
func FamilyFor(code string, override *Family) Family {
	if override != nil {
		return *override
	}
	if code == AutoLanguage {
		return FamilyWhisper
	}
	if lang, ok := LanguageFor(code); ok {
		return lang.Family
	}
	return FamilyWhisper
}

var CohereLangs = []string{"en", "es", "de", "fr", "it", "pt", "nl", "zh", "ja", "ko", "ar", "vi", "el", "pl"}
var CanaryLangs = []string{"en", "es", "de", "fr"}
var QwenLangs = []string{"en", "es", "fr", "de", "pt", "it", "nl", "zh", "yue", "ja", "ko", "ar", "vi", "id", "ru", "th", "tr", "hi", "fil"}

func containsCode(list []string, code string) bool {
	for _, c := range list {
		if c == code {
			return true
		}
	}
	return false
}

func isWhisperFamily(f Family) bool {
	switch f {
	case FamilyWhisper, FamilyWhisperMedium, FamilyWhisperTiny, FamilyWhisperBase,
		FamilyWhisperLarge, FamilyWhisperTurbo, FamilyDistilWhisper:
		return true
	}
	return false
}

// Supports reports whether a family can transcribe this language. Whisper
// covers every language; the others only their own set.
func Supports(family Family, code string) bool {
	if isWhisperFamily(family) {
		return true
	}
	if code == AutoLanguage {
		return true
	}
	switch family {
	case FamilyCohereTranscribe, FamilyCohereNano:
		return containsCode(CohereLangs, code)
	case FamilyCanaryFlash:
		return containsCode(CanaryLangs, code)
	case FamilyParakeetV2:
		lang, ok := LanguageFor(code)
		return ok && lang.Family == FamilyParakeet
	case FamilyMoonshineTiny:
		return code == "en"
	case FamilyQwen3Asr:
		return containsCode(QwenLangs, code)
	case FamilyParaformer:
		return code == "en"
	}
	lang, ok := LanguageFor(code)
	return ok && lang.Family == family
}

// WhisperLanguage is the value handed to sherpa-onnx's whisper config.
// Empty means auto-detect.
func WhisperLanguage(code string) string {
	if code == AutoLanguage {
		return ""
	}
	return code
}

func SenseVoiceLanguage(code string) string {
	switch code {
	case "zh", "yue", "ja", "ko", "en":
		return code
	}
	return "auto"
}

func CohereLanguage(code string) string {
	if containsCode(CohereLangs, code) {
		return code
	}
	return "en"
}

func CanaryLanguage(code string) string {
	if containsCode(CanaryLangs, code) {
		return code
	}
	return "en"
}

type FamilyStatus struct {
	ID                string             `json:"id"`
	Family            Family             `json:"family"`
	Label             string             `json:"label"`
	InstalledLabel    string             `json:"installedLabel,omitempty"`
	License           string             `json:"license"`
	Installed         bool               `json:"installed"`
	SizeBytes         uint64             `json:"sizeBytes"`
	DiskBytes         uint64             `json:"diskBytes"`
	Languages         []string           `json:"languages"`
	Engine            string             `json:"engine"`
	Description       string             `json:"description,omitempty"`
	Streaming         bool               `json:"streaming,omitempty"`
	BenchmarkAccuracy map[string]float64 `json:"benchmarkAccuracy,omitempty"`
	BenchmarkSeconds  map[string]float64 `json:"benchmarkSeconds,omitempty"`
}

// FamilyStatuses probes each family for install state and disk usage.
func FamilyStatuses(probe func(Family) (bool, uint64)) []FamilyStatus {
	out := []FamilyStatus{}
	for _, family := range allFamilies {
		installed, diskBytes := probe(family)
		langs := []string{}
		for _, lang := range LanguagesV1 {
			if lang.Family == family {
				langs = append(langs, lang.Code)
			}
		}
		status := FamilyStatus{
			ID:        family.ID(),
			Family:    family,
			Label:     family.Label(),
			License:   family.License(),
			Installed: installed,
			SizeBytes: family.ArchiveSize(),
			DiskBytes: diskBytes,
			Languages: langs,
			Engine:    family.Engine(),
		}
		if catalog, ok := catalogForFamily(family); ok {
			status.Description = catalog.Description
			status.Streaming = catalog.SupportsStreaming
			status.BenchmarkAccuracy = catalogAccuracyMap(catalog)
			status.BenchmarkSeconds = catalogSecondsMap(catalog)
		}
		out = append(out, status)
	}
	return out
}
