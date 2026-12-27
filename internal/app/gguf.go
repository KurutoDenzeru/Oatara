package app

// Generic GGUF speech engine backed by transcribe.cpp. It runs GGUF models
// for Whisper, Parakeet, Canary, Cohere, Moonshine, Qwen3-ASR, Voxtral,
// SenseVoice, and related families without PyTorch.

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

//go:embed gguf_sidecar.py
var ggufSidecar string

func ggufRunner() (string, []string, error) {
	for _, name := range []string{"python3", "python"} {
		if path := findExecutable(name); path != "" {
			if exec.Command(path, "-c", "import transcribe_cpp, numpy").Run() == nil {
				return path, []string{"-"}, nil
			}
		}
	}
	if uv := findExecutable("uv"); uv != "" {
		return uv, []string{
			"run", "--quiet", "--python", "3.12",
			"--with", "transcribe-cpp", "--with", "numpy",
			"python", "-",
		}, nil
	}
	return "", nil, fmt.Errorf("GGUF models need Python with transcribe-cpp and numpy. Install uv or run: pip install transcribe-cpp numpy")
}

// TranscribeGGUF runs one downloaded GGUF repo through transcribe.cpp.
func TranscribeGGUF(wav, modelDir, language string, progress func(done, total uint32)) ([]RawSegment, error) {
	if strings.TrimSpace(modelDir) == "" {
		return nil, fmt.Errorf("GGUF model folder is missing")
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
	temp, err := os.CreateTemp("", "oatara-gguf-*.wav")
	if err != nil {
		return nil, err
	}
	tempPath := temp.Name()
	temp.Close()
	defer os.Remove(tempPath)
	if err := WriteMono(tempPath, TargetRate, samples); err != nil {
		return nil, err
	}
	runner, args, err := ggufRunner()
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(0, 1)
	}
	cmdArgs := append(append([]string{}, args...), modelDir, tempPath, language)
	cmd := exec.Command(runner, cmdArgs...)
	cmd.Stdin = strings.NewReader(ggufSidecar)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Env = append(os.Environ(), "PYTHONUNBUFFERED=1")
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if len(detail) > 800 {
			detail = detail[len(detail)-800:]
		}
		if detail == "" {
			detail = err.Error()
		}
		return nil, fmt.Errorf("GGUF engine failed: %s", detail)
	}
	var payload struct {
		Segments []RawSegment `json:"segments"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &payload); err != nil {
		return nil, fmt.Errorf("GGUF engine returned invalid output: %w", err)
	}
	if progress != nil {
		progress(1, 1)
	}
	return payload.Segments, nil
}
