package app

// Generic market layout detection.
//
// Curated families resolve by fixed role words. Downloaded Hub repos
// vary, so the market path detects the engine from the file layout plus
// repo-name hints and records it on ModelFiles.Engine. One detector covers
// sherpa-onnx transducer, encoder/decoder, single-model CTC, Paraformer,
// SenseVoice, Moonshine, and Qwen3 layouts. Safetensors and PyTorch repos
// use the Transformers sidecar, GGUF uses transcribe.cpp, NeMo archives and
// checkpoints use nemo_toolkit, MLX uses mlx-audio, CTranslate2 uses
// faster-whisper, and generic ONNX/OpenVINO exports use Optimum.
// CoreML, TorchScript, TFLite, QNN, NCNN, MNN, PaddlePaddle, TensorRT,
// remote API repos, and diarization-only repos stay files-only.

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	sherpa_onnx "github.com/k2-fsa/sherpa-onnx-go/v2/sherpa_onnx"
)

// scanModelDir lists ONNX and text files in dir and one level below.
// The tokenizer folder stays out: its text files are not model tokens.
func scanModelDir(dir string) (onnx, texts []string, err error) {
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return nil, nil, fmt.Errorf("Model not installed: %s", dir)
	}
	collect := func(folder string) error {
		entries, err := os.ReadDir(folder)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			path := filepath.Join(folder, entry.Name())
			switch strings.ToLower(filepath.Ext(entry.Name())) {
			case ".onnx":
				onnx = append(onnx, path)
			case ".txt":
				texts = append(texts, path)
			}
		}
		return nil
	}
	if err := collect(dir); err != nil {
		return nil, nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, nil, err
	}
	for _, entry := range entries {
		if !entry.IsDir() || strings.EqualFold(entry.Name(), "tokenizer") {
			continue
		}
		if err := collect(filepath.Join(dir, entry.Name())); err != nil {
			return nil, nil, err
		}
	}
	sort.Strings(onnx)
	sort.Strings(texts)
	return onnx, texts, nil
}

func pickTokens(texts []string) string {
	for _, p := range texts {
		if strings.Contains(strings.ToLower(filepath.Base(p)), "tokens") {
			return p
		}
	}
	if len(texts) > 0 {
		return texts[0]
	}
	return ""
}

// ResolveMarketFiles detects the engine for one downloaded market repo
// at dir (<models>/market/<author>/<name> layout or any model folder).
func hasTransformersRepo(dir string) bool {
	if _, err := os.Stat(filepath.Join(dir, "config.json")); err != nil {
		return false
	}
	check := func(folder string) bool {
		entries, err := os.ReadDir(folder)
		if err != nil {
			return false
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			if transformersWeightName(strings.ToLower(entry.Name())) {
				return true
			}
		}
		return false
	}
	if check(dir) {
		return true
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.IsDir() && !strings.EqualFold(entry.Name(), "tokenizer") {
			if check(filepath.Join(dir, entry.Name())) {
				return true
			}
		}
	}
	return false
}

func findGGUFFile(dir string) string {
	check := func(folder string) string {
		entries, err := os.ReadDir(folder)
		if err != nil {
			return ""
		}
		for _, entry := range entries {
			if !entry.IsDir() && ggufModelName(strings.ToLower(entry.Name())) {
				return filepath.Join(folder, entry.Name())
			}
		}
		return ""
	}
	if path := check(dir); path != "" {
		return path
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	for _, entry := range entries {
		if entry.IsDir() && !strings.EqualFold(entry.Name(), "tokenizer") {
			if path := check(filepath.Join(dir, entry.Name())); path != "" {
				return path
			}
		}
	}
	return ""
}

func modelFileNames(dir string) []string {
	names := []string{}
	collect := func(folder string) {
		entries, err := os.ReadDir(folder)
		if err != nil {
			return
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				names = append(names, entry.Name())
			}
		}
	}
	collect(dir)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return names
	}
	for _, entry := range entries {
		if entry.IsDir() && !strings.EqualFold(entry.Name(), "tokenizer") {
			collect(filepath.Join(dir, entry.Name()))
		}
	}
	return names
}

