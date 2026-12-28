package app

// Local custom speech models. A custom model can be a GGUF file, a GGML
// Whisper file, or a folder containing a supported engine layout.

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// CustomModel is one user-added local speech model.
type CustomModel struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Path      string `json:"path"`
	Kind      string `json:"kind"` // gguf, ggml, folder
	Engine    string `json:"engine"`
	SizeBytes uint64 `json:"sizeBytes"`
}

// InspectCustomModel validates a local file or folder and returns its metadata.
func InspectCustomModel(path string) (CustomModel, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return CustomModel{}, fmt.Errorf("Choose a model file or folder")
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return CustomModel{}, err
	}
	info, err := os.Stat(absolute)
	if err != nil {
		return CustomModel{}, fmt.Errorf("Model path is missing: %s", absolute)
	}
	model := CustomModel{
		ID:   newUUIDv4(),
		Name: filepath.Base(absolute),
		Path: absolute,
	}
	if info.IsDir() {
		if files, resolveErr := ResolveMarketFiles(absolute); resolveErr == nil {
			model.Kind = "folder"
			model.Engine = customEngineLabel(files.Engine)
			model.SizeBytes = DirSize(absolute)
			return model, nil
		}
		if ggml, ok := GgmlModelFile(absolute); ok {
			model.Kind = "ggml"
			model.Engine = "GGML"
			model.Path = ggml
			if fileInfo, statErr := os.Stat(ggml); statErr == nil {
				model.SizeBytes = uint64(fileInfo.Size())
			}
			return model, nil
		}
		return CustomModel{}, fmt.Errorf("No supported speech model found in %s", absolute)
	}
	ext := strings.ToLower(filepath.Ext(absolute))
	switch ext {
	case ".gguf":
		model.Kind = "gguf"
		model.Engine = "GGUF"
	case ".bin":
		if !strings.HasPrefix(strings.ToLower(filepath.Base(absolute)), "ggml") {
			return CustomModel{}, fmt.Errorf("Choose a GGML .bin file")
		}
		model.Kind = "ggml"
		model.Engine = "GGML"
	case ".nemo":
		model.Kind = "folder"
		model.Path = filepath.Dir(absolute)
		model.Engine = "NeMo"
	default:
		return CustomModel{}, fmt.Errorf("Supported files: .gguf, .bin, .nemo, or a model folder")
	}
	model.SizeBytes = uint64(info.Size())
	return model, nil
}

func customEngineLabel(engine string) string {
	switch strings.ToLower(engine) {
	case "gguf":
		return "GGUF"
	case "mlx":
		return "MLX"
	case "nemo":
		return "NeMo"
	case "ctranslate2":
		return "CTranslate2"
	case "transformers":
		return "Transformers"
	case "openvino":
		return "OpenVINO"
	default:
		return "ONNX"
	}
}

// InspectCustomModelCmd validates one custom model path for the settings UI.
func (s *AppState) InspectCustomModelCmd(path string) (CustomModel, error) {
	return InspectCustomModel(path)
}

func (s *AppState) resolveCustomModel(model CustomModel) (resolvedEngine, error) {
	info, err := os.Stat(model.Path)
	if err != nil {
		return resolvedEngine{}, fmt.Errorf("Custom model is missing: %s", model.Path)
	}
	switch model.Kind {
	case "gguf":
		if info.IsDir() || !strings.HasSuffix(strings.ToLower(model.Path), ".gguf") {
			return resolvedEngine{}, fmt.Errorf("Custom model is not a GGUF file: %s", model.Path)
		}
		return resolvedEngine{family: FamilyWhisper, gguf: model.Path}, nil
	case "ggml":
		if info.IsDir() || !strings.HasSuffix(strings.ToLower(model.Path), ".bin") {
			return resolvedEngine{}, fmt.Errorf("Custom model is not a GGML file: %s", model.Path)
		}
		return resolvedEngine{family: FamilyWhisper, ggml: model.Path}, nil
	case "folder":
		files, err := ResolveMarketFiles(model.Path)
		if err != nil {
			return resolvedEngine{}, fmt.Errorf("Custom model folder: %w", err)
		}
		return resolvedEngine{family: FamilyWhisper, files: &files}, nil
	default:
		return resolvedEngine{}, fmt.Errorf("Unsupported custom model type: %s", model.Kind)
	}
}
