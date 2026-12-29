package app

// Optional audio models: Silero VAD and VoxLingua language ID, run through
// the bundled transcribe-cli. Catalog metadata refreshes from Handy's model
// catalog with the pinned specs below as the offline fallback.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// AudioModelStatus describes one optional audio model.
type AudioModelStatus struct {
	Role        string `json:"role"`
	Label       string `json:"label"`
	SizeBytes   uint64 `json:"sizeBytes"`
	Installed   bool   `json:"installed"`
	Downloading bool   `json:"downloading"`
	Paused      bool   `json:"paused"`
	Done        uint64 `json:"done"`
	Total       uint64 `json:"total"`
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

var audioCatalogURL = "https://raw.githubusercontent.com/handy-computer/models/main/packages/models/catalog.json"

var audioCatalogState struct {
	sync.Mutex
	specs []audioModelSpec
	next  time.Time
}

type audioDownloadState struct {
	Active    bool
	Paused    bool
	Cancelled bool
	Done      uint64
	Total     uint64
}

var (
	audioDownloadsMu sync.Mutex
	audioDownloads   = map[string]audioDownloadState{}
)

func audioModelSpecsFor(force bool) []audioModelSpec {
	audioCatalogState.Lock()
	defer audioCatalogState.Unlock()
	now := time.Now()
	if !force && len(audioCatalogState.specs) > 0 && now.Before(audioCatalogState.next) {
		return append([]audioModelSpec(nil), audioCatalogState.specs...)
	}
	if fetched := fetchAudioModelSpecs(); len(fetched) > 0 {
		audioCatalogState.specs = fetched
		audioCatalogState.next = now.Add(24 * time.Hour)
		return append([]audioModelSpec(nil), fetched...)
	}
	if len(audioCatalogState.specs) == 0 {
		audioCatalogState.specs = append([]audioModelSpec(nil), audioModelSpecs...)
	}
	audioCatalogState.next = now.Add(time.Hour)
	return append([]audioModelSpec(nil), audioCatalogState.specs...)
}

func fetchAudioModelSpecs() []audioModelSpec {
	client := &http.Client{Timeout: 2 * time.Second}
	req, err := http.NewRequest(http.MethodGet, audioCatalogURL, nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil
	}
	var data handyCatalogFile
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&data); err != nil {
		return nil
	}
	out := []audioModelSpec{}
	for _, model := range data.Models {
		if model.Role != "vad" && model.Role != "langid" {
			continue
		}
		if strings.TrimSpace(model.Repository) == "" {
			continue
		}
		file := ""
		var size uint64
		if selected, ok := model.Files[model.Quant]; ok {
			file, size = selected.Filename, selected.Size
		} else {
			for _, candidate := range model.Files {
				if candidate.Filename != "" {
					file, size = candidate.Filename, candidate.Size
					break
				}
			}
		}
		if file == "" {
			continue
		}
		out = append(out, audioModelSpec{
			Role:  model.Role,
			Label: model.Name,
			Repo:  model.Repository,
			File:  file,
			Size:  size,
		})
	}
	ordered := make([]audioModelSpec, 0, len(out))
	for _, role := range []string{"vad", "langid"} {
		for _, spec := range out {
			if spec.Role == role {
				ordered = append(ordered, spec)
				break
			}
		}
	}
	return ordered
}

func audioModelSpecFor(role string) (audioModelSpec, bool) {
	for _, spec := range audioModelSpecsFor(false) {
		if spec.Role == role {
			return spec, true
		}
	}
	return audioModelSpec{}, false
}

func audioModelSpecForCached(role string) (audioModelSpec, bool) {
	audioCatalogState.Lock()
	specs := append([]audioModelSpec(nil), audioCatalogState.specs...)
	audioCatalogState.Unlock()
	if len(specs) == 0 {
		specs = audioModelSpecs
	}
	for _, spec := range specs {
		if spec.Role == role {
			return spec, true
		}
	}
	return audioModelSpec{}, false
}

func audioModelDir(root, role string) string {
	return filepath.Join(root, "audio", role)
}

func audioModelPath(root, role string) (string, bool) {
	spec, ok := audioModelSpecForCached(role)
	if !ok {
		return "", false
	}
	path := filepath.Join(audioModelDir(root, role), spec.File)
	if info, err := os.Stat(path); err == nil && !info.IsDir() && info.Size() > 0 {
		return path, true
	}
	// Older builds stored audio models flat under models/audio. Move one
	// aside so role folders can also remove stale versions cleanly.
	legacy := filepath.Join(root, "audio", spec.File)
	if info, err := os.Stat(legacy); err == nil && !info.IsDir() && info.Size() > 0 {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err == nil {
			if err := os.Rename(legacy, path); err == nil {
				return path, true
			}
		}
		return legacy, true
	}
	return "", false
}

// AudioModelsStatus lists the optional audio models and install state.
func AudioModelsStatus(root string) []AudioModelStatus {
	specs := audioModelSpecsFor(false)
	out := make([]AudioModelStatus, 0, len(specs))
	for _, spec := range specs {
		_, installed := audioModelPath(root, spec.Role)
		audioDownloadsMu.Lock()
		state := audioDownloads[spec.Role]
		audioDownloadsMu.Unlock()
		out = append(out, AudioModelStatus{
			Role:        spec.Role,
			Label:       spec.Label,
			SizeBytes:   spec.Size,
			Installed:   installed,
			Downloading: state.Active,
			Paused:      state.Paused,
			Done:        state.Done,
			Total:       state.Total,
		})
	}
	return out
}