func findNemoFile(dir string) string {
	check := func(folder string) string {
		entries, err := os.ReadDir(folder)
		if err != nil {
			return ""
		}
		for _, entry := range entries {
			if !entry.IsDir() && nemoModelName(strings.ToLower(entry.Name())) {
				return filepath.Join(folder, entry.Name())
			}
		}
		return ""
	}
	if found := check(dir); found != "" {
		return found
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	for _, entry := range entries {
		if entry.IsDir() && !strings.EqualFold(entry.Name(), "tokenizer") {
			if found := check(filepath.Join(dir, entry.Name())); found != "" {
				return found
			}
		}
	}
	return ""
}

func hasCTranslate2Repo(dir string) bool {
	if !fileExists(filepath.Join(dir, "model.bin")) {
		return false
	}
	for _, name := range []string{"config.json", "tokenizer.json", "vocabulary.txt", "vocabulary.json"} {
		if fileExists(filepath.Join(dir, name)) {
			return true
		}
	}
	return false
}

func hasOpenVINORepo(dir string) bool {
	hasXML, hasBIN := false, false
	for _, name := range modelFileNames(dir) {
		switch strings.ToLower(filepath.Ext(name)) {
		case ".xml":
			hasXML = true
		case ".bin":
			hasBIN = true
		}
	}
	return hasXML && hasBIN
}

func ResolveMarketFiles(dir string) (ModelFiles, error) {
	onnx, texts, err := scanModelDir(dir)
	if err != nil {
		return ModelFiles{}, err
	}
	hint := strings.ToLower(filepath.Base(filepath.Dir(dir)) + "/" + filepath.Base(dir))
	if len(onnx) == 0 {
		if findNemoFile(dir) != "" {
			return ModelFiles{Dir: dir, Engine: "nemo"}, nil
		}
		if hasCTranslate2Repo(dir) {
			return ModelFiles{Dir: dir, Engine: "ctranslate2"}, nil
		}
		if hasTransformersRepo(dir) {
			if strings.Contains(hint, "mlx") {
				return ModelFiles{Dir: dir, Engine: "mlx"}, nil
			}
			return ModelFiles{Dir: dir, Engine: "transformers"}, nil
		}
		if findGGUFFile(dir) != "" {
			return ModelFiles{Dir: dir, Engine: "gguf"}, nil
		}
		if hasOpenVINORepo(dir) {
			if fileExists(filepath.Join(dir, "config.json")) {
				return ModelFiles{Dir: dir, Engine: "openvino"}, nil
			}
			return ModelFiles{}, fmt.Errorf("Model folder %s lacks an OpenVINO config", dir)
		}
		return ModelFiles{}, fmt.Errorf("Model folder %s has no supported engine", dir)
	}
	if files, err := resolveSherpaMarketFiles(dir, onnx, texts, hint); err == nil {
		return files, nil
	}
	if hasOpenVINORepo(dir) && fileExists(filepath.Join(dir, "config.json")) {
		return ModelFiles{Dir: dir, Engine: "openvino"}, nil
	}
	if fileExists(filepath.Join(dir, "config.json")) {
		return ModelFiles{Dir: dir, Engine: "onnx_generic"}, nil
	}
	return ModelFiles{}, fmt.Errorf("Model folder %s has no sherpa-onnx layout", dir)
}

func resolveSherpaMarketFiles(dir string, onnx, texts []string, hint string) (ModelFiles, error) {
	has := func(needle string) bool {
		for _, p := range onnx {
			if strings.Contains(strings.ToLower(filepath.Base(p)), needle) {
				return true
			}
		}
		return false
	}
	byRole := func(role string) string {
		for _, p := range onnx {
			if strings.Contains(strings.ToLower(filepath.Base(p)), role) {
				return p
			}
		}
		return ""
	}
	byStartsWith := func(prefix string) string {
		for _, p := range onnx {
			if strings.HasPrefix(strings.ToLower(filepath.Base(p)), prefix) {
				return p
			}
		}
		return ""
	}
	single := func() string {
		if model := byRole("model"); model != "" {
			return model
		}
		if len(onnx) == 1 {
			return onnx[0]
		}
		return ""
	}

	files := ModelFiles{Tokens: pickTokens(texts)}
	if _, err := os.Stat(filepath.Join(dir, "tokenizer")); err == nil {
		files.Tokenizer = filepath.Join(dir, "tokenizer")
	}

	// Moonshine first: its decoder file names also match generic roles.
	if moon := byStartsWith("encode"); moon != "" && byStartsWith("uncached") != "" && byRole("preprocess") != "" {
		files.Encoder = moon
		files.Decoder = byStartsWith("uncached")
		files.Preprocessor = byRole("preprocess")
		files.CachedDecoder = byStartsWith("cached")
		files.Engine = "moonshine"
		return files, nil
	}
	if byRole("conv_frontend") != "" {
		files.Encoder = byRole("encoder")
		files.Decoder = byRole("decoder")
		files.ConvFrontend = byRole("conv_frontend")
		if files.Tokenizer == "" {
			return ModelFiles{}, fmt.Errorf("Model folder %s lacks Qwen3-ASR tokenizer", dir)
		}
		files.Tokens = ""
		files.Engine = "qwen3"
		return files, nil
	}
	if has("encoder") && has("decoder") {
		files.Encoder = byRole("encoder")
		files.Decoder = byRole("decoder")
		switch {
		case strings.Contains(hint, "firered") || strings.Contains(hint, "fire-red"):
			files.Engine = "firered"
		case has("joiner") || has("joint"):
			files.Joiner = byRole("joiner")
			if files.Joiner == "" {
				files.Joiner = byRole("joint")
			}
			files.Engine = "transducer"
			if strings.Contains(hint, "parakeet") || strings.Contains(hint, "nemo") {
				files.Engine = "nemo_transducer"
			}
		case strings.Contains(hint, "canary"):
			files.Engine = "canary"
		case strings.Contains(hint, "cohere"):
			files.Engine = "cohere"
		default:
			files.Engine = "whisper"
		}
		if files.Tokens == "" {
			return ModelFiles{}, fmt.Errorf("Model folder %s has no tokens file", dir)
		}
		return files, nil
	}
	if model := single(); model != "" {
		files.Single = model
		switch {
		case strings.Contains(hint, "paraformer"):
			files.Engine = "paraformer"
		case strings.Contains(hint, "sensevoice"), strings.Contains(hint, "sense-voice"), strings.Contains(hint, "sense_voice"):
			files.Engine = "sensevoice"
		case strings.Contains(hint, "zipformer"):
			files.Engine = "zipformer_ctc"
		case strings.Contains(hint, "wenet"):
			files.Engine = "wenet_ctc"
		case strings.Contains(hint, "dolphin"):
			files.Engine = "dolphin"
		case strings.Contains(hint, "omnilingual"):
			files.Engine = "omnilingual"
		case strings.Contains(hint, "medasr"), strings.Contains(hint, "mediasr"):
			files.Engine = "medasr"
		case strings.Contains(hint, "firered"), strings.Contains(hint, "fire-red"):
			files.Engine = "firered_ctc"
		case strings.Contains(hint, "nemo"):
			files.Engine = "nemo_ctc"
		case strings.Contains(hint, "wav2vec2"), strings.Contains(hint, "w2vbert"), strings.Contains(hint, "w2v-bert"):
			files.Engine = "w2vbert_ctc"
		default:
			return ModelFiles{}, fmt.Errorf("Model folder %s has an unknown single-model ONNX layout", dir)
		}
		if files.Tokens == "" {
			return ModelFiles{}, fmt.Errorf("Model folder %s has no tokens file", dir)
		}
		return files, nil
	}
	return ModelFiles{}, fmt.Errorf("Model folder %s has no sherpa-onnx layout", dir)
}

// applyEngineConfig fills the sherpa config for a detected market engine.
func applyEngineConfig(config *sherpa_onnx.OfflineRecognizerConfig, files ModelFiles, language string) {
	switch files.Engine {
	case "transducer":
		config.ModelConfig.Transducer.Encoder = files.Encoder
		config.ModelConfig.Transducer.Decoder = files.Decoder
		config.ModelConfig.Transducer.Joiner = files.Joiner
	case "nemo_transducer":
		config.ModelConfig.Transducer.Encoder = files.Encoder
		config.ModelConfig.Transducer.Decoder = files.Decoder
		config.ModelConfig.Transducer.Joiner = files.Joiner
		config.ModelConfig.ModelType = "nemo_transducer"
	case "whisper":
		config.ModelConfig.Whisper.Encoder = files.Encoder
		config.ModelConfig.Whisper.Decoder = files.Decoder
		config.ModelConfig.Whisper.Language = WhisperLanguage(language)
		config.ModelConfig.Whisper.Task = "transcribe"
		config.ModelConfig.Whisper.EnableTokenTimestamps = 1
	case "cohere":
		config.ModelConfig.CohereTranscribe.Encoder = files.Encoder
		config.ModelConfig.CohereTranscribe.Decoder = files.Decoder
		config.ModelConfig.CohereTranscribe.Language = CohereLanguage(language)
		config.ModelConfig.CohereTranscribe.UsePunct = 1
		config.ModelConfig.CohereTranscribe.UseInverseTextNormalization = 1
	case "canary":
		config.ModelConfig.Canary.Encoder = files.Encoder
		config.ModelConfig.Canary.Decoder = files.Decoder
		config.ModelConfig.Canary.SrcLang = CanaryLanguage(language)
		config.ModelConfig.Canary.TgtLang = "en"
		config.ModelConfig.Canary.UsePnc = 1
	case "firered":
		config.ModelConfig.FireRedAsr.Encoder = files.Encoder
		config.ModelConfig.FireRedAsr.Decoder = files.Decoder
	case "moonshine":
		config.ModelConfig.Moonshine.Preprocessor = files.Preprocessor
		config.ModelConfig.Moonshine.Encoder = files.Encoder
		config.ModelConfig.Moonshine.UncachedDecoder = files.Decoder
		config.ModelConfig.Moonshine.CachedDecoder = files.CachedDecoder
	case "qwen3":
		config.ModelConfig.Tokens = ""
		config.ModelConfig.Qwen3ASR.ConvFrontend = files.ConvFrontend
		config.ModelConfig.Qwen3ASR.Encoder = files.Encoder
		config.ModelConfig.Qwen3ASR.Decoder = files.Decoder
		config.ModelConfig.Qwen3ASR.Tokenizer = files.Tokenizer
	case "paraformer":
		config.ModelConfig.Paraformer.Model = files.Single
	case "sensevoice":
		config.ModelConfig.SenseVoice.Model = files.Single
		config.ModelConfig.SenseVoice.Language = SenseVoiceLanguage(language)
		config.ModelConfig.SenseVoice.UseInverseTextNormalization = 1
	case "nemo_ctc":
		config.ModelConfig.NemoCTC.Model = files.Single
	case "zipformer_ctc":
		config.ModelConfig.ZipformerCtc.Model = files.Single
	case "wenet_ctc":
		config.ModelConfig.WenetCtc.Model = files.Single
	case "dolphin":
		config.ModelConfig.Dolphin.Model = files.Single
	case "omnilingual":
		config.ModelConfig.Omnilingual.Model = files.Single
	case "medasr":
		config.ModelConfig.MedAsr.Model = files.Single
	case "firered_ctc":
		config.ModelConfig.FireRedAsrCtc.Model = files.Single
	case "w2vbert_ctc":
		config.ModelConfig.W2vBertCtc.Model = files.Single
	}
}
