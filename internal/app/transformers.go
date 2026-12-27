package app

// Generic Hugging Face Transformers engine for Safetensors, PyTorch,
// TensorFlow, and Flax speech repos that do not ship a sherpa-onnx layout.

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

//go:embed transformers_sidecar.py
var transformersSidecar string

func findExecutable(name string) string {
	if path, err := exec.LookPath(name); err == nil {
		return path
	}
	home, _ := os.UserHomeDir()
	candidates := []string{
		filepath.Join(home, ".local", "bin", name),
		filepath.Join("/opt/homebrew/bin", name),
		filepath.Join("/usr/local/bin", name),
	}
	for _, path := range candidates {
		if info, err := os.Stat(path); err == nil && !info.IsDir() && info.Mode()&0o111 != 0 {
			return path
		}
	}
	return ""
}

func transformersRunner(engine string) (string, []string, error) {
	if engine == "mlx" {
		if runtime.GOOS != "darwin" || runtime.GOARCH != "arm64" {
			return "", nil, fmt.Errorf("MLX models require Apple Silicon macOS")
		}
		for _, name := range []string{"python3", "python"} {
			if path := findExecutable(name); path != "" {
				if exec.Command(path, "-c", "import mlx_audio").Run() == nil {
					return path, []string{"-"}, nil
				}
			}
		}
		if uv := findExecutable("uv"); uv != "" {
			return uv, []string{
				"run", "--quiet", "--python", "3.12",
				"--with", "mlx-audio",
				"python", "-",
			}, nil
		}
		return "", nil, fmt.Errorf("MLX models need Python with mlx-audio. Install uv or run: pip install mlx-audio")
	}
	for _, name := range []string{"python3", "python"} {
		if path := findExecutable(name); path != "" {
			if exec.Command(path, "-c", "import transformers, torch").Run() == nil {
				return path, []string{"-"}, nil
			}
		}
	}
	if uv := findExecutable("uv"); uv != "" {
		return uv, []string{
			"run", "--quiet", "--python", "3.12",
			"--with", "transformers", "--with", "torch",
			"python", "-",
		}, nil
	}
	return "", nil, fmt.Errorf("Transformers models need Python with transformers and torch. Install uv or run: pip install transformers torch")
}

// TranscribeTransformers runs one downloaded Hugging Face repo through the
// Transformers pipeline. The model folder is already local.
func TranscribeTransformers(wav, modelDir, language string, progress func(done, total uint32)) ([]RawSegment, error) {
	return transcribeSidecar(wav, modelDir, language, "transformers", progress)
}

// TranscribeMLX runs an MLX speech repo through mlx-audio on Apple Silicon.
func TranscribeMLX(wav, modelDir, language string, progress func(done, total uint32)) ([]RawSegment, error) {
	return transcribeSidecar(wav, modelDir, language, "mlx", progress)
}

func transcribeSidecar(wav, modelDir, language, engine string, progress func(done, total uint32)) ([]RawSegment, error) {
	if strings.TrimSpace(modelDir) == "" {
		return nil, fmt.Errorf("%s model folder is missing", engine)
	}
	rate, samples, err := readMonoAudio(wav)
	if err != nil {
		return nil, err
	}
	if len(samples) == 0 {
		return nil, fmt.Errorf("Recording is empty")
	}
	if rate != TargetRate {
		samples = resampleAudio(samples, rate, TargetRate)
	}
	temp, err := os.CreateTemp("", "oatara-transformers-*.wav")
	if err != nil {
		return nil, err
	}
	tempPath := temp.Name()
	temp.Close()
	defer os.Remove(tempPath)
	if err := WriteMono(tempPath, TargetRate, samples); err != nil {
		return nil, err
	}
	runner, args, err := transformersRunner(engine)
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(0, 1)
	}
	cmdArgs := append(append([]string{}, args...), modelDir, tempPath, language, engine)
	cmd := exec.Command(runner, cmdArgs...)
	cmd.Stdin = strings.NewReader(transformersSidecar)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Env = append(os.Environ(),
		"PYTHONUNBUFFERED=1",
		"TRANSFORMERS_VERBOSITY=error",
		"HF_HUB_OFFLINE=1",
		"TRANSFORMERS_OFFLINE=1",
	)
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if len(detail) > 800 {
			detail = detail[len(detail)-800:]
		}
		if detail == "" {
			detail = err.Error()
		}
		return nil, fmt.Errorf("%s engine failed: %s", engine, detail)
	}
	var payload struct {
		Segments []RawSegment `json:"segments"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &payload); err != nil {
		return nil, fmt.Errorf("%s engine returned invalid output: %w", engine, err)
	}
	if progress != nil {
		progress(1, 1)
	}
	return payload.Segments, nil
}
