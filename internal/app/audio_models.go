package app

// Optional audio models: Silero VAD and VoxLingua language ID, run through
// the bundled transcribe-cli.

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

// AudioModelStatus describes one optional audio model.
type AudioModelStatus struct {
	Role      string `json:"role"`
	Label     string `json:"label"`
	SizeBytes uint64 `json:"sizeBytes"`
	Installed bool   `json:"installed"`
}

type audioModelSpec struct {
	Role  string
	Label string
	Repo  string
	File  string
	Size  uint64
}

var audioModelSpecs = []audioModelSpec{
	{
		Role:  "vad",
		Label: "Silero VAD v6.2",
		Repo:  "handy-computer/silero-vad-v6.2-gguf",
		File:  "silero-vad-v6.2-F32.gguf",
		Size:  1241056,
	},
	{
		Role:  "langid",
		Label: "VoxLingua107 Language ID",
		Repo:  "handy-computer/lang-id-voxlingua107-ecapa-gguf",
		File:  "lang-id-voxlingua107-ecapa-Q8_0.gguf",
		Size:  26693632,
	},
}

func audioModelSpecFor(role string) (audioModelSpec, bool) {
	for _, spec := range audioModelSpecs {
		if spec.Role == role {
			return spec, true
		}
	}
	return audioModelSpec{}, false
}

func audioModelDir(root string) string {
	return filepath.Join(root, "audio")
}

func audioModelPath(root, role string) (string, bool) {
	spec, ok := audioModelSpecFor(role)
	if !ok {
		return "", false
	}
	path := filepath.Join(audioModelDir(root), spec.File)
	info, err := os.Stat(path)
	if err != nil || info.IsDir() || info.Size() == 0 {
		return "", false
	}
	return path, true
}

// AudioModelsStatus lists the optional audio models and install state.
func AudioModelsStatus(root string) []AudioModelStatus {
	out := make([]AudioModelStatus, 0, len(audioModelSpecs))
	for _, spec := range audioModelSpecs {
		_, installed := audioModelPath(root, spec.Role)
		out = append(out, AudioModelStatus{
			Role:      spec.Role,
			Label:     spec.Label,
			SizeBytes: spec.Size,
			Installed: installed,
		})
	}
	return out
}

// DownloadAudioModel fetches one optional GGUF model into models/audio.
func DownloadAudioModel(root, role string) error {
	spec, ok := audioModelSpecFor(role)
	if !ok {
		return fmt.Errorf("Unknown audio model: %s", role)
	}
	if _, installed := audioModelPath(root, role); installed {
		return nil
	}
	dir := audioModelDir(root)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	url := "https://huggingface.co/" + spec.Repo + "/resolve/main/" + spec.File
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("Download failed with HTTP %s for %s", resp.Status, spec.Label)
	}
	dest := filepath.Join(dir, spec.File)
	tmp := dest + ".tmp"
	file, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(file, resp.Body); err != nil {
		file.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := file.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// RemoveAudioModel deletes one optional audio model.
func RemoveAudioModel(root, role string) error {
	spec, ok := audioModelSpecFor(role)
	if !ok {
		return fmt.Errorf("Unknown audio model: %s", role)
	}
	err := os.Remove(filepath.Join(audioModelDir(root), spec.File))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

// AudioModelsStatusCmd lists optional audio model state.
func (s *AppState) AudioModelsStatusCmd() []AudioModelStatus {
	return AudioModelsStatus(s.ModelsRoot)
}

// DownloadAudioModelCmd downloads one optional audio model.
func (s *AppState) DownloadAudioModelCmd(role string) error {
	return DownloadAudioModel(s.ModelsRoot, role)
}

// RemoveAudioModelCmd deletes one optional audio model.
func (s *AppState) RemoveAudioModelCmd(role string) error {
	return RemoveAudioModel(s.ModelsRoot, role)
}

func runNativeAudioModel(modelPath, wav string) (string, error) {
	native := nativeGGUFBinary()
	if native == "" {
		return "", fmt.Errorf("transcribe-cli is not available")
	}
	cmd := exec.Command(native, "-q", "-m", modelPath, wav)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = strings.TrimSpace(stdout.String())
		}
		if detail == "" {
			detail = err.Error()
		}
		return "", fmt.Errorf("audio model failed: %s", detail)
	}
	return stdout.String(), nil
}

// DetectLanguageWithModel returns the top language code from a langid model.
func DetectLanguageWithModel(wav, modelPath string) (string, error) {
	output, err := runNativeAudioModel(modelPath, wav)
	if err != nil {
		return "", err
	}
	return parseLanguageID(output)
}

func parseLanguageID(output string) (string, error) {
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		rest, ok := strings.CutPrefix(line, "language:")
		if !ok {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) > 0 {
			return fields[0], nil
		}
	}
	return "", fmt.Errorf("language model returned no language")
}

// SpeechSegmentsWithVAD returns speech spans in seconds from a VAD model.
func SpeechSegmentsWithVAD(wav, modelPath string) ([][2]float64, error) {
	output, err := runNativeAudioModel(modelPath, wav)
	if err != nil {
		return nil, err
	}
	return parseVadSegments(output)
}

func parseVadSegments(output string) ([][2]float64, error) {
	var segments [][2]float64
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "segment:") {
			continue
		}
		start := -1.0
		end := -1.0
		for _, field := range strings.Fields(line) {
			if value, ok := strings.CutPrefix(field, "t0="); ok {
				if parsed, err := strconv.ParseFloat(value, 64); err == nil {
					start = parsed
				}
			}
			if value, ok := strings.CutPrefix(field, "t1="); ok {
				if parsed, err := strconv.ParseFloat(value, 64); err == nil {
					end = parsed
				}
			}
		}
		if start >= 0 && end >= start {
			segments = append(segments, [2]float64{start, end})
		}
	}
	return segments, nil
}