func setAudioDownload(role string, update func(*audioDownloadState)) {
	audioDownloadsMu.Lock()
	state := audioDownloads[role]
	update(&state)
	audioDownloads[role] = state
	audioDownloadsMu.Unlock()
}

func audioDownloadPaused(role string) bool {
	audioDownloadsMu.Lock()
	defer audioDownloadsMu.Unlock()
	return audioDownloads[role].Paused
}

func audioDownloadCancelled(role string) bool {
	audioDownloadsMu.Lock()
	defer audioDownloadsMu.Unlock()
	return audioDownloads[role].Cancelled
}

// SetAudioModelPaused pauses or resumes one audio model download.
func SetAudioModelPaused(role string, paused bool) {
	setAudioDownload(role, func(state *audioDownloadState) {
		state.Paused = paused
	})
}

// SetAudioModelCancelled stops one audio model download.
func SetAudioModelCancelled(role string, cancelled bool) {
	setAudioDownload(role, func(state *audioDownloadState) {
		state.Cancelled = cancelled
	})
}

// DownloadAudioModel fetches one optional GGUF model into models/audio/<role>.
func DownloadAudioModel(root, role string, onProgress func(done, total uint64)) error {
	spec, ok := audioModelSpecFor(role)
	if !ok {
		return fmt.Errorf("Unknown audio model: %s", role)
	}
	if _, installed := audioModelPath(root, role); installed {
		return nil
	}
	dir := audioModelDir(root, role)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	setAudioDownload(role, func(state *audioDownloadState) {
		*state = audioDownloadState{Active: true, Total: spec.Size, Cancelled: false}
	})
	defer func() {
		setAudioDownload(role, func(state *audioDownloadState) { *state = audioDownloadState{} })
	}()
	url := "https://huggingface.co/" + spec.Repo + "/resolve/main/" + spec.File
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := (&http.Client{Timeout: 30 * time.Minute}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("Download failed with HTTP %s for %s", resp.Status, spec.Label)
	}
	total := spec.Size
	if resp.ContentLength > 0 {
		total = uint64(resp.ContentLength)
	}
	dest := filepath.Join(dir, spec.File)
	tmp := dest + ".tmp"
	file, err := os.Create(tmp)
	if err != nil {
		return err
	}
	var done uint64
	buf := make([]byte, 32*1024)
	for {
		for audioDownloadPaused(role) {
			if audioDownloadCancelled(role) {
				file.Close()
				_ = os.Remove(tmp)
				return ErrDownloadCancelled
			}
			time.Sleep(200 * time.Millisecond)
		}
		if audioDownloadCancelled(role) {
			file.Close()
			_ = os.Remove(tmp)
			return ErrDownloadCancelled
		}
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, err := file.Write(buf[:n]); err != nil {
				file.Close()
				_ = os.Remove(tmp)
				return err
			}
			done += uint64(n)
			setAudioDownload(role, func(state *audioDownloadState) {
				state.Done = done
				state.Total = total
			})
			if onProgress != nil {
				onProgress(done, total)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			file.Close()
			_ = os.Remove(tmp)
			return readErr
		}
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

// RemoveAudioModel deletes one optional audio model and stale versions.
func RemoveAudioModel(root, role string) error {
	if _, ok := audioModelSpecForCached(role); !ok {
		return fmt.Errorf("Unknown audio model: %s", role)
	}
	audioDownloadsMu.Lock()
	active := audioDownloads[role].Active
	audioDownloadsMu.Unlock()
	if active {
		return fmt.Errorf("Wait for the audio model download to finish")
	}
	if err := os.RemoveAll(audioModelDir(root, role)); err != nil {
		return err
	}
	if spec, ok := audioModelSpecForCached(role); ok {
		_ = os.Remove(filepath.Join(root, "audio", spec.File))
	}
	return nil
}

// AudioModelsStatusCmd lists optional audio model state.
func (s *AppState) AudioModelsStatusCmd() []AudioModelStatus {
	return AudioModelsStatus(s.ModelsRoot)
}

// RefreshAudioModelsCmd fetches the newest audio model catalog.
func (s *AppState) RefreshAudioModelsCmd() []AudioModelStatus {
	audioModelSpecsFor(true)
	return AudioModelsStatus(s.ModelsRoot)
}

// DownloadAudioModelCmd downloads one optional audio model.
func (s *AppState) DownloadAudioModelCmd(role string) error {
	err := DownloadAudioModel(s.ModelsRoot, role, func(done, total uint64) {
		s.reportDownloadProgress("audio:"+role, done, total)
	})
	if err == nil {
		s.finishDownload(role)
	}
	return err
}

// PauseAudioModelDownloadCmd pauses one audio model download.
func (s *AppState) PauseAudioModelDownloadCmd(role string) {
	SetAudioModelPaused(role, true)
}

// ResumeAudioModelDownloadCmd resumes one audio model download.
func (s *AppState) ResumeAudioModelDownloadCmd(role string) {
	SetAudioModelPaused(role, false)
}

// CancelAudioModelDownloadCmd cancels one audio model download.
func (s *AppState) CancelAudioModelDownloadCmd(role string) {
	SetAudioModelPaused(role, false)
	SetAudioModelCancelled(role, true)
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
