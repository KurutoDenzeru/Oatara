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
	"path/filepath"
	"runtime"
	"strings"
)

//go:embed gguf_sidecar.py
var ggufSidecar string

// nativeGGUFBinary locates the bundled transcribe-cli. Bundled apps keep it
// beside the executable; development builds use the script output in bin/ or
// third_party/transcribe.cpp.
func nativeGGUFBinary() string {
	if configured := strings.TrimSpace(os.Getenv("OATARA_TRANSCRIBE_CLI")); configured != "" {
		if info, err := os.Stat(configured); err == nil && info.Mode().IsRegular() {
			return configured
		}
	}
	names := []string{"transcribe-cli"}
	if runtime.GOOS == "windows" {
		names = append([]string{"transcribe-cli.exe"}, names...)
	}
	var candidates []string
	if executable, err := os.Executable(); err == nil {
		dir := filepath.Dir(executable)
		for _, name := range names {
			candidates = append(candidates, filepath.Join(dir, name))
		}
	}
	for _, name := range names {
		candidates = append(candidates,
			filepath.Join("bin", name),
			filepath.Join("third_party", "transcribe.cpp", "build", "bin", name),
		)
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
			return candidate
		}
	}
	for _, name := range names {
		if path := findExecutable(name); path != "" {
			return path
		}
	}
	return ""
}

func resolveGGUFModelPath(path string) (string, error) {
	if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
		if strings.HasSuffix(strings.ToLower(path), ".gguf") {
			return path, nil
		}
		return "", fmt.Errorf("Custom model is not a GGUF file")
	}
	return pickGGUFModel(path)
}

func pickGGUFModel(modelDir string) (string, error) {
	entries, err := os.ReadDir(modelDir)
	if err != nil {
		return "", fmt.Errorf("read GGUF model folder: %w", err)
	}
	var files []string
	for _, entry := range entries {
		name := entry.Name()
		lower := strings.ToLower(name)
		if entry.IsDir() || !strings.HasSuffix(lower, ".gguf") || strings.Contains(lower, "mmproj") {
			continue
		}
		files = append(files, name)
	}
	if len(files) == 0 {
		return "", fmt.Errorf("No GGUF model file found in this repo")
	}
	for _, token := range []string{"q4_k_m", "q4_k", "q8_0", "bf16", "f16", "f32"} {
		for _, name := range files {
			if strings.Contains(strings.ToLower(name), token) {
				return filepath.Join(modelDir, name), nil
			}
		}
	}
	return filepath.Join(modelDir, files[0]), nil
}

func transcribeNativeGGUF(binary, wav, modelPath, language string, vocabulary []string, durationMs uint64, progress func(done, total uint32)) ([]RawSegment, error) {
	list, err := os.CreateTemp("", "oatara-gguf-*.list")
	if err != nil {
		return nil, err
	}
	listPath := list.Name()
	defer os.Remove(listPath)
	if _, err := list.WriteString(wav + "\n"); err != nil {
		list.Close()
		return nil, err
	}
	list.Close()

	if progress != nil {
		progress(0, 1)
	}
	args := []string{"-q", "--batch-jsonl", "--batch", listPath, "-m", modelPath}
	if lang := strings.TrimSpace(language); lang != "" && lang != "auto" {
		args = append(args, "-l", lang)
	}
	for _, term := range vocabulary {
		if term = strings.TrimSpace(term); term != "" {
			args = append(args, "--vocabulary", term)
		}
	}
	cmd := exec.Command(binary, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = strings.TrimSpace(stdout.String())
		}
		if len(detail) > 800 {
			detail = detail[len(detail)-800:]
		}
		if detail == "" {
			detail = err.Error()
		}
		return nil, fmt.Errorf("GGUF engine failed: %s", detail)
	}
	segments, err := parseNativeGGUFOutput(stdout.Bytes(), durationMs)
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(1, 1)
	}
	return segments, nil
}

func parseNativeGGUFOutput(raw []byte, durationMs uint64) ([]RawSegment, error) {
	var payload struct {
		Text     string `json:"text"`
		Error    string `json:"error"`
		Segments []struct {
			T0Ms int64  `json:"t0_ms"`
			T1Ms int64  `json:"t1_ms"`
			Text string `json:"text"`
		} `json:"segments"`
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if !strings.HasPrefix(line, "{") {
			continue
		}
		if err := json.Unmarshal([]byte(line), &payload); err == nil {
			break
		}
	}
	if payload.Error != "" {
		return nil, fmt.Errorf("GGUF engine failed: %s", payload.Error)
	}
	segments := make([]RawSegment, 0, len(payload.Segments))
	for _, segment := range payload.Segments {
		text := strings.TrimSpace(segment.Text)
		if text == "" {
			continue
		}
		start := uint64(max(segment.T0Ms, 0))
		end := uint64(max(segment.T1Ms, segment.T0Ms))
		segments = append(segments, RawSegment{StartMs: start, EndMs: end, Text: text})
	}
	if len(segments) == 0 {
		text := strings.TrimSpace(payload.Text)
		if text == "" {
			return nil, fmt.Errorf("GGUF engine returned no transcript")
		}
		segments = append(segments, RawSegment{StartMs: 0, EndMs: durationMs, Text: text})
	}
	return segments, nil
}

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
	return TranscribeGGUFWithOptions(wav, modelDir, language, TranscribeOptions{}, progress)
}

// TranscribeGGUFWithOptions runs one GGUF repo with optional prompt terms.
func TranscribeGGUFWithOptions(wav, modelDir, language string, options TranscribeOptions, progress func(done, total uint32)) ([]RawSegment, error) {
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
	durationMs := uint64(len(samples) * 1000 / TargetRate)
	if native := nativeGGUFBinary(); native != "" {
		modelPath, resolveErr := resolveGGUFModelPath(modelDir)
		if resolveErr != nil {
			return nil, resolveErr
		}
		return transcribeNativeGGUF(native, tempPath, modelPath, language, options.Vocabulary, durationMs, progress)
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
	if len(options.Vocabulary) > 0 {
		if encoded, err := json.Marshal(options.Vocabulary); err == nil {
			cmd.Env = append(cmd.Env, "OATARA_VOCABULARY="+string(encoded))
		}
	}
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
